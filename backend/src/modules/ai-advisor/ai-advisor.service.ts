import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { gearProductPublishedSchema, gearProductUpdatedSchema } from '../../contracts/events/gear-catalog';
import type { Env } from '../../core/config/env';
import { ENV, PG_POOL } from '../../core/config/tokens';
import { ageYears } from '../../core/profiles/age';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import type { AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { withTransaction } from '../../core/kernel/db/tx';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ExtensionRegistry } from '../../core/kernel/extension-points';
import { ApiException } from '../../core/kernel/http/api.exception';
import type { AppLocale } from '../../core/kernel/http/messages';
import { currentLocale } from '../../core/kernel/http/request-context';
import { OPEN_SPORTS } from '../../core/sports/open-sports';
import type { ChatMessage, LlmClient } from '../../ports/llm-client';
import type { ModerationProvider } from '../../ports/moderation-provider';
import { LLM_CLIENT, MODERATION_PROVIDER } from '../../ports/tokens';
import { assertEmbedding, indexPublishedProduct, searchPublishedChunks } from './ai-advisor.index';
import { manifest } from './ai-advisor.manifest';
import {
  citationsFrom,
  clarifyReply,
  dataBlock,
  environmentLabel,
  fallbackReply,
  filingBlocked,
  groundedAnswer,
  overHourlyLimit,
  overMinorDailyLimit,
  planAnswer,
  refusalReply,
  safeCitations,
  shanghaiDayEnd,
  shanghaiDayStart,
  systemPrompt,
  textHasInjection,
  unknownReply,
  userAsksToIgnoreRules,
  type Citation,
} from './ai-advisor.policy';
import type { CreateMessageInput, CreateSessionInput } from './ai-advisor.dto';

const PUBLISHED = 'gear.product_published';
const UPDATED = 'gear.product_updated';
const LOGGED = 'ai_advisor.message_logged';

interface SessionRow {
  id: string;
  account_id: string;
  active_member_id: string | null;
  sport_id: string | null;
  mode: 'standard' | 'guardian_minor';
}

interface MessageRow {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  citations: Citation[] | null;
  created_at: Date;
}

interface MemberContext {
  id: string;
  minor: boolean;
}

@Injectable()
export class AiAdvisorService implements OnModuleInit {
  private readonly logger = new Logger(AiAdvisorService.name);

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
    @Inject(LLM_CLIENT) private readonly llm: LlmClient,
    @Inject(MODERATION_PROVIDER) private readonly moderation: ModerationProvider,
  ) {}

  onModuleInit(): void {
    this.extensions.registerDataExport({
      moduleId: manifest.id,
      exportForUser: (userId) => this.exportForUser(userId),
    });
    this.events.subscribe({
      id: 'ai-advisor.gear.product_published',
      moduleId: manifest.id,
      event: PUBLISHED,
      handle: (payload, _event, client) => this.onGearEvent(payload, client as PoolClient),
    });
    this.events.subscribe({
      id: 'ai-advisor.gear.product_updated',
      moduleId: manifest.id,
      event: UPDATED,
      handle: (payload, _event, client) => this.onGearEvent(payload, client as PoolClient),
    });
  }

  disclosure(): { modelName: string; filingNumber: string; environmentLabel: string | null } {
    return {
      modelName: this.env.LLM_CHAT_MODEL,
      filingNumber: this.env.AI_FILING_NUMBER.trim(),
      environmentLabel: environmentLabel(this.env.APP_ENV),
    };
  }

  async createSession(user: AuthenticatedUser, body: CreateSessionInput) {
    this.assertFiled();
    await this.requirePhone(user.id);
    const member = body.activeMemberId ? await this.requireMember(user.id, body.activeMemberId) : null;
    const id = randomUUID();
    const mode = member?.minor ? 'guardian_minor' : 'standard';
    await this.pool.query(
      `INSERT INTO mod_ai_advisor.session (id, account_id, active_member_id, sport_id, mode)
       VALUES ($1, $2, $3, $4, $5)`,
      [id, user.id, member?.id ?? null, body.sportId ?? null, mode],
    );
    return {
      id,
      mode,
      sportId: body.sportId ?? null,
      activeMemberId: member?.id ?? null,
      tools: await this.tools(),
      disclosure: this.disclosure(),
    };
  }

  async postMessage(user: AuthenticatedUser, sessionId: string, body: CreateMessageInput) {
    this.assertFiled();
    if (!isUuid(sessionId)) throw new ApiException(400, 'VALIDATION_FAILED');
    await this.requirePhone(user.id);
    const session = await this.ownSession(user.id, sessionId);
    await this.assertCapacity(session);
    const inputDecision = await this.moderation.checkText({ text: body.content });
    if (inputDecision.verdict === 'block') throw new ApiException(422, 'MODERATION_REJECTED');
    const locale = currentLocale();
    const openSports = await this.openSports();
    const hits = await searchPublishedChunks({
      pool: this.pool,
      embed: (text) => this.embed(text),
      query: body.content,
      sportId: session.sport_id,
      openSportIds: openSports,
    });
    const injected = userAsksToIgnoreRules(body.content) || hits.some((hit) => textHasInjection(hit.chunkText));
    const plan = planAnswer({ userText: body.content, sportId: session.sport_id, hits });
    const drafted = await this.draftReply(session, plan, locale, body.content);
    let content = drafted.content;
    let citations = drafted.citations;
    let outputVerdict = drafted.blocked ? 'block' : 'pass';
    let outputLabels = drafted.labels;
    if (drafted.moderate) {
      const decision = await this.moderation.checkText({ text: content });
      outputVerdict = decision.verdict;
      outputLabels = decision.labels;
      if (decision.verdict === 'block') {
        content = fallbackReply(locale);
        citations = [];
      }
    }
    const saved = await withTransaction(this.pool, async (client) => {
      await this.lockSession(client, session.id, user.id);
      await this.assertCapacity(session, client);
      const userMessageId = randomUUID();
      const assistantMessageId = randomUUID();
      const occurredAt = new Date().toISOString();
      await client.query(
        `INSERT INTO mod_ai_advisor.message (id, session_id, role, content, moderation)
         VALUES ($1, $2, 'user', $3, $4::jsonb)`,
        [userMessageId, session.id, body.content, JSON.stringify({ verdict: inputDecision.verdict, labels: inputDecision.labels })],
      );
      await client.query(
        `INSERT INTO mod_ai_advisor.message (id, session_id, role, content, citations, moderation)
         VALUES ($1, $2, 'assistant', $3, $4::jsonb, $5::jsonb)`,
        [
          assistantMessageId,
          session.id,
          content,
          JSON.stringify(citations),
          JSON.stringify({ verdict: outputVerdict, labels: outputLabels, injection: injected }),
        ],
      );
      await client.query('UPDATE mod_ai_advisor.session SET last_message_at = now() WHERE id = $1', [session.id]);
      await this.events.publish(LOGGED, { sessionId: session.id, messageId: userMessageId, accountId: user.id, occurredAt }, client);
      await this.events.publish(
        LOGGED,
        { sessionId: session.id, messageId: assistantMessageId, accountId: user.id, occurredAt },
        client,
      );
      return { id: assistantMessageId, createdAt: occurredAt };
    });
    if (injected) {
      await this.audit.append({
        actorType: 'user',
        actorId: user.id,
        action: 'ai_advisor.prompt_injection',
        targetType: 'ai_advisor_session',
        targetId: session.id,
        metadata: { flagged: true, messageId: saved.id },
      });
    }
    if (outputVerdict === 'block') {
      await this.audit.append({
        actorType: 'system',
        actorId: 'ai-advisor',
        action: 'ai_advisor.output_blocked',
        targetType: 'ai_advisor_message',
        targetId: saved.id,
        metadata: { sessionId: session.id },
      });
    }
    return this.present({
      id: saved.id,
      role: 'assistant',
      content,
      citations,
      created_at: new Date(saved.createdAt),
    });
  }

  async listMessages(user: AuthenticatedUser, sessionId: string, query: { cursor?: string; limit?: string }) {
    if (!isUuid(sessionId)) throw new ApiException(400, 'VALIDATION_FAILED');
    await this.requirePhone(user.id);
    await this.ownSession(user.id, sessionId);
    const page = parseHistory(query);
    const rows = await this.pool.query<MessageRow>(
      `SELECT id, role, content, citations, created_at
       FROM mod_ai_advisor.message
       WHERE session_id = $1
         AND ($2::timestamptz IS NULL OR created_at > $2 OR (created_at = $2 AND id > $3::uuid))
       ORDER BY created_at ASC, id ASC
       LIMIT $4`,
      [sessionId, page.cursor?.at ?? null, page.cursor?.id ?? null, page.limit + 1],
    );
    const items = rows.rows.slice(0, page.limit).map((row) => this.present(row));
    const last = items[items.length - 1];
    const nextCursor = rows.rows.length > page.limit && last ? encodeCursor(last.createdAt, last.id) : null;
    return { items, nextCursor };
  }

  async reindexAll(actorId: string): Promise<{ indexed: number }> {
    const rows = await this.pool.query<{ id: string }>(
      `SELECT id FROM mod_gear_catalog.product WHERE status = 'published' ORDER BY published_at DESC NULLS LAST, id DESC`,
    );
    let indexed = 0;
    for (const row of rows.rows) {
      const wrote = await withTransaction(this.pool, (client) =>
        indexPublishedProduct({ client, embed: (text) => this.embed(text), productId: row.id, force: true }),
      );
      if (wrote) indexed += 1;
    }
    await this.audit.append({
      actorType: 'admin',
      actorId,
      action: 'ai_advisor.reindexed',
      targetType: 'ai_advisor',
      targetId: 'catalog',
      metadata: { indexed },
    });
    return { indexed };
  }

  private async draftReply(
    session: SessionRow,
    plan: ReturnType<typeof planAnswer>,
    locale: AppLocale,
    userText: string,
  ): Promise<{ content: string; citations: Citation[]; moderate: boolean; blocked: boolean; labels: string[] }> {
    const empty = { citations: [] as Citation[], moderate: false, blocked: false, labels: [] as string[] };
    if (plan.kind === 'unknown') return { ...empty, content: unknownReply(locale) };
    if (plan.kind === 'clarify') return { ...empty, content: clarifyReply(locale, plan.sports) };
    if (plan.kind === 'refuse') return { ...empty, content: refusalReply(locale) };
    const citations = safeCitations(plan.hits.flatMap((hit) => citationsFrom(hit.productId, hit.chunkText)));
    if (citations.length === 0) {
      const injected = plan.hits.some((hit) => textHasInjection(hit.chunkText));
      return { ...empty, content: injected ? refusalReply(locale) : unknownReply(locale) };
    }
    const tools = await this.tools();
    const messages: ChatMessage[] = [
      { role: 'system', content: systemPrompt({ guardian: session.mode === 'guardian_minor', toolNames: tools.map((tool) => tool.name) }) },
      { role: 'system', content: plan.hits.map((hit) => dataBlock(hit.chunkText)).join('\n') },
      { role: 'user', content: userText },
    ];
    const model = await this.llm.chat({ messages });
    const modelDecision = await this.moderation.checkText({ text: model.content });
    if (modelDecision.verdict === 'block') {
      return { content: fallbackReply(locale), citations: [], moderate: false, blocked: true, labels: modelDecision.labels };
    }
    return { content: groundedAnswer(locale, citations), citations, moderate: true, blocked: false, labels: [] };
  }

  private async onGearEvent(payload: unknown, client: PoolClient): Promise<void> {
    const productId = readProductId(payload);
    if (!productId) throw new Error('ai-advisor event is missing productId');
    try {
      await indexPublishedProduct({ client, embed: (text) => this.embed(text), productId, force: false });
    } catch (error) {
      if (this.env.APP_ENV === 'staging' || this.env.APP_ENV === 'production') throw error;
      const message = error instanceof Error ? error.message : 'advisor index skipped';
      this.logger.warn(message);
    }
  }

  private async embed(text: string): Promise<number[]> {
    try {
      const embedded = await this.llm.embed({ text });
      return assertEmbedding(embedded.vector);
    } catch (error) {
      if (error instanceof ApiException) throw error;
      const message = error instanceof Error ? error.message : 'embedding failed';
      this.logger.warn(message);
      throw new ApiException(500, 'INTERNAL_ERROR');
    }
  }

  private assertFiled(): void {
    if (filingBlocked(this.env.APP_ENV, this.env.AI_FILING_NUMBER)) throw new ApiException(403, 'AI_NOT_FILED');
  }

  private async requirePhone(userId: string): Promise<void> {
    const rows = await this.pool.query<{ real_name_status: string }>(
      `SELECT real_name_status::text AS real_name_status FROM core_identity.users WHERE id = $1`,
      [userId],
    );
    if (rows.rows[0]?.real_name_status !== 'phone_verified') throw new ApiException(403, 'REAL_NAME_REQUIRED');
  }

  private async requireMember(userId: string, memberId: string): Promise<MemberContext> {
    const rows = await this.pool.query<{ status: string; dob: string; guardian_id: string }>(
      `SELECT m.status::text AS status, to_char(m.date_of_birth, 'YYYY-MM-DD') AS dob,
              h.primary_guardian_account_id AS guardian_id
       FROM core_profiles.members m
       JOIN core_profiles.households h ON h.id = m.household_id
       WHERE m.id = $1`,
      [memberId],
    );
    const row = rows.rows[0];
    if (!row || row.guardian_id !== userId) throw new ApiException(403, 'MEMBER_CONTEXT_FORBIDDEN');
    if (row.status !== 'active') throw new ApiException(409, 'MEMBER_NOT_ACTIVE');
    return { id: memberId, minor: ageYears(row.dob) < 14 };
  }

  private async ownSession(userId: string, sessionId: string): Promise<SessionRow> {
    const rows = await this.pool.query<SessionRow>(
      `SELECT id, account_id, active_member_id, sport_id, mode
       FROM mod_ai_advisor.session WHERE id = $1`,
      [sessionId],
    );
    const session = rows.rows[0];
    if (!session || session.account_id !== userId) throw new ApiException(404, 'SESSION_NOT_FOUND');
    return session;
  }

  private async lockSession(client: PoolClient, sessionId: string, userId: string): Promise<void> {
    const rows = await client.query(`SELECT id FROM mod_ai_advisor.session WHERE id = $1 AND account_id = $2 FOR UPDATE`, [
      sessionId,
      userId,
    ]);
    if ((rows.rowCount ?? 0) === 0) throw new ApiException(404, 'SESSION_NOT_FOUND');
  }

  private async assertCapacity(session: SessionRow, db: Pool | PoolClient = this.pool): Promise<void> {
    const hourly = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n
       FROM mod_ai_advisor.message message
       JOIN mod_ai_advisor.session session ON session.id = message.session_id
       WHERE session.account_id = $1 AND message.role = 'user' AND message.created_at >= now() - interval '1 hour'`,
      [session.account_id],
    );
    if (overHourlyLimit(hourly.rows[0]?.n ?? 0)) throw new ApiException(429, 'ADVISOR_RATE_LIMITED');
    if (session.mode !== 'guardian_minor' || !session.active_member_id) return;
    const start = shanghaiDayStart(new Date());
    const daily = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n
       FROM mod_ai_advisor.message message
       JOIN mod_ai_advisor.session session ON session.id = message.session_id
       WHERE session.active_member_id = $1 AND message.role = 'user'
         AND message.created_at >= $2 AND message.created_at < $3`,
      [session.active_member_id, start, shanghaiDayEnd(start)],
    );
    if (overMinorDailyLimit(daily.rows[0]?.n ?? 0)) throw new ApiException(429, 'ADVISOR_RATE_LIMITED');
  }

  private async tools(): Promise<{ name: string; descriptionZh: string; inputSchema: Record<string, unknown> }[]> {
    const tools = await this.extensions.listAdvisorTools();
    return tools.map((tool) => ({ name: tool.name, descriptionZh: tool.descriptionZh, inputSchema: tool.inputSchema }));
  }

  private async openSports(): Promise<string[]> {
    const contributed = await this.extensions.capabilitySportsList();
    return (contributed ?? [...OPEN_SPORTS]).filter((sport) => sport.open).map((sport) => sport.id);
  }

  private present(row: MessageRow) {
    const assistant = row.role === 'assistant';
    return {
      id: row.id,
      role: row.role,
      content: row.content,
      citations: assistant ? (row.citations ?? []) : null,
      disclosure: assistant ? this.disclosure() : null,
      createdAt: row.created_at.toISOString(),
    };
  }

  private async exportForUser(userId: string): Promise<Record<string, unknown>> {
    const sessions = await this.pool.query<{
      id: string;
      active_member_id: string | null;
      sport_id: string | null;
      mode: string;
      created_at: Date;
    }>(
      `SELECT id, active_member_id, sport_id, mode, created_at
       FROM mod_ai_advisor.session WHERE account_id = $1 ORDER BY created_at ASC, id ASC`,
      [userId],
    );
    const messages = await this.pool.query<{
      id: string;
      session_id: string;
      role: string;
      content: string;
      created_at: Date;
    }>(
      `SELECT message.id, message.session_id, message.role, message.content, message.created_at
       FROM mod_ai_advisor.message message
       JOIN mod_ai_advisor.session session ON session.id = message.session_id
       WHERE session.account_id = $1
       ORDER BY message.created_at ASC, message.id ASC`,
      [userId],
    );
    return {
      sessions: sessions.rows.map((row) => ({
        id: row.id,
        activeMemberId: row.active_member_id,
        sportId: row.sport_id,
        mode: row.mode,
        createdAt: row.created_at.toISOString(),
      })),
      messages: messages.rows.map((row) => ({
        id: row.id,
        sessionId: row.session_id,
        role: row.role,
        content: row.content,
        createdAt: row.created_at.toISOString(),
      })),
    };
  }
}

function readProductId(payload: unknown): string | null {
  const published = gearProductPublishedSchema.safeParse(payload);
  if (published.success) return published.data.productId;
  const updated = gearProductUpdatedSchema.safeParse(payload);
  if (updated.success) return updated.data.productId;
  return null;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function parseHistory(query: { cursor?: string; limit?: string }): { cursor: { at: string; id: string } | null; limit: number } {
  const limit = query.limit === undefined ? 50 : Number(query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new ApiException(400, 'VALIDATION_FAILED');
  if (!query.cursor) return { cursor: null, limit };
  let text = '';
  try {
    text = Buffer.from(query.cursor, 'base64url').toString('utf8');
  } catch {
    throw new ApiException(400, 'VALIDATION_FAILED');
  }
  const [at, id] = text.split('\n');
  if (!at || !id || Number.isNaN(Date.parse(at)) || !isUuid(id)) throw new ApiException(400, 'VALIDATION_FAILED');
  return { cursor: { at, id }, limit };
}

function encodeCursor(createdAt: string, id: string): string {
  return Buffer.from(`${createdAt}\n${id}`, 'utf8').toString('base64url');
}

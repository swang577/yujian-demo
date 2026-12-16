import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { mediaAssetRejectedSchema } from '../../contracts/events/platform';
import { PG_POOL } from '../../core/config/tokens';
import type { AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { withTransaction } from '../../core/kernel/db/tx';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ExtensionRegistry, type LinkTarget } from '../../core/kernel/extension-points';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { ApiException } from '../../core/kernel/http/api.exception';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import { READ_TTL_SECONDS } from '../../core/media/media.policy';
import type { ModerationDecision, ModerationProvider, ModerationVerdict } from '../../ports/moderation-provider';
import type { ObjectStorage } from '../../ports/object-storage';
import { MODERATION_PROVIDER, OBJECT_STORAGE } from '../../ports/tokens';
import { NotificationsService } from '../../core/notifications/notifications.service';
import type { CreateCommentInput, CreatePostInput, CreateReportInput, DecisionInput, PinInput, PostType } from './community.dto';
import { manifest } from './community.manifest';
import {
  COMMENT_HOURLY_LIMIT,
  COMMENT_WINDOW_MS,
  PIN_LIMIT,
  POST_DAILY_LIMIT,
  commentParentId,
  drawSpotCheck,
  encodeFeedCursor,
  isModerator,
  isPinLimitError,
  parseFeedQuery,
  parseRelatedQuery,
  shanghaiDayEnd,
  shanghaiDayStart,
  type FeedCursor,
} from './community.policy';

interface PostRow {
  id: string;
  author_account_id: string;
  sport_id: string | null;
  type: PostType;
  title: string | null;
  body: string;
  status: string;
  moderation: unknown;
  like_count: number;
  comment_count: number;
  save_count: number;
  published_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

interface CommentRow {
  id: string;
  post_id: string;
  parent_comment_id: string | null;
  author_account_id: string;
  body: string;
  status: string;
  created_at: Date;
}

interface AssetRow {
  id: string;
  owner_type: string;
  owner_id: string;
  purpose: string;
  status: string;
  storage_key: string;
}

const POST_COLUMNS = `id, author_account_id, sport_id, type, title, body, status, moderation,
  like_count, comment_count, save_count, published_at, created_at, updated_at`;

@Injectable()
export class CommunityService implements OnModuleInit {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(MODERATION_PROVIDER) private readonly moderation: ModerationProvider,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  onModuleInit(): void {
    this.extensions.registerDataExport({
      moduleId: manifest.id,
      exportForUser: (userId) => this.exportForUser(userId),
    });
    this.events.subscribe({
      id: 'community.media.asset_rejected',
      moduleId: manifest.id,
      event: 'media.asset_rejected',
      handle: (payload, _event, client) => this.onAssetRejected(payload, client as PoolClient),
    });
  }

  async feed(
    raw: { sportId?: string; type?: string; cursor?: string; limit?: string },
    user?: AuthenticatedUser,
  ): Promise<Record<string, unknown>> {
    const query = parseFeedQuery(raw);
    const pins = query.cursor || !query.sportId ? [] : await this.pinnedPosts(query.sportId, query.type);
    const pinIds = pins.map((post) => post.id);
    const rows = await this.publishedPage(query.sportId, query.type, query.cursor, query.limit, pinIds);
    const items = await this.presentMany([...pins, ...rows], user, new Set(pinIds));
    const last = rows.at(-1);
    const nextCursor =
      rows.length === query.limit && last?.published_at
        ? encodeFeedCursor(last.published_at.toISOString(), last.id)
        : null;
    return { items, nextCursor };
  }

  async related(
    raw: { linkTargetType?: string; linkTargetId?: string; cursor?: string; limit?: string },
    user?: AuthenticatedUser,
  ): Promise<Record<string, unknown>> {
    const query = parseRelatedQuery(raw);
    if (!this.extensions.knowsLinkTarget(query.type)) throw new ApiException(422, 'LINK_TARGET_UNKNOWN');
    const rows = await this.pool.query<PostRow>(
      `SELECT ${POST_COLUMNS}
       FROM mod_community.post post
       JOIN mod_community.post_link link ON link.post_id = post.id
       WHERE post.status = 'published'
         AND link.target_type = $1
         AND link.target_id = $2
         AND (
           $3::timestamptz IS NULL
           OR post.published_at < $3
           OR (post.published_at = $3 AND post.id < $4::uuid)
         )
       ORDER BY post.published_at DESC, post.id DESC
       LIMIT $5`,
      [query.type, query.id, query.cursor?.publishedAt ?? null, query.cursor?.id ?? null, query.limit],
    );
    const items = await this.presentMany(rows.rows, user, new Set());
    const last = rows.rows.at(-1);
    const nextCursor =
      rows.rows.length === query.limit && last?.published_at
        ? encodeFeedCursor(last.published_at.toISOString(), last.id)
        : null;
    return { items, nextCursor };
  }

  async detail(postId: string, user?: AuthenticatedUser): Promise<Record<string, unknown>> {
    const post = await this.requirePost(postId);
    if (!this.canView(post, user)) throw new ApiException(404, 'NOT_FOUND');
    const [presented] = await this.presentMany([post], user, await this.pinSet([post.id]));
    const comments = await this.commentsFor(post.id);
    return {
      ...presented,
      ...(this.canSeeModeration(post, user) ? { moderation: moderationOf(post.moderation) } : {}),
      comments,
    };
  }

  async create(user: AuthenticatedUser, input: CreatePostInput): Promise<Record<string, unknown>> {
    await this.requirePhoneVerified(user.id);
    const sportId = await this.requireSport(input.sportId ?? null);
    const assetIds = input.assetIds ?? [];
    if (new Set(assetIds).size !== assetIds.length) throw new ApiException(400, 'VALIDATION_FAILED');
    const links = input.links ?? [];
    if (new Set(links.map((link) => `${link.type}:${link.id}`)).size !== links.length) {
      throw new ApiException(400, 'VALIDATION_FAILED');
    }
    await this.assertDailyPostLimit(user.id);
    await this.assertLinks(links);
    const images = await this.moderateImages(user.id, assetIds);
    const text = await this.moderation.checkText({ text: input.title ? `${input.title}\n${input.body}` : input.body });
    const verdicts = [text.verdict, ...images.map((image) => image.verdict)];
    const status = outcomeStatus(verdicts);
    const moderation = {
      text: { verdict: text.verdict, labels: text.labels },
      images: images.map((image) => ({ assetId: image.assetId, verdict: image.verdict, labels: image.labels })),
    };
    const id = randomUUID();
    const occurredAt = new Date().toISOString();
    const reason = moderationReason(text, images);
    await withTransaction(this.pool, async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`community.post.${user.id}`]);
      if (await this.postsToday(client, user.id) >= POST_DAILY_LIMIT) throw new ApiException(429, 'RATE_LIMITED');
      const publishedAt = status === 'published' ? occurredAt : null;
      await client.query(
        `INSERT INTO mod_community.post
          (id, author_account_id, sport_id, type, title, body, status, moderation, published_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9)`,
        [id, user.id, sportId, input.type, input.title ?? null, input.body, status, JSON.stringify(moderation), publishedAt],
      );
      for (const [index, assetId] of assetIds.entries()) {
        await client.query(
          `INSERT INTO mod_community.post_media (post_id, asset_id, sort_order) VALUES ($1, $2, $3)`,
          [id, assetId, index],
        );
      }
      for (const [index, link] of links.entries()) {
        await client.query(
          `INSERT INTO mod_community.post_link (post_id, target_type, target_id, sort_order) VALUES ($1, $2, $3, $4)`,
          [id, link.type, link.id, index],
        );
      }
      if (status === 'published') {
        await this.events.publish(
          'community.post_published',
          { postId: id, authorAccountId: user.id, sportId, type: input.type, occurredAt },
          client,
        );
        if (drawSpotCheck()) {
          await client.query(
            `INSERT INTO mod_community.spot_check_queue (id, post_id, status)
             SELECT $1, $2, 'open'
             WHERE NOT EXISTS (
               SELECT 1 FROM mod_community.spot_check_queue WHERE post_id = $2 AND status = 'open'
             )`,
            [randomUUID(), id],
          );
        }
      }
      if (status === 'rejected') {
        await this.events.publish(
          'community.post_rejected',
          { postId: id, authorAccountId: user.id, reason, occurredAt },
          client,
        );
      }
    });
    if (status === 'rejected') throw new ApiException(422, 'MODERATION_REJECTED');
    return this.detail(id, user);
  }

  async remove(user: AuthenticatedUser, postId: string): Promise<void> {
    const post = await this.requirePost(postId);
    if (isModerator(user)) {
      await this.markRemoved(post, user.id, true);
      return;
    }
    if (user.realm === 'admin' || post.author_account_id !== user.id || post.status !== 'draft') {
      throw new ApiException(403, 'FORBIDDEN');
    }
    await this.markRemoved(post, user.id, false);
  }

  async comment(user: AuthenticatedUser, postId: string, input: CreateCommentInput): Promise<Record<string, unknown>> {
    const post = await this.requirePost(postId);
    if (!this.canView(post, user) || post.status !== 'published') throw new ApiException(404, 'NOT_FOUND');
    await this.limits.hit(`community:comment:${user.id}`, COMMENT_HOURLY_LIMIT, COMMENT_WINDOW_MS, 'RATE_LIMITED');
    const decision = await this.moderation.checkText({ text: input.body });
    if (decision.verdict !== 'pass') throw new ApiException(422, 'MODERATION_REJECTED');
    const id = randomUUID();
    const occurredAt = new Date().toISOString();
    const parentId = await this.resolveParent(postId, input.parentCommentId ?? null);
    await withTransaction(this.pool, async (client) => {
      await client.query(
        `INSERT INTO mod_community.comment
          (id, post_id, parent_comment_id, author_account_id, body, status, moderation)
         VALUES ($1, $2, $3, $4, $5, 'visible', $6::jsonb)`,
        [id, postId, parentId, user.id, input.body, JSON.stringify({ verdict: decision.verdict, labels: decision.labels })],
      );
      await client.query(
        `UPDATE mod_community.post SET comment_count = comment_count + 1, updated_at = now() WHERE id = $1`,
        [postId],
      );
      await this.events.publish(
        'community.comment_created',
        { commentId: id, postId, authorAccountId: user.id, occurredAt },
        client,
      );
    });
    return {
      id,
      postId,
      parentCommentId: parentId,
      authorAccountId: user.id,
      body: input.body,
      status: 'visible',
      createdAt: occurredAt,
    };
  }

  async like(user: AuthenticatedUser, postId: string): Promise<{ liked: boolean; likeCount: number }> {
    const toggled = await this.toggle(user, postId, 'post_like', 'like_count');
    return { liked: toggled.on, likeCount: toggled.count };
  }

  async save(user: AuthenticatedUser, postId: string): Promise<{ saved: boolean; saveCount: number }> {
    const toggled = await this.toggle(user, postId, 'post_save', 'save_count');
    return { saved: toggled.on, saveCount: toggled.count };
  }

  async report(user: AuthenticatedUser, input: CreateReportInput): Promise<Record<string, unknown>> {
    if (input.targetKind === 'post') {
      const post = await this.requirePost(input.targetId);
      if (!this.canView(post, user) || post.status === 'removed') throw new ApiException(404, 'NOT_FOUND');
    } else {
      const comment = await this.findComment(input.targetId);
      if (!comment || comment.status !== 'visible') throw new ApiException(404, 'NOT_FOUND');
      const post = await this.requirePost(comment.post_id);
      if (!this.canView(post, user) || post.status !== 'published') throw new ApiException(404, 'NOT_FOUND');
    }
    const id = randomUUID();
    const occurredAt = new Date().toISOString();
    await withTransaction(this.pool, async (client) => {
      await client.query(
        `INSERT INTO mod_community.content_report
          (id, reporter_account_id, target_kind, target_id, reason_code, note, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'open')`,
        [id, user.id, input.targetKind, input.targetId, input.reasonCode, input.note ?? null],
      );
      await this.events.publish(
        'community.report_created',
        {
          reportId: id,
          targetKind: input.targetKind,
          targetId: input.targetId,
          reporterAccountId: user.id,
          reasonCode: input.reasonCode,
          occurredAt,
        },
        client,
      );
    });
    return {
      id,
      targetKind: input.targetKind,
      targetId: input.targetId,
      reasonCode: input.reasonCode,
      note: input.note ?? null,
      status: 'open',
      createdAt: occurredAt,
    };
  }

  async moderationQueue(): Promise<Record<string, unknown>> {
    const posts = await this.pool.query<PostRow>(
      `SELECT ${POST_COLUMNS} FROM mod_community.post
       WHERE status = 'pending_review'
       ORDER BY created_at ASC, id ASC
       LIMIT 100`,
    );
    const reports = await this.pool.query<{
      id: string;
      reporter_account_id: string;
      target_kind: string;
      target_id: string;
      reason_code: string;
      note: string | null;
      status: string;
      created_at: Date;
    }>(
      `SELECT id, reporter_account_id, target_kind, target_id, reason_code, note, status, created_at
       FROM mod_community.content_report
       WHERE status = 'open'
       ORDER BY created_at ASC, id ASC
       LIMIT 100`,
    );
    return {
      posts: posts.rows.map((post) => ({
        id: post.id,
        authorAccountId: post.author_account_id,
        sportId: post.sport_id,
        type: post.type,
        title: post.title,
        body: post.body,
        status: post.status,
        createdAt: post.created_at.toISOString(),
        moderation: moderationOf(post.moderation),
      })),
      reports: reports.rows.map((report) => ({
        id: report.id,
        reporterAccountId: report.reporter_account_id,
        targetKind: report.target_kind,
        targetId: report.target_id,
        reasonCode: report.reason_code,
        note: report.note,
        status: report.status,
        createdAt: report.created_at.toISOString(),
      })),
    };
  }

  async spotCheckQueue(): Promise<Record<string, unknown>> {
    const rows = await this.pool.query<{ id: string; post_id: string; enqueued_at: Date; status: string }>(
      `SELECT id, post_id, enqueued_at, status
       FROM mod_community.spot_check_queue
       WHERE status = 'open'
       ORDER BY enqueued_at ASC, id ASC
       LIMIT 100`,
    );
    const items = [];
    for (const row of rows.rows) {
      const post = await this.findPost(row.post_id);
      items.push({
        id: row.id,
        postId: row.post_id,
        enqueuedAt: row.enqueued_at.toISOString(),
        status: row.status,
        post: post
          ? { id: post.id, status: post.status, type: post.type, body: post.body, sportId: post.sport_id }
          : null,
      });
    }
    return { items };
  }

  async decide(user: AuthenticatedUser, postId: string, input: DecisionInput): Promise<Record<string, unknown>> {
    if (!isModerator(user)) throw new ApiException(403, 'FORBIDDEN');
    const post = await this.requirePost(postId);
    const occurredAt = new Date().toISOString();
    await withTransaction(this.pool, async (client) => {
      await this.applyDecision(client, post, input.decision, user.id, occurredAt);
      await client.query(
        `UPDATE mod_community.spot_check_queue
         SET status = 'cleared', reviewed_by = $2
         WHERE post_id = $1 AND status = 'open'`,
        [post.id, user.id],
      );
      if (input.decision !== 'approve' || post.status === 'pending_review') {
        await client.query(
          `UPDATE mod_community.content_report SET status = 'closed' WHERE target_kind = 'post' AND target_id = $1 AND status = 'open'`,
          [post.id],
        );
      }
      await this.audit.append({
        actorType: 'admin',
        actorId: user.id,
        action: 'community.moderation_decision',
        targetType: 'post',
        targetId: post.id,
        metadata: { decision: input.decision, from: post.status },
        client,
      });
    });
    const fresh = await this.findPost(postId);
    if (!fresh || !this.canView(fresh, user)) return { id: postId, status: fresh?.status ?? 'removed' };
    return this.detail(postId, user);
  }

  async pin(user: AuthenticatedUser, input: PinInput): Promise<Record<string, unknown>> {
    if (!isModerator(user)) throw new ApiException(403, 'FORBIDDEN');
    await this.requireSport(input.sportId);
    const post = await this.requirePost(input.postId);
    if (post.status !== 'published' || post.sport_id !== input.sportId) throw new ApiException(409, 'CONFLICT');
    const pinnedAt = new Date().toISOString();
    await withTransaction(this.pool, async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`community.pin.${input.sportId}`]);
      const existing = await client.query(
        `SELECT 1 FROM mod_community.post_pin WHERE sport_id = $1 AND post_id = $2`,
        [input.sportId, input.postId],
      );
      if ((existing.rowCount ?? 0) > 0) {
        await client.query(
          `UPDATE mod_community.post_pin SET pinned_at = $3, pinned_by = $4 WHERE sport_id = $1 AND post_id = $2`,
          [input.sportId, input.postId, pinnedAt, user.id],
        );
      } else {
        const count = await client.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM mod_community.post_pin WHERE sport_id = $1`,
          [input.sportId],
        );
        if ((count.rows[0]?.n ?? 0) >= PIN_LIMIT) throw new ApiException(409, 'PIN_LIMIT_EXCEEDED');
        try {
          await client.query(
            `INSERT INTO mod_community.post_pin (sport_id, post_id, pinned_at, pinned_by) VALUES ($1, $2, $3, $4)`,
            [input.sportId, input.postId, pinnedAt, user.id],
          );
        } catch (error) {
          if (isPinLimitError(error)) throw new ApiException(409, 'PIN_LIMIT_EXCEEDED');
          throw error;
        }
      }
      await this.audit.append({
        actorType: 'admin',
        actorId: user.id,
        action: 'community.pin',
        targetType: 'post',
        targetId: input.postId,
        metadata: { sportId: input.sportId },
        client,
      });
    });
    return { sportId: input.sportId, postId: input.postId, pinnedAt };
  }

  async unpin(user: AuthenticatedUser, sportId: string, postId: string): Promise<void> {
    if (!isModerator(user)) throw new ApiException(403, 'FORBIDDEN');
    const removed = await this.pool.query(
      `DELETE FROM mod_community.post_pin WHERE sport_id = $1 AND post_id = $2`,
      [sportId, postId],
    );
    if ((removed.rowCount ?? 0) === 0) throw new ApiException(404, 'NOT_FOUND');
    await this.audit.append({
      actorType: 'admin',
      actorId: user.id,
      action: 'community.unpin',
      targetType: 'post',
      targetId: postId,
      metadata: { sportId },
    });
  }

  private async onAssetRejected(payload: unknown, client: PoolClient): Promise<void> {
    const parsed = mediaAssetRejectedSchema.safeParse(payload);
    if (!parsed.success || parsed.data.purpose !== 'post') return;
    const rows = await client.query<{ id: string; author_account_id: string }>(
      `SELECT post.id, post.author_account_id
       FROM mod_community.post_media media
       JOIN mod_community.post post ON post.id = media.post_id
       WHERE media.asset_id = $1 AND post.status = 'draft'`,
      [parsed.data.assetId],
    );
    for (const row of rows.rows) {
      await this.notifications.deliverWithin(client, {
        userId: row.author_account_id,
        templateKey: 'community.update',
        category: 'community',
        payload: { title: '图片未通过审核' },
        channels: ['inbox'],
      });
    }
  }

  private async applyDecision(
    client: PoolClient,
    post: PostRow,
    decision: DecisionInput['decision'],
    actorId: string,
    occurredAt: string,
  ): Promise<void> {
    if (post.status === 'removed') throw new ApiException(409, 'CONFLICT');
    if (decision === 'approve') {
      if (post.status === 'published') return;
      if (post.status !== 'pending_review') throw new ApiException(409, 'CONFLICT');
      await client.query(
        `UPDATE mod_community.post
         SET status = 'published', published_at = $2, updated_at = now()
         WHERE id = $1 AND status = 'pending_review'`,
        [post.id, occurredAt],
      );
      await this.events.publish(
        'community.post_published',
        { postId: post.id, authorAccountId: post.author_account_id, sportId: post.sport_id, type: post.type, occurredAt },
        client,
      );
      return;
    }
    if (decision === 'reject') {
      if (post.status === 'rejected') return;
      if (post.status !== 'pending_review' && post.status !== 'published') throw new ApiException(409, 'CONFLICT');
      await client.query(
        `UPDATE mod_community.post SET status = 'rejected', updated_at = now() WHERE id = $1`,
        [post.id],
      );
      await this.events.publish(
        'community.post_rejected',
        { postId: post.id, authorAccountId: post.author_account_id, reason: 'moderator', occurredAt },
        client,
      );
      return;
    }
    if (post.status === 'draft') {
      await client.query(`UPDATE mod_community.post SET status = 'removed', updated_at = now() WHERE id = $1`, [post.id]);
      return;
    }
    await client.query(`UPDATE mod_community.post SET status = 'removed', updated_at = now() WHERE id = $1`, [post.id]);
    await this.events.publish('community.post_removed', { postId: post.id, actorId, occurredAt }, client);
  }

  private async markRemoved(post: PostRow, actorId: string, byModerator: boolean): Promise<void> {
    if (post.status === 'removed') throw new ApiException(404, 'NOT_FOUND');
    const occurredAt = new Date().toISOString();
    await withTransaction(this.pool, async (client) => {
      const updated = await client.query(
        `UPDATE mod_community.post SET status = 'removed', updated_at = now()
         WHERE id = $1 AND status = $2`,
        [post.id, post.status],
      );
      if ((updated.rowCount ?? 0) === 0) throw new ApiException(409, 'CONFLICT');
      const emit = byModerator && post.status !== 'draft';
      if (emit) {
        await this.events.publish('community.post_removed', { postId: post.id, actorId, occurredAt }, client);
        await client.query(
          `UPDATE mod_community.content_report SET status = 'closed'
           WHERE target_kind = 'post' AND target_id = $1 AND status = 'open'`,
          [post.id],
        );
      }
      if (byModerator) {
        await this.audit.append({
          actorType: 'admin',
          actorId,
          action: 'community.post_removed',
          targetType: 'post',
          targetId: post.id,
          client,
        });
      }
    });
  }

  private async toggle(
    user: AuthenticatedUser,
    postId: string,
    table: 'post_like' | 'post_save',
    column: 'like_count' | 'save_count',
  ): Promise<{ on: boolean; count: number }> {
    const post = await this.requirePost(postId);
    if (post.status !== 'published') throw new ApiException(404, 'NOT_FOUND');
    return withTransaction(this.pool, async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`community.${table}.${postId}.${user.id}`]);
      const deleted = await client.query(
        `DELETE FROM mod_community.${table} WHERE post_id = $1 AND account_id = $2`,
        [postId, user.id],
      );
      const on = (deleted.rowCount ?? 0) === 0;
      if (on) {
        await client.query(`INSERT INTO mod_community.${table} (post_id, account_id) VALUES ($1, $2)`, [postId, user.id]);
      }
      const counts = await client.query<{ n: number }>(
        `UPDATE mod_community.post
         SET ${column} = GREATEST(${column} + $2, 0), updated_at = now()
         WHERE id = $1
         RETURNING ${column} AS n`,
        [postId, on ? 1 : -1],
      );
      return { on, count: counts.rows[0]?.n ?? 0 };
    });
  }

  private async resolveParent(postId: string, parentCommentId: string | null): Promise<string | null> {
    if (!parentCommentId) return null;
    const parent = await this.findComment(parentCommentId);
    if (!parent || parent.post_id !== postId || parent.status !== 'visible') throw new ApiException(404, 'NOT_FOUND');
    const rootId = commentParentId({ id: parent.id, parentCommentId: parent.parent_comment_id });
    if (rootId === parent.id) return parent.id;
    const root = await this.findComment(rootId);
    if (!root || root.post_id !== postId || root.status !== 'visible' || root.parent_comment_id) {
      throw new ApiException(404, 'NOT_FOUND');
    }
    return root.id;
  }

  private async assertLinks(links: { type: string; id: string }[]): Promise<void> {
    for (const link of links) {
      if (!this.extensions.knowsLinkTarget(link.type)) throw new ApiException(422, 'LINK_TARGET_UNKNOWN');
      const resolved = await this.extensions.resolveLinkTarget(link.type, link.id);
      if (!resolved) throw new ApiException(404, 'NOT_FOUND');
    }
  }

  private async moderateImages(
    authorId: string,
    assetIds: string[],
  ): Promise<{ assetId: string; verdict: ModerationVerdict; labels: string[] }[]> {
    if (assetIds.length === 0) return [];
    const rows = await this.pool.query<AssetRow>(
      `SELECT id, owner_type, owner_id, purpose::text AS purpose, status::text AS status, storage_key
       FROM core_media.asset WHERE id = ANY($1::uuid[])`,
      [assetIds],
    );
    const byId = new Map(rows.rows.map((row) => [row.id, row]));
    const decisions = [];
    for (const assetId of assetIds) {
      const asset = byId.get(assetId);
      if (!asset || asset.owner_type !== 'user' || asset.owner_id !== authorId) throw new ApiException(404, 'NOT_FOUND');
      if (asset.purpose !== 'post') throw new ApiException(400, 'VALIDATION_FAILED');
      if (asset.status === 'rejected') throw new ApiException(409, 'ASSET_REJECTED');
      if (asset.status !== 'usable') throw new ApiException(409, 'ASSET_NOT_USABLE');
      const variant = await this.pool.query<{ storage_key: string }>(
        `SELECT storage_key FROM core_media.asset_variant WHERE asset_id = $1 AND variant = 'medium'`,
        [assetId],
      );
      const key = variant.rows[0]?.storage_key ?? asset.storage_key;
      const url = await this.storage.presignGet({ key, expiresInSeconds: READ_TTL_SECONDS });
      const decision = await this.moderation.checkImage({ url });
      decisions.push({ assetId, verdict: decision.verdict, labels: decision.labels });
    }
    return decisions;
  }

  private async requirePhoneVerified(userId: string): Promise<void> {
    const rows = await this.pool.query<{ real_name_status: string }>(
      `SELECT real_name_status::text AS real_name_status FROM core_identity.users WHERE id = $1`,
      [userId],
    );
    if (rows.rows[0]?.real_name_status !== 'phone_verified') throw new ApiException(403, 'REAL_NAME_REQUIRED');
  }

  private async requireSport(sportId: string | null): Promise<string | null> {
    if (!sportId) return null;
    const rows = await this.pool.query(`SELECT 1 FROM core_sports.sports WHERE id = $1`, [sportId]);
    if ((rows.rowCount ?? 0) === 0) throw new ApiException(404, 'SPORT_NOT_FOUND');
    return sportId;
  }

  private async assertDailyPostLimit(userId: string): Promise<void> {
    if (await this.postsToday(this.pool, userId) >= POST_DAILY_LIMIT) throw new ApiException(429, 'RATE_LIMITED');
  }

  private async postsToday(db: Pool | PoolClient, userId: string): Promise<number> {
    const start = shanghaiDayStart(new Date());
    const end = shanghaiDayEnd(start);
    const rows = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM mod_community.post
       WHERE author_account_id = $1 AND created_at >= $2 AND created_at < $3`,
      [userId, start, end],
    );
    return rows.rows[0]?.n ?? 0;
  }

  private async publishedPage(
    sportId: string | null,
    type: string | null,
    cursor: FeedCursor | null,
    limit: number,
    excludeIds: string[],
  ): Promise<PostRow[]> {
    const rows = await this.pool.query<PostRow>(
      `SELECT ${POST_COLUMNS}
       FROM mod_community.post
       WHERE status = 'published'
         AND ($1::text IS NULL OR sport_id = $1)
         AND ($2::text IS NULL OR type = $2)
         AND NOT (id = ANY($3::uuid[]))
         AND (
           $4::timestamptz IS NULL
           OR published_at < $4
           OR (published_at = $4 AND id < $5::uuid)
         )
       ORDER BY published_at DESC, id DESC
       LIMIT $6`,
      [sportId, type, excludeIds, cursor?.publishedAt ?? null, cursor?.id ?? null, limit],
    );
    return rows.rows;
  }

  private async pinnedPosts(sportId: string, type: string | null): Promise<PostRow[]> {
    const rows = await this.pool.query<PostRow>(
      `SELECT post.id, post.author_account_id, post.sport_id, post.type, post.title, post.body, post.status,
              post.moderation, post.like_count, post.comment_count, post.save_count, post.published_at,
              post.created_at, post.updated_at
       FROM mod_community.post_pin pin
       JOIN mod_community.post post ON post.id = pin.post_id
       WHERE pin.sport_id = $1
         AND post.status = 'published'
         AND ($2::text IS NULL OR post.type = $2)
       ORDER BY pin.pinned_at DESC, post.id DESC
       LIMIT $3`,
      [sportId, type, PIN_LIMIT],
    );
    return rows.rows;
  }

  private async presentMany(posts: PostRow[], user: AuthenticatedUser | undefined, pinned: Set<string>): Promise<Record<string, unknown>[]> {
    if (posts.length === 0) return [];
    const ids = posts.map((post) => post.id);
    const media = await this.pool.query<{ post_id: string; asset_id: string; sort_order: number }>(
      `SELECT post_id, asset_id, sort_order FROM mod_community.post_media
       WHERE post_id = ANY($1::uuid[]) ORDER BY sort_order ASC`,
      [ids],
    );
    const links = await this.pool.query<{ post_id: string; target_type: string; target_id: string; sort_order: number }>(
      `SELECT post_id, target_type, target_id, sort_order FROM mod_community.post_link
       WHERE post_id = ANY($1::uuid[]) ORDER BY sort_order ASC`,
      [ids],
    );
    const flags = user ? await this.flagsFor(user.id, ids) : { likes: new Set<string>(), saves: new Set<string>() };
    const resolved = new Map<string, LinkTarget | null>();
    for (const link of links.rows) {
      const key = `${link.target_type}:${link.target_id}`;
      if (!resolved.has(key)) resolved.set(key, await this.extensions.resolveLinkTarget(link.target_type, link.target_id));
    }
    const mediaByPost = group(media.rows, (row) => row.post_id);
    const linksByPost = group(links.rows, (row) => row.post_id);
    return posts.map((post) => ({
      id: post.id,
      authorAccountId: post.author_account_id,
      sportId: post.sport_id,
      type: post.type,
      title: post.title,
      body: post.body,
      status: post.status,
      likeCount: post.like_count,
      commentCount: post.comment_count,
      saveCount: post.save_count,
      publishedAt: post.published_at ? post.published_at.toISOString() : null,
      createdAt: post.created_at.toISOString(),
      pinned: pinned.has(post.id),
      liked: flags.likes.has(post.id),
      saved: flags.saves.has(post.id),
      assetIds: (mediaByPost.get(post.id) ?? []).map((row) => row.asset_id),
      links: (linksByPost.get(post.id) ?? []).map((link) => {
        const target = resolved.get(`${link.target_type}:${link.target_id}`) ?? null;
        return {
          type: link.target_type,
          id: link.target_id,
          titleZh: target?.titleZh ?? null,
          titleEn: target?.titleEn ?? null,
          sportId: target?.sportId ?? null,
          thumbnailAssetId: target?.thumbnailAssetId ?? null,
          deepLink: target?.deepLink ?? null,
        };
      }),
    }));
  }

  private async commentsFor(postId: string): Promise<Record<string, unknown>[]> {
    const rows = await this.pool.query<CommentRow>(
      `SELECT id, post_id, parent_comment_id, author_account_id, body, status, created_at
       FROM mod_community.comment
       WHERE post_id = $1 AND status = 'visible'
       ORDER BY created_at ASC, id ASC`,
      [postId],
    );
    const replies = new Map<string, CommentRow[]>();
    const roots: CommentRow[] = [];
    for (const row of rows.rows) {
      if (!row.parent_comment_id) roots.push(row);
      else {
        const list = replies.get(row.parent_comment_id) ?? [];
        list.push(row);
        replies.set(row.parent_comment_id, list);
      }
    }
    return roots.map((root) => ({
      ...presentComment(root),
      replies: (replies.get(root.id) ?? []).map((reply) => presentComment(reply)),
    }));
  }

  private async flagsFor(accountId: string, postIds: string[]): Promise<{ likes: Set<string>; saves: Set<string> }> {
    const likes = await this.pool.query<{ post_id: string }>(
      `SELECT post_id FROM mod_community.post_like WHERE account_id = $1 AND post_id = ANY($2::uuid[])`,
      [accountId, postIds],
    );
    const saves = await this.pool.query<{ post_id: string }>(
      `SELECT post_id FROM mod_community.post_save WHERE account_id = $1 AND post_id = ANY($2::uuid[])`,
      [accountId, postIds],
    );
    return {
      likes: new Set(likes.rows.map((row) => row.post_id)),
      saves: new Set(saves.rows.map((row) => row.post_id)),
    };
  }

  private async pinSet(postIds: string[]): Promise<Set<string>> {
    const rows = await this.pool.query<{ post_id: string }>(
      `SELECT post_id FROM mod_community.post_pin WHERE post_id = ANY($1::uuid[])`,
      [postIds],
    );
    return new Set(rows.rows.map((row) => row.post_id));
  }

  private canView(post: PostRow, user: AuthenticatedUser | undefined): boolean {
    if (post.status === 'published') return true;
    if (post.status === 'removed' || !user) return false;
    if (isModerator(user)) return true;
    return user.realm !== 'admin' && user.id === post.author_account_id;
  }

  private canSeeModeration(post: PostRow, user: AuthenticatedUser | undefined): boolean {
    if (!user || post.status === 'published') return false;
    return isModerator(user) || user.id === post.author_account_id;
  }

  private async requirePost(postId: string): Promise<PostRow> {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(postId)) {
      throw new ApiException(404, 'NOT_FOUND');
    }
    const post = await this.findPost(postId);
    if (!post) throw new ApiException(404, 'NOT_FOUND');
    return post;
  }

  private async findPost(postId: string): Promise<PostRow | null> {
    const rows = await this.pool.query<PostRow>(`SELECT ${POST_COLUMNS} FROM mod_community.post WHERE id = $1`, [postId]);
    return rows.rows[0] ?? null;
  }

  private async findComment(commentId: string): Promise<CommentRow | null> {
    const rows = await this.pool.query<CommentRow>(
      `SELECT id, post_id, parent_comment_id, author_account_id, body, status, created_at
       FROM mod_community.comment WHERE id = $1`,
      [commentId],
    );
    return rows.rows[0] ?? null;
  }

  private async exportForUser(userId: string): Promise<Record<string, unknown>> {
    const posts = await this.pool.query(
      `SELECT id, sport_id, type, title, body, status, created_at
       FROM mod_community.post WHERE author_account_id = $1 ORDER BY created_at ASC, id ASC`,
      [userId],
    );
    const comments = await this.pool.query(
      `SELECT id, post_id, body, status, created_at
       FROM mod_community.comment WHERE author_account_id = $1 ORDER BY created_at ASC, id ASC`,
      [userId],
    );
    return {
      posts: posts.rows.map((row: { id: string; sport_id: string | null; type: string; title: string | null; body: string; status: string; created_at: Date }) => ({
        id: row.id,
        sportId: row.sport_id,
        type: row.type,
        title: row.title,
        body: row.body,
        status: row.status,
        createdAt: row.created_at.toISOString(),
      })),
      comments: comments.rows.map((row: { id: string; post_id: string; body: string; status: string; created_at: Date }) => ({
        id: row.id,
        postId: row.post_id,
        body: row.body,
        status: row.status,
        createdAt: row.created_at.toISOString(),
      })),
    };
  }
}

function outcomeStatus(verdicts: ModerationVerdict[]): 'published' | 'pending_review' | 'rejected' {
  if (verdicts.includes('block')) return 'rejected';
  if (verdicts.includes('review')) return 'pending_review';
  return 'published';
}

function moderationReason(
  text: ModerationDecision,
  images: { labels: string[] }[],
): string {
  const labels = [...text.labels, ...images.flatMap((image) => image.labels)].filter((label) => label.length > 0);
  return labels[0] ?? 'block';
}

function moderationOf(value: unknown): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  return {};
}

function presentComment(row: CommentRow): Record<string, unknown> {
  return {
    id: row.id,
    authorAccountId: row.author_account_id,
    parentCommentId: row.parent_comment_id,
    body: row.body,
    createdAt: row.created_at.toISOString(),
  };
}

function group<T>(rows: T[], key: (row: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const list = map.get(id) ?? [];
    list.push(row);
    map.set(id, list);
  }
  return map;
}

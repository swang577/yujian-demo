import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { assertMainlandPhone } from '../identity/phone';
import type { Env } from '../config/env';
import { ENV, PG_POOL } from '../config/tokens';
import { AuditLogService } from '../kernel/audit/audit-log.service';
import { withTransaction } from '../kernel/db/tx';
import { EventBus } from '../kernel/events/event-bus';
import { ExtensionRegistry } from '../kernel/extension-points';
import { ApiException } from '../kernel/http/api.exception';
import { RateLimiter } from '../kernel/http/rate-limiter';
import { hmacSha256Hex } from '../kernel/security/hash';
import { BADMINTON_LEVELS, BADMINTON_SCALE_ID, CATALOG, guideFor, profileSchemaFor, type CatalogSport, type GuideBlock } from './catalog';
import { assertDraftSchema, schemaErrors } from './schema-validator';
import { compareSemver, isSemver } from './semver';

export interface SportListItem {
  id: string;
  name: string;
  nameZh: string;
  nameEn: string;
  open: boolean;
  iconKey: string;
}

export interface SportDetail extends SportListItem {
  levels: { scaleKey: string; min: number; max: number; labels: Record<string, string> }[];
}

interface SportRow {
  id: string;
  name_zh: string;
  name_en: string;
  open: boolean;
  icon_key: string;
}

interface SchemaRow {
  sport_id: string;
  version: string;
  json_schema: unknown;
}

@Injectable()
export class SportsService implements OnModuleInit {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) private readonly env: Env,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.ensureCatalog();
    this.extensions.registerCapabilitySports({
      id: 'sports',
      sports: () => this.capabilitySports(),
    });
  }

  async list(lang?: string): Promise<{ items: SportListItem[] }> {
    const locale = guideLocale(lang, false);
    const rows = await this.pool.query<SportRow>(
      `SELECT id, name_zh, name_en, open, icon_key FROM core_sports.sports ORDER BY open DESC, sort_order ASC, id ASC`,
    );
    return { items: rows.rows.map((row) => this.toListItem(row, locale)) };
  }

  async get(sportId: string, lang?: string): Promise<SportDetail> {
    const locale = guideLocale(lang, false);
    const row = await this.requireRow(sportId);
    const levels = await this.pool.query<{ scale_key: string; min: number; max: number; labels: Record<string, string> }>(
      `SELECT scale_key, min, max, labels FROM core_sports.level_scales WHERE sport_id = $1 ORDER BY scale_key`,
      [sportId],
    );
    return {
      ...this.toListItem(row, locale),
      levels: levels.rows.map((level) => ({
        scaleKey: level.scale_key,
        min: level.min,
        max: level.max,
        labels: level.labels,
      })),
    };
  }

  async schema(sportId: string): Promise<{ sportId: string; version: string; jsonSchema: unknown }> {
    await this.requireRow(sportId);
    const active = await this.activeSchema(sportId);
    return { sportId, version: active.version, jsonSchema: active.json_schema };
  }

  async guide(sportId: string, lang?: string): Promise<GuideBlock & { sportId: string; lang: 'zh-CN' | 'en' }> {
    const locale = guideLocale(lang, true);
    await this.requireRow(sportId);
    const rows = await this.pool.query<{ what: string; who: string; types: GuideBlock['types']; costs: GuideBlock['cost']; faq: GuideBlock['faq'] }>(
      `SELECT what, who, types, costs, faq FROM core_sports.sport_guides WHERE sport_id = $1 AND locale = $2`,
      [sportId, locale],
    );
    const row = rows.rows[0];
    if (!row) throw new ApiException(404, 'SPORT_NOT_FOUND');
    return { sportId, lang: locale, what: row.what, who: row.who, types: row.types, cost: row.costs, faq: row.faq };
  }

  async notify(input: { sportId: string; accountId: string | null; phone: string | null }): Promise<{ registered: true }> {
    const sport = await this.requireRow(input.sportId);
    if (sport.open) throw new ApiException(409, 'CONFLICT');
    if (!input.accountId && !input.phone) throw new ApiException(400, 'VALIDATION_FAILED');
    const phone = input.phone ? assertMainlandPhone(input.phone) : null;
    const phoneHash = phone ? hmacSha256Hex(this.env.PHONE_HASH_SECRET, phone) : null;
    const bucket = input.accountId ?? phoneHash;
    if (!bucket) throw new ApiException(400, 'VALIDATION_FAILED');
    await this.limits.hit(`notify:${bucket}`, 5, 24 * 60 * 60 * 1000);
    const existing = await this.pool.query(
      `SELECT 1 FROM core_sports.sport_notify_requests
       WHERE sport_id = $1
         AND (($2::uuid IS NOT NULL AND account_id = $2) OR ($3::text IS NOT NULL AND phone_hash = $3))`,
      [input.sportId, input.accountId, phoneHash],
    );
    if ((existing.rowCount ?? 0) > 0) throw new ApiException(409, 'NOTIFY_ALREADY_REGISTERED');
    const occurredAt = new Date().toISOString();
    try {
      await withTransaction(this.pool, async (client) => {
        await client.query(
          `INSERT INTO core_sports.sport_notify_requests (id, sport_id, account_id, phone_hash) VALUES ($1, $2, $3, $4)`,
          [randomUUID(), input.sportId, input.accountId, phoneHash],
        );
        await this.events.publish(
          'sports.notify_requested',
          { sportId: input.sportId, accountId: input.accountId, occurredAt },
          client,
        );
      });
    } catch (error) {
      if (isUnique(error)) throw new ApiException(409, 'NOTIFY_ALREADY_REGISTERED');
      throw error;
    }
    return { registered: true };
  }

  async publishSchema(input: { sportId: string; version: string; jsonSchema: unknown; actorId: string }): Promise<{ sportId: string; version: string }> {
    await this.requireRow(input.sportId);
    if (!isSemver(input.version)) throw new ApiException(400, 'VALIDATION_FAILED');
    assertDraftSchema(input.jsonSchema);
    const current = await this.latestVersion(input.sportId);
    if (current && compareSemver(input.version, current) <= 0) throw new ApiException(409, 'SCHEMA_VERSION_CONFLICT');
    const occurredAt = new Date().toISOString();
    await withTransaction(this.pool, async (client) => {
      await client.query(
        `INSERT INTO core_sports.sport_profile_schemas (sport_id, version, json_schema, effective_at) VALUES ($1, $2, $3::jsonb, now())`,
        [input.sportId, input.version, JSON.stringify(input.jsonSchema)],
      );
      await this.events.publish(
        'sports.schema_updated',
        { sportId: input.sportId, schemaVersion: input.version, occurredAt },
        client,
      );
      await this.audit.append({
        actorType: 'user',
        actorId: input.actorId,
        action: 'sports.schema_updated',
        targetType: 'sport',
        targetId: input.sportId,
        metadata: { version: input.version },
        client,
      });
    });
    return { sportId: input.sportId, version: input.version };
  }

  async setOpen(sportId: string, open: boolean, actorId: string): Promise<{ sportId: string; open: boolean }> {
    const current = await this.requireRow(sportId);
    if (current.open === open) return { sportId, open };
    await withTransaction(this.pool, async (client) => {
      await client.query(`UPDATE core_sports.sports SET open = $2 WHERE id = $1`, [sportId, open]);
      const opening = !current.open && open;
      await this.events.publish(
        'sports.open_status_changed',
        { sportId, open, notifyWaitlist: opening },
        client,
      );
      await this.audit.append({
        actorType: 'user',
        actorId,
        action: 'sports.open_status_changed',
        targetType: 'sport',
        targetId: sportId,
        metadata: { open },
        client,
      });
      if (opening) await this.notifyWaitlist(client, sportId);
    });
    return { sportId, open };
  }

  async assertOpenProfile(sportId: string, fields: Record<string, unknown>): Promise<{ levelLabel: string | null }> {
    const sport = await this.requireRow(sportId);
    if (!sport.open) throw new ApiException(409, 'SPORT_CLOSED');
    const active = await this.activeSchema(sportId);
    if (schemaErrors(active.json_schema, fields).length > 0) throw new ApiException(422, 'PROFILE_SCHEMA_INVALID');
    return { levelLabel: await this.levelLabel(sportId, fields) };
  }

  async profileMatches(sportId: string, fields: unknown): Promise<boolean> {
    const active = await this.activeSchema(sportId);
    return schemaErrors(active.json_schema, fields).length === 0;
  }

  async capabilitySports(): Promise<{ id: string; open: boolean }[]> {
    const rows = await this.pool.query<{ id: string; open: boolean }>(
      `SELECT id, open FROM core_sports.sports ORDER BY open DESC, sort_order ASC, id ASC`,
    );
    return rows.rows;
  }

  private async notifyWaitlist(client: PoolClient, sportId: string): Promise<void> {
    const rows = await client.query<{ account_id: string }>(
      `SELECT account_id FROM core_sports.sport_notify_requests WHERE sport_id = $1 AND account_id IS NOT NULL`,
      [sportId],
    );
    await this.events.publish(
      'sports.waitlist_notified',
      {
        sportId,
        accountIds: rows.rows.map((row) => row.account_id),
        channels: ['push', 'inbox'],
      },
      client,
    );
  }

  private async levelLabel(sportId: string, fields: Record<string, unknown>): Promise<string | null> {
    if (typeof fields.lvl === 'string' && fields.lvl.trim()) return fields.lvl.trim();
    if (typeof fields.level !== 'number') return null;
    const rows = await this.pool.query<{ labels: Record<string, string> }>(
      `SELECT labels FROM core_sports.level_scales WHERE sport_id = $1 ORDER BY scale_key LIMIT 1`,
      [sportId],
    );
    return rows.rows[0]?.labels[String(fields.level)] ?? null;
  }

  private async activeSchema(sportId: string): Promise<SchemaRow> {
    const rows = await this.pool.query<SchemaRow>(
      `SELECT sport_id, version, json_schema FROM core_sports.sport_profile_schemas WHERE sport_id = $1 AND effective_at <= now()`,
      [sportId],
    );
    const best = rows.rows.reduce<SchemaRow | null>((current, row) => {
      if (!current || compareSemver(row.version, current.version) > 0) return row;
      return current;
    }, null);
    if (!best) throw new ApiException(404, 'SPORT_NOT_FOUND');
    return best;
  }

  private async latestVersion(sportId: string): Promise<string | null> {
    const rows = await this.pool.query<{ version: string }>(
      `SELECT version FROM core_sports.sport_profile_schemas WHERE sport_id = $1`,
      [sportId],
    );
    return rows.rows.reduce<string | null>((current, row) => {
      if (!current || compareSemver(row.version, current) > 0) return row.version;
      return current;
    }, null);
  }

  private async requireRow(sportId: string): Promise<SportRow> {
    const rows = await this.pool.query<SportRow>(
      `SELECT id, name_zh, name_en, open, icon_key FROM core_sports.sports WHERE id = $1`,
      [sportId],
    );
    const row = rows.rows[0];
    if (!row) throw new ApiException(404, 'SPORT_NOT_FOUND');
    return row;
  }

  private toListItem(row: SportRow, locale: 'zh-CN' | 'en'): SportListItem {
    return {
      id: row.id,
      name: locale === 'en' ? row.name_en : row.name_zh,
      nameZh: row.name_zh,
      nameEn: row.name_en,
      open: row.open,
      iconKey: row.icon_key,
    };
  }

  private async ensureCatalog(): Promise<void> {
    await withTransaction(this.pool, async (client) => {
      for (const sport of CATALOG) {
        await client.query(
          `INSERT INTO core_sports.sports (id, name_zh, name_en, open, sort_order, icon_key)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (id) DO NOTHING`,
          [sport.id, sport.nameZh, sport.nameEn, sport.open, sport.sortOrder, sport.iconKey],
        );
        await client.query(
          `INSERT INTO core_sports.sport_profile_schemas (sport_id, version, json_schema, effective_at)
           VALUES ($1, '1.0.0', $2::jsonb, now())
           ON CONFLICT (sport_id, version) DO NOTHING`,
          [sport.id, JSON.stringify(profileSchemaFor(sport.id))],
        );
        await this.insertGuide(client, sport, 'zh-CN');
        await this.insertGuide(client, sport, 'en');
      }
      await client.query(
        `INSERT INTO core_sports.level_scales (id, sport_id, scale_key, min, max, labels)
         VALUES ($1, 'badminton', 'club', 1, 5, $2::jsonb)
         ON CONFLICT (sport_id, scale_key) DO NOTHING`,
        [BADMINTON_SCALE_ID, JSON.stringify(BADMINTON_LEVELS)],
      );
    });
  }

  private async insertGuide(client: PoolClient, sport: CatalogSport, locale: 'zh-CN' | 'en'): Promise<void> {
    const guide = guideFor(sport, locale);
    await client.query(
      `INSERT INTO core_sports.sport_guides (sport_id, locale, what, who, types, costs, faq)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb)
       ON CONFLICT (sport_id, locale) DO NOTHING`,
      [sport.id, locale, guide.what, guide.who, JSON.stringify(guide.types), JSON.stringify(guide.cost), JSON.stringify(guide.faq)],
    );
  }
}

function guideLocale(lang: string | undefined, strict: boolean): 'zh-CN' | 'en' {
  if (!lang) return 'zh-CN';
  const value = lang.toLowerCase();
  if (value === 'zh-cn' || value === 'zh' || value.startsWith('zh-')) return 'zh-CN';
  if (value === 'en' || value.startsWith('en-')) return 'en';
  if (!strict) return 'zh-CN';
  throw new ApiException(400, 'VALIDATION_FAILED');
}

function isUnique(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: string }).code === '23505';
}

import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown, type OnModuleInit } from '@nestjs/common';
import { Queue, Worker, type ConnectionOptions } from 'bullmq';
import type { Pool, PoolClient } from 'pg';
import { MODERATION_PROVIDER, OBJECT_STORAGE } from '../../ports/tokens';
import type { ModerationProvider } from '../../ports/moderation-provider';
import type { ObjectStorage } from '../../ports/object-storage';
import type { Env } from '../config/env';
import { ENV, PG_POOL } from '../config/tokens';
import type { AuthenticatedUser } from '../kernel/auth/decorators';
import { AuditLogService } from '../kernel/audit/audit-log.service';
import { withTransaction } from '../kernel/db/tx';
import { EventBus } from '../kernel/events/event-bus';
import { ApiException } from '../kernel/http/api.exception';
import { RateLimiter } from '../kernel/http/rate-limiter';
import { bullConnection } from '../kernel/redis';
import { TenancyService } from '../tenancy/tenancy.service';
import { encodeVariants } from './media.images';
import {
  HOUR_MS,
  INTENT_TTL_MS,
  MAX_BYTES,
  READ_LIMIT,
  READ_TTL_SECONDS,
  TENANT_INTENT_LIMIT,
  USER_INTENT_LIMIT,
  checksumHex,
  etagMatches,
  isPurpose,
  normalizeContentType,
  objectKey,
  purgeAtFor,
  storagePrefix,
  uploadIssue,
  type AssetStatus,
  type Purpose,
  type StoragePrefix,
  type VariantName,
} from './media.policy';
import { keepScheduled } from '../kernel/jobs/keep-scheduled';

const PROCESS_QUEUE = 'media-variants';
const PURGE_QUEUE = 'media-purge';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

interface AssetRow {
  id: string;
  owner_type: string;
  owner_id: string;
  purpose: Purpose;
  status: AssetStatus;
  content_type: string;
  byte_size: number;
  storage_key: string;
  storage_prefix: StoragePrefix;
  checksum_sha256: string | null;
  width: number | null;
  height: number | null;
  expires_at: Date | null;
}

interface UploadInput {
  purpose: Purpose;
  contentType: string;
  byteSize: number;
  checksumSha256?: string;
}

interface ReadItem {
  assetId: string;
  variant: VariantName;
}

@Injectable()
export class MediaService implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(MediaService.name);
  private readonly connection: ConnectionOptions;
  private queue: Queue | undefined;
  private purgeQueue: Queue | undefined;
  private requeueTimer: NodeJS.Timeout | undefined;
  private worker: Worker | undefined;
  private purgeWorker: Worker | undefined;

  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(ENV) env: Env,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(TenancyService) private readonly tenancy: TenancyService,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
    @Inject(MODERATION_PROVIDER) private readonly moderation: ModerationProvider,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
  ) {
    this.connection = bullConnection(env.REDIS_URL);
  }

  onModuleInit(): void {
    this.events.subscribe({
      id: 'media.account-deleted',
      moduleId: 'media',
      event: 'identity.account_deleted',
      handle: async (payload, _event, client) => {
        const userId = (payload as { userId?: string }).userId;
        if (!userId) return;
        await this.markOwnerDeleted(userId, client as PoolClient);
      },
    });
    this.events.subscribe({
      id: 'media.admin-reveal',
      moduleId: 'media',
      event: 'admin.media_reveal_requested',
      handle: async (payload, _event, client) => {
        const body = payload as { assetId?: string; adminUserId?: string; justification?: string };
        if (!body.assetId || !body.adminUserId || !body.justification) return;
        try {
          await this.revealIdDocument(body.adminUserId, body.assetId, body.justification, client as PoolClient);
        } catch (error) {
          if (error instanceof ApiException && error.getStatus() < 500) return;
          throw error;
        }
      },
    });
  }

  async onApplicationBootstrap(): Promise<void> {
    this.queue = new Queue(PROCESS_QUEUE, { connection: this.connection });
    this.purgeQueue = new Queue(PURGE_QUEUE, { connection: this.connection });
    this.queue.on('error', (error: Error) => {
      this.logger.error(error.message);
    });
    this.purgeQueue.on('error', (error: Error) => {
      this.logger.error(error.message);
    });
    await keepScheduled(this.purgeQueue, 'media-purge-daily', { pattern: '45 3 * * *' }, { name: 'purge', data: {} });
    this.worker = new Worker(
      PROCESS_QUEUE,
      async (job) => {
        await this.processAsset(String((job.data as { assetId?: string }).assetId ?? ''));
      },
      { connection: this.connection },
    );
    this.purgeWorker = new Worker(
      PURGE_QUEUE,
      async () => {
        await this.purgeDue();
      },
      { connection: this.connection },
    );
    for (const worker of [this.worker, this.purgeWorker]) {
      worker.on('error', (error: Error) => {
        this.logger.error(error.message);
      });
      worker.on('failed', (job) => {
        this.logger.error(job?.id ?? 'media');
      });
    }
    this.requeueTimer = setInterval(() => {
      void this.requeueStuck().catch(() => this.logger.error('media requeue failed'));
    }, 5 * 60_000);
    this.requeueTimer.unref();
  }

  /** Uploads whose processing job was lost (Redis flushed, or out of attempts during an outage) are queued again. */
  async requeueStuck(now = new Date()): Promise<number> {
    if (!this.queue) return 0;
    const rows = await this.pool.query<{ id: string }>(
      `SELECT id FROM core_media.asset WHERE status IN ('processing', 'moderating')
         AND updated_at <= $1::timestamptz - interval '10 minutes' AND updated_at > $1::timestamptz - interval '24 hours'
       ORDER BY updated_at LIMIT 100`,
      [now],
    );
    for (const row of rows.rows) {
      const state = await this.queue.getJobState(row.id);
      if (state === 'failed' || state === 'completed') await this.queue.remove(row.id);
      // A job still waiting or running keeps its id, and this adds nothing.
      await this.enqueue(row.id);
    }
    return rows.rows.length;
  }

  async onApplicationShutdown(): Promise<void> {
    if (this.requeueTimer) clearInterval(this.requeueTimer);
    await this.worker?.close();
    await this.purgeWorker?.close();
    await this.queue?.close();
    await this.purgeQueue?.close();
  }

  async createIntent(
    user: AuthenticatedUser,
    tenantHeader: string | undefined,
    input: UploadInput,
  ): Promise<{ assetId: string; uploadUrl: string; uploadHeaders: Record<string, string>; expiresAt: string }> {
    const owner = await this.resolveOwner(user, tenantHeader);
    await this.limits.hit(`media:intent:user:${user.id}`, USER_INTENT_LIMIT, HOUR_MS, 'RATE_LIMITED');
    if (owner.ownerType === 'tenant') {
      await this.limits.hit(`media:intent:tenant:${owner.ownerId}`, TENANT_INTENT_LIMIT, HOUR_MS, 'RATE_LIMITED');
    }
    const issue = uploadIssue(input.contentType, input.byteSize);
    if (issue === 'UNSUPPORTED_MEDIA_TYPE') throw new ApiException(415, issue);
    if (issue === 'PAYLOAD_TOO_LARGE') throw new ApiException(413, issue);
    const contentType = normalizeContentType(input.contentType);
    if (!isPurpose(input.purpose)) throw new ApiException(400, 'VALIDATION_FAILED');
    let checksum: string | null = null;
    if (input.checksumSha256) {
      checksum = checksumHex(input.checksumSha256);
      if (!checksum) throw new ApiException(400, 'VALIDATION_FAILED');
    }
    const assetId = randomUUID();
    const prefix = storagePrefix(input.purpose);
    const key = objectKey(prefix, input.purpose, assetId, 'original');
    const expiresAt = new Date(Date.now() + INTENT_TTL_MS);
    const presigned = await this.storage.presignPut({
      key,
      contentType,
      byteSize: input.byteSize,
      expiresInSeconds: INTENT_TTL_MS / 1000,
    });
    const occurredAt = new Date().toISOString();
    await withTransaction(this.pool, async (client) => {
      await client.query(
        `INSERT INTO core_media.asset
          (id, owner_type, owner_id, purpose, status, content_type, byte_size, storage_key, storage_prefix, checksum_sha256)
         VALUES ($1, $2, $3, $4, 'pending', $5, $6, $7, $8, $9)`,
        [assetId, owner.ownerType, owner.ownerId, input.purpose, contentType, input.byteSize, key, prefix, checksum],
      );
      await client.query(`INSERT INTO core_media.upload_intent (id, asset_id, expires_at) VALUES ($1, $2, $3)`, [
        randomUUID(),
        assetId,
        expiresAt,
      ]);
      await this.events.publish(
        'media.asset_created',
        { assetId, ownerType: owner.ownerType, ownerId: owner.ownerId, purpose: input.purpose, occurredAt },
        client,
      );
    });
    return { assetId, uploadUrl: presigned.url, uploadHeaders: presigned.headers, expiresAt: expiresAt.toISOString() };
  }

  async complete(
    user: AuthenticatedUser,
    tenantHeader: string | undefined,
    assetId: string,
    etag: string,
  ): Promise<{ assetId: string; status: 'processing' }> {
    this.assertUuid(assetId);
    const asset = await this.requireAsset(assetId, 'UPLOAD_NOT_FOUND');
    await this.assertUploadAccess(user, tenantHeader, asset);
    if (asset.status !== 'pending') throw new ApiException(409, 'CONFLICT');
    if (!asset.expires_at || asset.expires_at.getTime() <= Date.now()) throw new ApiException(409, 'UPLOAD_EXPIRED');
    const head = await this.storage.headObject(asset.storage_key);
    if (!head) throw new ApiException(400, 'UPLOAD_VALIDATION_FAILED');
    const contentType = head.contentType ? normalizeContentType(head.contentType) : '';
    if (contentType !== asset.content_type) throw new ApiException(400, 'UPLOAD_VALIDATION_FAILED');
    if (head.byteSize !== asset.byte_size || asset.byte_size > MAX_BYTES) throw new ApiException(400, 'UPLOAD_VALIDATION_FAILED');
    if (asset.checksum_sha256) {
      const object = await this.storage.getObject(asset.storage_key);
      const actual = createHash('sha256').update(object.body).digest('hex');
      if (actual !== asset.checksum_sha256) throw new ApiException(400, 'UPLOAD_VALIDATION_FAILED');
    }
    if (head.etag && !etagMatches(etag, head.etag)) throw new ApiException(400, 'UPLOAD_VALIDATION_FAILED');
    const updated = await withTransaction(this.pool, async (client) => {
      const result = await client.query(
        `UPDATE core_media.asset SET status = 'processing', updated_at = now() WHERE id = $1 AND status = 'pending'`,
        [assetId],
      );
      if ((result.rowCount ?? 0) === 0) return false;
      await client.query(`UPDATE core_media.upload_intent SET presign_etag = $2 WHERE asset_id = $1`, [assetId, etag]);
      return true;
    });
    if (!updated) throw new ApiException(409, 'CONFLICT');
    await this.enqueue(assetId);
    return { assetId, status: 'processing' };
  }

  async getAsset(
    user: AuthenticatedUser,
    tenantHeader: string | undefined,
    assetId: string,
  ): Promise<Record<string, unknown>> {
    this.assertUuid(assetId);
    const asset = await this.requireAsset(assetId, 'NOT_FOUND');
    await this.assertReadAccess(user, tenantHeader, asset);
    const variants =
      asset.purpose === 'id_document'
        ? []
        : (
            await this.pool.query<{ variant: string }>(
              `SELECT variant::text AS variant FROM core_media.asset_variant WHERE asset_id = $1 ORDER BY variant`,
              [assetId],
            )
          ).rows.map((row) => row.variant);
    return {
      assetId: asset.id,
      status: asset.status,
      purpose: asset.purpose,
      contentType: asset.content_type,
      byteSize: asset.byte_size,
      width: asset.width,
      height: asset.height,
      variants,
    };
  }

  async readUrl(
    user: AuthenticatedUser,
    tenantHeader: string | undefined,
    assetId: string,
    variant: VariantName,
  ): Promise<{ url: string; expiresAt: string }> {
    await this.limits.hit(`media:read:${user.id}`, READ_LIMIT, HOUR_MS, 'RATE_LIMITED');
    return this.signRead(user, tenantHeader, assetId, variant);
  }

  async batchReadUrl(
    user: AuthenticatedUser,
    tenantHeader: string | undefined,
    items: ReadItem[],
  ): Promise<{ items: { assetId: string; url: string; expiresAt: string }[] }> {
    await this.limits.hit(`media:read:${user.id}`, READ_LIMIT, HOUR_MS, 'RATE_LIMITED');
    const signed = [];
    for (const item of items) {
      const read = await this.signRead(user, tenantHeader, item.assetId, item.variant);
      signed.push({ assetId: item.assetId, ...read });
    }
    return { items: signed };
  }

  async revealIdDocument(
    actorId: string,
    assetId: string,
    justification: string,
    client?: Pool | PoolClient,
  ): Promise<{ url: string; expiresAt: string }> {
    this.assertUuid(assetId);
    const reason = justification.trim();
    if (!reason) throw new ApiException(400, 'VALIDATION_FAILED');
    const asset = await this.requireAsset(assetId, 'NOT_FOUND');
    if (asset.purpose !== 'id_document') throw new ApiException(403, 'FORBIDDEN');
    if (asset.status === 'pending' || asset.status === 'deleted') throw new ApiException(409, 'ASSET_NOT_USABLE');
    await this.audit.append({
      actorType: 'user',
      actorId,
      action: 'media.id_document_accessed',
      targetType: 'asset',
      targetId: asset.id,
      metadata: { justification: reason },
      client,
    });
    const url = await this.storage.presignGet({ key: asset.storage_key, expiresInSeconds: READ_TTL_SECONDS });
    return { url, expiresAt: new Date(Date.now() + READ_TTL_SECONDS * 1000).toISOString() };
  }

  async processAsset(assetId: string): Promise<void> {
    if (!UUID_RE.test(assetId)) return;
    const asset = await this.findAsset(assetId);
    if (!asset) return;
    if (asset.status === 'usable' || asset.status === 'rejected' || asset.status === 'deleted') return;
    if (asset.status === 'pending') throw new Error('asset is still pending');
    const object = await this.storage.getObject(asset.storage_key);
    const encoded = await encodeVariants({
      bytes: object.body,
      contentType: asset.content_type,
      purpose: asset.purpose,
      prefix: asset.storage_prefix,
      assetId: asset.id,
      storageKey: asset.storage_key,
    });
    const original = encoded.find((variant) => variant.variant === 'original');
    for (const variant of encoded) {
      if (variant.body) await this.storage.putObject({ key: variant.key, body: variant.body, contentType: variant.contentType });
    }
    await withTransaction(this.pool, async (client) => {
      for (const variant of encoded) {
        await client.query(
          `INSERT INTO core_media.asset_variant (id, asset_id, variant, storage_key, width, height, byte_size)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (asset_id, variant) DO UPDATE
             SET storage_key = EXCLUDED.storage_key, width = EXCLUDED.width, height = EXCLUDED.height, byte_size = EXCLUDED.byte_size`,
          [randomUUID(), asset.id, variant.variant, variant.key, variant.width, variant.height, variant.byteSize],
        );
      }
      await client.query(
        `UPDATE core_media.asset
         SET status = 'moderating', width = $2, height = $3, updated_at = now()
         WHERE id = $1 AND status IN ('processing', 'moderating', 'review')`,
        [asset.id, original?.width ?? null, original?.height ?? null],
      );
    });
    const targetName = asset.purpose === 'id_document' ? 'original' : 'medium';
    const target = encoded.find((variant) => variant.variant === targetName);
    if (!target) throw new Error('moderation target missing');
    const url = await this.storage.presignGet({ key: target.key, expiresInSeconds: READ_TTL_SECONDS });
    const decision = await this.moderation.checkImage({ url });
    const occurredAt = new Date().toISOString();
    if (decision.verdict === 'pass') {
      await withTransaction(this.pool, async (client) => {
        const result = await client.query(
          `UPDATE core_media.asset
           SET status = 'usable', moderation_result = $2::jsonb, purge_at = NULL, updated_at = now()
           WHERE id = $1 AND status IN ('processing', 'moderating', 'review')`,
          [asset.id, JSON.stringify({ verdict: decision.verdict, labels: decision.labels })],
        );
        if ((result.rowCount ?? 0) === 0) return;
        await this.events.publish('media.asset_ready', { assetId: asset.id, purpose: asset.purpose, occurredAt }, client);
      });
      return;
    }
    if (decision.verdict === 'block') {
      const purgeAt = purgeAtFor('rejected', new Date());
      await withTransaction(this.pool, async (client) => {
        const result = await client.query(
          `UPDATE core_media.asset
           SET status = 'rejected', moderation_result = $2::jsonb, purge_at = $3, updated_at = now()
           WHERE id = $1 AND status IN ('processing', 'moderating', 'review')`,
          [asset.id, JSON.stringify({ verdict: decision.verdict, labels: decision.labels }), purgeAt],
        );
        if ((result.rowCount ?? 0) === 0) return;
        await this.events.publish('media.asset_rejected', { assetId: asset.id, purpose: asset.purpose, occurredAt }, client);
      });
      return;
    }
    await this.pool.query(
      `UPDATE core_media.asset
       SET status = 'review', moderation_result = $2::jsonb, updated_at = now()
       WHERE id = $1 AND status IN ('processing', 'moderating', 'review')`,
      [asset.id, JSON.stringify({ verdict: decision.verdict, labels: decision.labels })],
    );
  }

  async purgeDue(now = new Date()): Promise<number> {
    const rows = await this.pool.query<{ id: string; storage_key: string }>(
      `SELECT id, storage_key FROM core_media.asset
       WHERE purge_at IS NOT NULL AND purge_at <= $1 AND status IN ('rejected', 'deleted')`,
      [now],
    );
    for (const row of rows.rows) {
      const variants = await this.pool.query<{ storage_key: string }>(
        `SELECT storage_key FROM core_media.asset_variant WHERE asset_id = $1`,
        [row.id],
      );
      const keys = new Set<string>([row.storage_key, ...variants.rows.map((variant) => variant.storage_key)]);
      for (const key of keys) await this.storage.deleteObject(key);
      await this.pool.query(`DELETE FROM core_media.asset_variant WHERE asset_id = $1`, [row.id]);
      await this.pool.query(
        `UPDATE core_media.asset SET status = 'deleted', purge_at = NULL, updated_at = now() WHERE id = $1`,
        [row.id],
      );
    }
    return rows.rows.length;
  }

  async markOwnerDeleted(userId: string, client: PoolClient): Promise<void> {
    const purgeAt = purgeAtFor('deleted', new Date());
    const rows = await client.query<{ id: string; owner_type: string; owner_id: string }>(
      `UPDATE core_media.asset
       SET status = 'deleted', purge_at = $2, updated_at = now()
       WHERE owner_type = 'user' AND owner_id = $1 AND status <> 'deleted'
       RETURNING id, owner_type::text AS owner_type, owner_id`,
      [userId, purgeAt],
    );
    const occurredAt = new Date().toISOString();
    for (const row of rows.rows) {
      await this.events.publish(
        'media.asset_deleted',
        {
          assetId: row.id,
          ownerType: row.owner_type,
          ownerId: row.owner_id,
          purgeAt: purgeAt.toISOString(),
          occurredAt,
        },
        client,
      );
    }
  }

  private async signRead(
    user: AuthenticatedUser,
    tenantHeader: string | undefined,
    assetId: string,
    variant: VariantName,
  ): Promise<{ url: string; expiresAt: string }> {
    this.assertUuid(assetId);
    const asset = await this.requireAsset(assetId, 'NOT_FOUND');
    await this.assertReadAccess(user, tenantHeader, asset);
    if (asset.purpose === 'id_document') throw new ApiException(403, 'FORBIDDEN');
    if (asset.status === 'rejected') throw new ApiException(409, 'ASSET_REJECTED');
    if (asset.status !== 'usable') throw new ApiException(409, 'ASSET_NOT_USABLE');
    const row = await this.pool.query<{ storage_key: string }>(
      `SELECT storage_key FROM core_media.asset_variant WHERE asset_id = $1 AND variant = $2`,
      [assetId, variant],
    );
    const key = row.rows[0]?.storage_key;
    if (!key) throw new ApiException(409, 'ASSET_NOT_USABLE');
    const url = await this.storage.presignGet({ key, expiresInSeconds: READ_TTL_SECONDS });
    return { url, expiresAt: new Date(Date.now() + READ_TTL_SECONDS * 1000).toISOString() };
  }

  private async resolveOwner(
    user: AuthenticatedUser,
    tenantHeader: string | undefined,
  ): Promise<{ ownerType: 'user' | 'tenant'; ownerId: string }> {
    const header = headerValue(tenantHeader);
    if (!header) return { ownerType: 'user', ownerId: user.id };
    if (!UUID_RE.test(header)) throw new ApiException(400, 'INVALID_TENANT_HEADER');
    const membership = await this.tenancy.resolveMembership(user.id, header);
    if (!membership) throw new ApiException(403, 'NOT_TENANT_MEMBER');
    return { ownerType: 'tenant', ownerId: header };
  }

  private async assertReadAccess(user: AuthenticatedUser, tenantHeader: string | undefined, asset: AssetRow): Promise<void> {
    if (asset.owner_type === 'user') {
      if (asset.owner_id !== user.id) throw new ApiException(403, 'FORBIDDEN');
      return;
    }
    if (asset.owner_type !== 'tenant') throw new ApiException(403, 'FORBIDDEN');
    const header = headerValue(tenantHeader);
    if (!header || !UUID_RE.test(header) || header !== asset.owner_id) throw new ApiException(400, 'INVALID_TENANT_HEADER');
    const membership = await this.tenancy.resolveMembership(user.id, header);
    if (!membership) throw new ApiException(403, 'NOT_TENANT_MEMBER');
  }

  private async assertUploadAccess(user: AuthenticatedUser, tenantHeader: string | undefined, asset: AssetRow): Promise<void> {
    if (asset.owner_type === 'user') {
      if (asset.owner_id !== user.id) throw new ApiException(404, 'UPLOAD_NOT_FOUND');
      return;
    }
    await this.assertReadAccess(user, tenantHeader, asset);
  }

  private async requireAsset(assetId: string, missing: 'NOT_FOUND' | 'UPLOAD_NOT_FOUND'): Promise<AssetRow> {
    const asset = await this.findAsset(assetId);
    if (!asset) throw new ApiException(missing === 'NOT_FOUND' ? 404 : 404, missing);
    return asset;
  }

  private async findAsset(assetId: string): Promise<AssetRow | null> {
    const rows = await this.pool.query<{
      id: string;
      owner_type: string;
      owner_id: string;
      purpose: string;
      status: string;
      content_type: string;
      byte_size: number;
      storage_key: string;
      storage_prefix: string;
      checksum_sha256: string | null;
      width: number | null;
      height: number | null;
      expires_at: Date | null;
    }>(
      `SELECT a.id, a.owner_type, a.owner_id, a.purpose::text AS purpose, a.status::text AS status, a.content_type,
              a.byte_size, a.storage_key, a.storage_prefix, a.checksum_sha256, a.width, a.height, i.expires_at
       FROM core_media.asset a
       LEFT JOIN core_media.upload_intent i ON i.asset_id = a.id
       WHERE a.id = $1`,
      [assetId],
    );
    const row = rows.rows[0];
    if (!row || !isPurpose(row.purpose)) return null;
    const prefix = row.storage_prefix === 'restricted/' ? 'restricted/' : 'public/';
    return {
      id: row.id,
      owner_type: row.owner_type,
      owner_id: row.owner_id,
      purpose: row.purpose,
      status: row.status as AssetStatus,
      content_type: row.content_type,
      byte_size: Number(row.byte_size),
      storage_key: row.storage_key,
      storage_prefix: prefix,
      checksum_sha256: row.checksum_sha256,
      width: row.width,
      height: row.height,
      expires_at: row.expires_at,
    };
  }

  private assertUuid(value: string): void {
    if (!UUID_RE.test(value)) throw new ApiException(400, 'VALIDATION_FAILED');
  }

  private async enqueue(assetId: string): Promise<void> {
    if (!this.queue) throw new ApiException(500, 'INTERNAL_ERROR');
    await this.queue.add(
      'process',
      { assetId },
      { jobId: assetId, removeOnComplete: 1000, removeOnFail: 1000, attempts: 3, backoff: { type: 'exponential', delay: 200 } },
    );
  }
}

function headerValue(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  const trimmed = raw?.trim() ?? '';
  return trimmed.length > 0 ? trimmed : undefined;
}

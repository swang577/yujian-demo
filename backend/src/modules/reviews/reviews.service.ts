import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../core/config/tokens';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import type { AuthenticatedUser } from '../../core/kernel/auth/decorators';
import { withTransaction } from '../../core/kernel/db/tx';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ExtensionRegistry, type ReviewTarget } from '../../core/kernel/extension-points';
import { ApiException } from '../../core/kernel/http/api.exception';
import { READ_TTL_SECONDS } from '../../core/media/media.policy';
import type { ModerationProvider, ModerationVerdict } from '../../ports/moderation-provider';
import type { ObjectStorage } from '../../ports/object-storage';
import { MODERATION_PROVIDER, OBJECT_STORAGE } from '../../ports/tokens';
import type { CreateReviewInput, DecisionInput, PatchReviewInput, ReviewContext } from './reviews.dto';
import { reviewContextSchema } from './reviews.dto';
import { manifest } from './reviews.manifest';
import {
  REVIEW_DAILY_LIMIT,
  editWindowClosed,
  encodeReviewCursor,
  isModerator,
  matchesSimilar,
  parseListQuery,
  profileSimilarity,
  shanghaiDayEnd,
  shanghaiDayStart,
  type ListQuery,
  type SimilarityProfile,
} from './reviews.policy';
import { coachReviewTarget, venueReviewTarget } from './reviews.targets';

interface ReviewRow {
  id: string;
  author_account_id: string;
  target_type: string;
  target_id: string;
  rating: number;
  title: string | null;
  body: string;
  context: unknown;
  verified: boolean;
  verification: unknown;
  status: string;
  moderation: unknown;
  published_at: Date | null;
  created_at: Date;
  updated_at: Date;
  helpful_count: number;
}

interface AssetRow {
  id: string;
  owner_type: string;
  owner_id: string;
  purpose: string;
  status: string;
  storage_key: string;
}

const REVIEW_COLUMNS = `review.id, review.author_account_id, review.target_type, review.target_id, review.rating,
  review.title, review.body, review.context, review.verified, review.verification, review.status, review.moderation,
  review.published_at, review.created_at, review.updated_at`;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class ReviewsService implements OnModuleInit {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(MODERATION_PROVIDER) private readonly moderation: ModerationProvider,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  onModuleInit(): void {
    this.extensions.registerReviewTarget(coachReviewTarget(this.pool));
    this.extensions.registerReviewTarget(venueReviewTarget(this.pool));
    this.extensions.registerDataExport({
      moduleId: manifest.id,
      exportForUser: (userId) => this.exportForUser(userId),
    });
  }

  async list(
    targetType: string,
    targetId: string,
    raw: { similarToMe?: string; sort?: string; cursor?: string; limit?: string },
    user?: AuthenticatedUser,
  ): Promise<Record<string, unknown>> {
    const query = parseListQuery(raw);
    const target = await this.resolveTarget(targetType, targetId);
    if (query.similarToMe && !user) return { items: [], nextCursor: null };
    const profiles = query.similarToMe && user ? await this.similarityProfiles(user.id) : [];
    if (query.similarToMe && profiles.length === 0) return { items: [], nextCursor: null };
    const rows = await this.publishedPage(target, query);
    const visible = query.similarToMe ? rows.filter((row) => this.rowMatches(row, profiles)) : rows;
    const page = query.similarToMe ? this.sliceSimilar(visible, query) : visible;
    const assets = await this.assetsFor(page.map((row) => row.id));
    const last = page.at(-1);
    const nextCursor =
      page.length === query.limit && last?.published_at
        ? encodeReviewCursor(query.sort, Number(last.helpful_count), new Date(last.published_at).toISOString(), last.id)
        : null;
    return {
      items: page.map((row) => presentReview(row, assets.get(row.id) ?? [], 'public')),
      nextCursor,
    };
  }

  async summary(targetType: string, targetId: string): Promise<Record<string, unknown>> {
    const target = await this.resolveTarget(targetType, targetId);
    const rows = await this.pool.query<{ rating: number; n: number }>(
      `SELECT rating, count(*)::int AS n
       FROM mod_reviews.review
       WHERE target_type = $1 AND target_id = $2 AND status = 'published'
       GROUP BY rating`,
      [target.type, target.id],
    );
    const distribution: Record<'1' | '2' | '3' | '4' | '5', number> = { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0 };
    let count = 0;
    let total = 0;
    for (const row of rows.rows) {
      const stars = String(row.rating) as '1' | '2' | '3' | '4' | '5';
      if (!(stars in distribution)) continue;
      distribution[stars] = row.n;
      count += row.n;
      total += Number(row.rating) * row.n;
    }
    return {
      averageRating: count === 0 ? null : Math.round((total / count) * 10) / 10,
      count,
      distribution,
    };
  }

  async create(user: AuthenticatedUser, input: CreateReviewInput): Promise<Record<string, unknown>> {
    await this.requirePhoneVerified(user.id);
    await this.assertCanAuthor(user.id, input.context.memberId);
    const target = await this.resolveTarget(input.targetType, input.targetId);
    await this.assertContextSport(target, input.context);
    const assetIds = input.assetIds ?? [];
    if (new Set(assetIds).size !== assetIds.length) throw new ApiException(400, 'VALIDATION_FAILED');
    if (await this.alreadyReviewed(user.id, target)) throw new ApiException(409, 'REVIEW_ALREADY_EXISTS');
    await this.assertDailyLimit(user.id);
    const proof = await this.verifyPurchase(user.id, target, input.orderId, input.bookingId);
    const judged = await this.judge(user.id, input.title ?? null, input.body, assetIds);
    const id = randomUUID();
    const occurredAt = new Date().toISOString();
    const publishedAt = judged.status === 'published' ? occurredAt : null;
    await withTransaction(this.pool, async (client) => {
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`reviews.create.${user.id}.${target.type}.${target.id}`]);
      if (await this.reviewsToday(client, user.id) >= REVIEW_DAILY_LIMIT) throw new ApiException(429, 'RATE_LIMITED');
      if (await this.alreadyReviewed(user.id, target, client)) throw new ApiException(409, 'REVIEW_ALREADY_EXISTS');
      await client.query(
        `INSERT INTO mod_reviews.review
          (id, author_account_id, target_type, target_id, rating, title, body, context, verified, verification, status, moderation, published_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10::jsonb, $11, $12::jsonb, $13)`,
        [
          id,
          user.id,
          target.type,
          target.id,
          input.rating,
          input.title ?? null,
          input.body,
          JSON.stringify(input.context),
          proof.verified,
          proof.verification ? JSON.stringify(proof.verification) : null,
          judged.status,
          JSON.stringify(judged.moderation),
          publishedAt,
        ],
      );
      await this.insertMedia(client, id, assetIds);
      if (judged.status === 'published') {
        await this.events.publish(
          'reviews.review_published',
          {
            reviewId: id,
            authorAccountId: user.id,
            targetType: target.type,
            targetId: target.id,
            rating: input.rating,
            occurredAt,
          },
          client,
        );
      }
    });
    if (judged.status === 'rejected') throw new ApiException(422, 'MODERATION_REJECTED');
    return this.presentOwned(id);
  }

  async update(user: AuthenticatedUser, reviewId: string, input: PatchReviewInput): Promise<Record<string, unknown>> {
    if (!hasPatch(input)) throw new ApiException(400, 'VALIDATION_FAILED');
    await this.requirePhoneVerified(user.id);
    const current = await this.requireReview(reviewId);
    this.assertEditable(current, user.id);
    const assetIds = input.assetIds ?? (await this.assetIds(current.id));
    if (new Set(assetIds).size !== assetIds.length) throw new ApiException(400, 'VALIDATION_FAILED');
    const context = input.context ?? requireContext(current.context);
    if (input.context?.memberId) await this.assertCanAuthor(user.id, input.context.memberId);
    const target = await this.resolveTarget(current.target_type, current.target_id);
    await this.assertContextSport(target, context);
    const title = input.title === undefined ? current.title : input.title;
    const body = input.body ?? current.body;
    const rating = input.rating ?? Number(current.rating);
    const judged = await this.judge(user.id, title, body, assetIds);
    const occurredAt = new Date().toISOString();
    await withTransaction(this.pool, async (client) => {
      const locked = await this.lockReview(client, current.id);
      if (!locked) throw new ApiException(404, 'NOT_FOUND');
      this.assertEditable(locked, user.id);
      const previousAssets = await this.assetIds(locked.id, client);
      await client.query(
        `INSERT INTO mod_reviews.review_edit_history (id, review_id, snapshot, edited_by_account_id)
         VALUES ($1, $2, $3::jsonb, $4)`,
        [randomUUID(), locked.id, JSON.stringify(snapshotOf(locked, previousAssets)), user.id],
      );
      const publishedAt = judged.status === 'published' ? (locked.published_at?.toISOString() ?? occurredAt) : locked.published_at?.toISOString() ?? null;
      await client.query(
        `UPDATE mod_reviews.review
         SET rating = $2, title = $3, body = $4, context = $5::jsonb, status = $6, moderation = $7::jsonb,
             published_at = $8, updated_at = now()
         WHERE id = $1`,
        [locked.id, rating, title, body, JSON.stringify(context), judged.status, JSON.stringify(judged.moderation), publishedAt],
      );
      if (input.assetIds) {
        await client.query(`DELETE FROM mod_reviews.review_media WHERE review_id = $1`, [locked.id]);
        await this.insertMedia(client, locked.id, input.assetIds);
      }
      if (locked.status === 'published' && judged.status !== 'published') {
        await this.events.publish('reviews.review_removed', { reviewId: locked.id, actorId: user.id, occurredAt }, client);
      }
      if (judged.status === 'published' && locked.status !== 'published') {
        await this.events.publish(
          'reviews.review_published',
          {
            reviewId: locked.id,
            authorAccountId: locked.author_account_id,
            targetType: locked.target_type,
            targetId: locked.target_id,
            rating,
            occurredAt,
          },
          client,
        );
      }
    });
    if (judged.status === 'rejected') throw new ApiException(422, 'MODERATION_REJECTED');
    return this.presentOwned(reviewId);
  }

  async remove(user: AuthenticatedUser, reviewId: string): Promise<void> {
    const review = await this.requireReview(reviewId);
    const moderator = isModerator(user);
    if (!moderator && review.author_account_id !== user.id) throw new ApiException(403, 'FORBIDDEN');
    if (!moderator && review.status !== 'pending_review' && review.status !== 'rejected') throw new ApiException(403, 'FORBIDDEN');
    if (review.status === 'removed') throw new ApiException(404, 'NOT_FOUND');
    const occurredAt = new Date().toISOString();
    await withTransaction(this.pool, async (client) => {
      const updated = await client.query(
        `UPDATE mod_reviews.review SET status = 'removed', updated_at = now() WHERE id = $1 AND status = $2`,
        [review.id, review.status],
      );
      if ((updated.rowCount ?? 0) === 0) throw new ApiException(409, 'CONFLICT');
      const wasPublic = review.status === 'published' || review.published_at !== null;
      if (wasPublic) {
        await this.events.publish('reviews.review_removed', { reviewId: review.id, actorId: user.id, occurredAt }, client);
      }
      if (moderator) {
        await this.audit.append({
          actorType: 'admin',
          actorId: user.id,
          action: 'reviews.review_removed',
          targetType: 'review',
          targetId: review.id,
          client,
        });
      }
    });
  }

  async moderationQueue(): Promise<Record<string, unknown>> {
    const rows = await this.pool.query<ReviewRow>(
      `SELECT ${REVIEW_COLUMNS}, 0 AS helpful_count
       FROM mod_reviews.review review
       WHERE review.status = 'pending_review'
       ORDER BY review.created_at ASC, review.id ASC
       LIMIT 100`,
    );
    const assets = await this.assetsFor(rows.rows.map((row) => row.id));
    return {
      reviews: rows.rows.map((row) => presentReview(row, assets.get(row.id) ?? [], 'owner')),
    };
  }

  async decide(user: AuthenticatedUser, reviewId: string, input: DecisionInput): Promise<Record<string, unknown>> {
    if (!isModerator(user)) throw new ApiException(403, 'FORBIDDEN');
    const review = await this.requireReview(reviewId);
    const occurredAt = new Date().toISOString();
    await withTransaction(this.pool, async (client) => {
      await this.applyDecision(client, review, input.decision, user.id, occurredAt);
      await this.audit.append({
        actorType: 'admin',
        actorId: user.id,
        action: 'reviews.moderation_decision',
        targetType: 'review',
        targetId: review.id,
        metadata: { decision: input.decision, from: review.status },
        client,
      });
    });
    return this.presentOwned(reviewId);
  }

  private async applyDecision(
    client: PoolClient,
    review: ReviewRow,
    decision: DecisionInput['decision'],
    actorId: string,
    occurredAt: string,
  ): Promise<void> {
    if (review.status === 'removed') throw new ApiException(409, 'CONFLICT');
    if (decision === 'approve') {
      if (review.status === 'published') return;
      if (review.status !== 'pending_review') throw new ApiException(409, 'CONFLICT');
      const publishedAt = review.published_at?.toISOString() ?? occurredAt;
      await client.query(
        `UPDATE mod_reviews.review
         SET status = 'published', published_at = $2, updated_at = now()
         WHERE id = $1 AND status = 'pending_review'`,
        [review.id, publishedAt],
      );
      await this.events.publish(
        'reviews.review_published',
        {
          reviewId: review.id,
          authorAccountId: review.author_account_id,
          targetType: review.target_type,
          targetId: review.target_id,
          rating: Number(review.rating),
          occurredAt,
        },
        client,
      );
      return;
    }
    if (decision === 'reject') {
      if (review.status === 'rejected') return;
      if (review.status !== 'pending_review' && review.status !== 'published') throw new ApiException(409, 'CONFLICT');
      await client.query(`UPDATE mod_reviews.review SET status = 'rejected', updated_at = now() WHERE id = $1`, [review.id]);
      if (review.status === 'published') {
        await this.events.publish('reviews.review_removed', { reviewId: review.id, actorId, occurredAt }, client);
      }
      return;
    }
    await client.query(`UPDATE mod_reviews.review SET status = 'removed', updated_at = now() WHERE id = $1`, [review.id]);
    if (review.status === 'published' || review.published_at) {
      await this.events.publish('reviews.review_removed', { reviewId: review.id, actorId, occurredAt }, client);
    }
  }

  private async resolveTarget(targetType: string, targetId: string): Promise<ReviewTarget> {
    const type = targetType.trim();
    const id = targetId.trim();
    if (!type || type.length > 64 || !id || id.length > 200) throw new ApiException(400, 'VALIDATION_FAILED');
    const provider = this.extensions.reviewTarget(type);
    if (!provider) throw new ApiException(422, 'REVIEW_TARGET_UNKNOWN');
    const target = await provider.resolve(id);
    if (!target || target.type !== type) throw new ApiException(422, 'REVIEW_TARGET_UNKNOWN');
    return target;
  }

  private async assertContextSport(target: ReviewTarget, context: ReviewContext): Promise<void> {
    if (target.sportId && context.sportId !== target.sportId) throw new ApiException(400, 'VALIDATION_FAILED');
    if (target.sportId) return;
    const rows = await this.pool.query(`SELECT 1 FROM core_sports.sports WHERE id = $1`, [context.sportId]);
    if ((rows.rowCount ?? 0) === 0) throw new ApiException(404, 'SPORT_NOT_FOUND');
  }

  private async verifyPurchase(
    userId: string,
    target: ReviewTarget,
    orderId: string | undefined,
    bookingId: string | undefined,
  ): Promise<{ verified: boolean; verification: Record<string, string> | null }> {
    if (!orderId && !bookingId) return { verified: false, verification: null };
    const provider = this.extensions.reviewTarget(target.type);
    if (!provider) throw new ApiException(422, 'REVIEW_TARGET_UNKNOWN');
    if (orderId) {
      if (!provider.canVerifyPurchase) throw new ApiException(422, 'REVIEW_VERIFICATION_FAILED');
      if (!(await provider.canVerifyPurchase(userId, target.id, orderId))) throw new ApiException(422, 'REVIEW_VERIFICATION_FAILED');
    }
    if (bookingId) {
      if (!provider.canVerifyBooking) throw new ApiException(422, 'REVIEW_VERIFICATION_FAILED');
      if (!(await provider.canVerifyBooking(userId, target.id, bookingId))) throw new ApiException(422, 'REVIEW_VERIFICATION_FAILED');
    }
    return {
      verified: true,
      verification: {
        ...(orderId ? { orderId } : {}),
        ...(bookingId ? { bookingId } : {}),
      },
    };
  }

  private assertEditable(review: ReviewRow, userId: string): void {
    if (review.status === 'removed') throw new ApiException(404, 'NOT_FOUND');
    if (review.author_account_id !== userId) throw new ApiException(403, 'FORBIDDEN');
    if (review.status !== 'published' && review.status !== 'pending_review') throw new ApiException(403, 'FORBIDDEN');
    if (editWindowClosed(review.published_at, new Date())) throw new ApiException(409, 'REVIEW_EDIT_WINDOW_CLOSED');
  }

  private async judge(
    userId: string,
    title: string | null,
    body: string,
    assetIds: string[],
  ): Promise<{ status: 'published' | 'pending_review' | 'rejected'; moderation: Record<string, unknown> }> {
    const images = await this.moderateImages(userId, assetIds);
    const text = await this.moderation.checkText({ text: title ? `${title}\n${body}` : body });
    const verdicts = [text.verdict, ...images.map((image) => image.verdict)];
    return {
      status: outcomeStatus(verdicts),
      moderation: {
        text: { verdict: text.verdict, labels: text.labels },
        images: images.map((image) => ({ assetId: image.assetId, verdict: image.verdict, labels: image.labels })),
      },
    };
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

  private async publishedPage(target: ReviewTarget, query: ListQuery): Promise<ReviewRow[]> {
    const params: unknown[] = [target.type, target.id];
    const filters: string[] = [];
    if (query.cursor && !query.similarToMe) {
      if (query.sort === 'helpful') {
        const count = params.length + 1;
        const at = params.length + 2;
        const id = params.length + 3;
        filters.push(`(
          helpful_count < $${count}
          OR (helpful_count = $${count} AND published_at < $${at}::timestamptz)
          OR (helpful_count = $${count} AND published_at = $${at}::timestamptz AND id < $${id}::uuid)
        )`);
        params.push(query.cursor.helpfulCount, query.cursor.publishedAt, query.cursor.id);
      } else {
        const at = params.length + 1;
        const id = params.length + 2;
        filters.push(`(published_at < $${at}::timestamptz OR (published_at = $${at}::timestamptz AND id < $${id}::uuid))`);
        params.push(query.cursor.publishedAt, query.cursor.id);
      }
    }
    if (!query.similarToMe) params.push(query.limit);
    const order = query.sort === 'helpful' ? 'helpful_count DESC, published_at DESC, id DESC' : 'published_at DESC, id DESC';
    const where = filters.length > 0 ? `WHERE ${filters.join(' AND ')}` : '';
    const limit = query.similarToMe ? '' : `LIMIT $${params.length}`;
    const rows = await this.pool.query<ReviewRow>(
      `SELECT * FROM (
         SELECT ${REVIEW_COLUMNS},
                (SELECT count(*)::int FROM mod_reviews.review_helpful helpful WHERE helpful.review_id = review.id) AS helpful_count
         FROM mod_reviews.review review
         WHERE review.target_type = $1 AND review.target_id = $2 AND review.status = 'published'
       ) review
       ${where}
       ORDER BY ${order}
       ${limit}`,
      params,
    );
    return rows.rows;
  }

  private sliceSimilar(rows: ReviewRow[], query: ListQuery): ReviewRow[] {
    let start = 0;
    if (query.cursor) {
      const index = rows.findIndex(
        (row) => row.id === query.cursor?.id && row.published_at?.toISOString() === query.cursor.publishedAt,
      );
      if (index < 0) throw new ApiException(400, 'VALIDATION_FAILED');
      start = index + 1;
    }
    return rows.slice(start, start + query.limit);
  }

  private rowMatches(row: ReviewRow, profiles: readonly SimilarityProfile[]): boolean {
    const context = contextOf(row.context);
    if (!context) return false;
    return matchesSimilar(
      { sportId: context.sportId, levelLabel: context.levelLabel, weapon: context.weapon ?? null },
      profiles,
    );
  }

  private async similarityProfiles(userId: string): Promise<SimilarityProfile[]> {
    const rows = await this.pool.query<{ sport_id: string; fields: unknown; level_label: string | null }>(
      `SELECT sp.sport_id, sp.fields, sp.level_label
       FROM core_profiles.members member
       JOIN core_profiles.sport_profiles sp ON sp.member_id = member.id
       WHERE member.account_id = $1 AND member.status = 'active'
       ORDER BY CASE WHEN member.who = 'self' THEN 0 ELSE 1 END, sp.updated_at DESC`,
      [userId],
    );
    const profiles: SimilarityProfile[] = [];
    const seen = new Set<string>();
    for (const row of rows.rows) {
      if (seen.has(row.sport_id)) continue;
      seen.add(row.sport_id);
      profiles.push(profileSimilarity(row.sport_id, recordOf(row.fields), row.level_label));
    }
    return profiles;
  }

  private async presentOwned(reviewId: string): Promise<Record<string, unknown>> {
    const review = await this.requireReview(reviewId);
    const assets = await this.assetIds(review.id);
    return presentReview(review, assets, 'owner');
  }

  private async requireReview(reviewId: string): Promise<ReviewRow> {
    if (!UUID_RE.test(reviewId)) throw new ApiException(404, 'NOT_FOUND');
    const rows = await this.pool.query<ReviewRow>(
      `SELECT ${REVIEW_COLUMNS},
              (SELECT count(*)::int FROM mod_reviews.review_helpful helpful WHERE helpful.review_id = review.id) AS helpful_count
       FROM mod_reviews.review review WHERE review.id = $1`,
      [reviewId],
    );
    const review = rows.rows[0];
    if (!review) throw new ApiException(404, 'NOT_FOUND');
    return review;
  }

  private async lockReview(client: PoolClient, reviewId: string): Promise<ReviewRow | null> {
    const rows = await client.query<ReviewRow>(
      `SELECT ${REVIEW_COLUMNS}, 0 AS helpful_count
       FROM mod_reviews.review review WHERE review.id = $1 FOR UPDATE`,
      [reviewId],
    );
    return rows.rows[0] ?? null;
  }

  private async alreadyReviewed(userId: string, target: ReviewTarget, db: Pool | PoolClient = this.pool): Promise<boolean> {
    const rows = await db.query(
      `SELECT 1 FROM mod_reviews.review WHERE author_account_id = $1 AND target_type = $2 AND target_id = $3`,
      [userId, target.type, target.id],
    );
    return (rows.rowCount ?? 0) > 0;
  }

  private async assertDailyLimit(userId: string): Promise<void> {
    if (await this.reviewsToday(this.pool, userId) >= REVIEW_DAILY_LIMIT) throw new ApiException(429, 'RATE_LIMITED');
  }

  private async reviewsToday(db: Pool | PoolClient, userId: string): Promise<number> {
    const start = shanghaiDayStart(new Date());
    const rows = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM mod_reviews.review
       WHERE author_account_id = $1 AND created_at >= $2 AND created_at < $3`,
      [userId, start, shanghaiDayEnd(start)],
    );
    return rows.rows[0]?.n ?? 0;
  }

  private async requirePhoneVerified(userId: string): Promise<void> {
    const rows = await this.pool.query<{ real_name_status: string }>(
      `SELECT real_name_status::text AS real_name_status FROM core_identity.users WHERE id = $1`,
      [userId],
    );
    if (rows.rows[0]?.real_name_status !== 'phone_verified') throw new ApiException(403, 'REAL_NAME_REQUIRED');
  }

  private async assertCanAuthor(userId: string, memberId: string | undefined): Promise<void> {
    const own = await this.pool.query<{ who: string }>(
      `SELECT who::text AS who FROM core_profiles.members WHERE account_id = $1 AND status = 'active'`,
      [userId],
    );
    if (own.rows.some((row) => row.who === 'child')) throw new ApiException(403, 'FORBIDDEN');
    if (!memberId) return;
    const member = await this.pool.query<{ who: string; guardian_id: string }>(
      `SELECT member.who::text AS who, household.primary_guardian_account_id AS guardian_id
       FROM core_profiles.members member
       JOIN core_profiles.households household ON household.id = member.household_id
       WHERE member.id = $1 AND member.status = 'active'`,
      [memberId],
    );
    const row = member.rows[0];
    if (!row || row.who !== 'child' || row.guardian_id !== userId) throw new ApiException(403, 'FORBIDDEN');
  }

  private async assetIds(reviewId: string, db: Pool | PoolClient = this.pool): Promise<string[]> {
    const rows = await db.query<{ asset_id: string }>(
      `SELECT asset_id FROM mod_reviews.review_media WHERE review_id = $1 ORDER BY sort_order ASC, asset_id ASC`,
      [reviewId],
    );
    return rows.rows.map((row) => row.asset_id);
  }

  private async assetsFor(reviewIds: string[]): Promise<Map<string, string[]>> {
    const map = new Map<string, string[]>();
    if (reviewIds.length === 0) return map;
    const rows = await this.pool.query<{ review_id: string; asset_id: string }>(
      `SELECT review_id, asset_id FROM mod_reviews.review_media
       WHERE review_id = ANY($1::uuid[]) ORDER BY sort_order ASC, asset_id ASC`,
      [reviewIds],
    );
    for (const row of rows.rows) {
      const list = map.get(row.review_id) ?? [];
      list.push(row.asset_id);
      map.set(row.review_id, list);
    }
    return map;
  }

  private async insertMedia(client: PoolClient, reviewId: string, assetIds: string[]): Promise<void> {
    for (const [index, assetId] of assetIds.entries()) {
      await client.query(
        `INSERT INTO mod_reviews.review_media (review_id, asset_id, sort_order) VALUES ($1, $2, $3)`,
        [reviewId, assetId, index],
      );
    }
  }

  private async exportForUser(userId: string): Promise<Record<string, unknown>> {
    const rows = await this.pool.query<ReviewRow>(
      `SELECT ${REVIEW_COLUMNS}, 0 AS helpful_count
       FROM mod_reviews.review review
       WHERE review.author_account_id = $1
       ORDER BY review.created_at ASC, review.id ASC`,
      [userId],
    );
    return {
      reviews: rows.rows.map((row) => ({
        id: row.id,
        targetType: row.target_type,
        targetId: row.target_id,
        rating: Number(row.rating),
        title: row.title,
        body: row.body,
        context: contextOf(row.context) ?? recordOf(row.context),
        verified: row.verified,
        status: row.status,
        createdAt: row.created_at.toISOString(),
      })),
    };
  }
}

function hasPatch(input: PatchReviewInput): boolean {
  return input.rating !== undefined || input.title !== undefined || input.body !== undefined || input.context !== undefined || input.assetIds !== undefined;
}

function assertContext(value: unknown): ReviewContext {
  const parsed = reviewContextSchema.safeParse(value);
  if (!parsed.success) throw new ApiException(400, 'VALIDATION_FAILED');
  return parsed.data;
}

function requireContext(value: unknown): ReviewContext {
  return assertContext(contextOf(value) ?? value);
}

function contextOf(value: unknown): ReviewContext | null {
  const raw = typeof value === 'string' ? parseJson(value) : value;
  const parsed = reviewContextSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function verificationOf(value: unknown): Record<string, unknown> | null {
  const raw = typeof value === 'string' ? parseJson(value) : value;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return raw as Record<string, unknown>;
}

function recordOf(value: unknown): Record<string, unknown> {
  const raw = typeof value === 'string' ? parseJson(value) : value;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>;
  return {};
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function snapshotOf(review: ReviewRow, assetIds: string[]): Record<string, unknown> {
  return {
    rating: Number(review.rating),
    title: review.title,
    body: review.body,
    context: contextOf(review.context) ?? recordOf(review.context),
    assetIds,
    status: review.status,
    verified: review.verified,
  };
}

function presentReview(row: ReviewRow, assetIds: string[], scope: 'public' | 'owner'): Record<string, unknown> {
  const body: Record<string, unknown> = {
    id: row.id,
    authorAccountId: row.author_account_id,
    targetType: row.target_type,
    targetId: row.target_id,
    rating: Number(row.rating),
    title: row.title,
    body: row.body,
    context: contextOf(row.context) ?? recordOf(row.context),
    verified: row.verified,
    status: row.status,
    helpfulCount: Number(row.helpful_count ?? 0),
    assetIds,
    publishedAt: row.published_at ? new Date(row.published_at).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
  if (scope === 'owner') {
    body.verification = verificationOf(row.verification);
    body.moderation = recordOf(row.moderation);
  }
  return body;
}

function outcomeStatus(verdicts: ModerationVerdict[]): 'published' | 'pending_review' | 'rejected' {
  if (verdicts.includes('block')) return 'rejected';
  if (verdicts.includes('review')) return 'pending_review';
  return 'published';
}

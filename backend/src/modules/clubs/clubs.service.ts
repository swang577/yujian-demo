import { randomUUID } from 'node:crypto';
import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../core/config/tokens';
import { AuditLogService } from '../../core/kernel/audit/audit-log.service';
import { EventBus } from '../../core/kernel/events/event-bus';
import { withTransaction } from '../../core/kernel/db/tx';
import { ApiException } from '../../core/kernel/http/api.exception';
import { RateLimiter } from '../../core/kernel/http/rate-limiter';
import { currentIp } from '../../core/kernel/http/request-context';
import { READ_TTL_SECONDS } from '../../core/media/media.policy';
import type { TenantContext } from '../../core/tenancy/tenancy.types';
import type { ModerationProvider } from '../../ports/moderation-provider';
import type { ObjectStorage } from '../../ports/object-storage';
import { MODERATION_PROVIDER, OBJECT_STORAGE } from '../../ports/tokens';
import type { ListQuery, ModerationDecisionInput, ProfileInput, VenueInput } from './clubs.dto';
import {
  MERCHANT_WRITE_LIMIT,
  MERCHANT_WRITE_WINDOW_MS,
  PUBLIC_READ_LIMIT,
  PUBLIC_READ_WINDOW_MS,
  SUSPENDED_REASON,
  decodeClubCursor,
  encodeClubCursor,
  escapeLike,
  hiddenByPlatform,
  restoreTarget,
  type ClubSport,
  type HiddenBy,
} from './clubs.policy';
import { cityName, districtName, isRegion } from './clubs.regions';
import { withClubsTransaction, withPublicClubsTransaction } from './clubs.tx';
import {
  publicVenue,
  staffProfile,
  staffVenue,
  type ProfilePending,
  type ProfileRow,
  type PublicProfileRow,
  type PublicVenueRow,
  type VenuePending,
  type VenueRow,
} from './clubs.views';

const PROFILE_COLUMNS = `tenant_id, display_name, intro, sports, public_phone, cover_asset_id, accepts_player_ranked,
  status, hidden_reason, hidden_by, restore_to, pending_text, version, published_at, updated_at`;

const VENUE_COLUMNS = `id, tenant_id, location_id, name, address_line, city_code, district_code, latitude, longitude,
  sports, unit_count, note, status, hidden_reason, hidden_by, restore_to, pending_text, synced_at`;

// Only the columns granted to the anonymous role.
const PUBLIC_PROFILE_COLUMNS = `p.tenant_id, p.display_name, p.intro, p.sports, p.public_phone, p.cover_asset_id,
  p.accepts_player_ranked, p.published_at`;

const PUBLIC_VENUE_COLUMNS = `v.id, v.tenant_id, v.name, v.address_line, v.city_code, v.district_code, v.latitude, v.longitude,
  v.sports, v.unit_count, v.note`;

type VenueFilter = Pick<ListQuery, 'sport' | 'cityCode' | 'districtCode' | 'q'>;

interface LocationRow {
  id: string;
  name: string;
  address_line: string;
  city_code: string | null;
  district_code: string | null;
  latitude: number;
  longitude: number;
}

@Injectable()
export class ClubsService implements OnModuleInit {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(AuditLogService) private readonly audit: AuditLogService,
    @Inject(RateLimiter) private readonly limits: RateLimiter,
    @Inject(MODERATION_PROVIDER) private readonly moderation: ModerationProvider,
    @Inject(OBJECT_STORAGE) private readonly storage: ObjectStorage,
  ) {}

  onModuleInit(): void {
    this.events.subscribe({
      id: 'clubs.tenant-suspended',
      moduleId: 'clubs',
      event: 'tenant.suspended',
      handle: async (payload, _event, client) => {
        const { tenantId } = payload as { tenantId: string };
        await this.hideSuspendedTenant(client as PoolClient, tenantId);
      },
    });
  }

  // ---- Anonymous reads -------------------------------------------------------------------------

  async list(query: ListQuery) {
    await this.limitPublicRead();
    const cursor = query.cursor ? decodeClubCursor(query.cursor) : null;
    if (query.cursor && !cursor) throw new ApiException(400, 'VALIDATION_FAILED');

    const { clubs, venues, hasMore } = await withPublicClubsTransaction(this.pool, async (client) => {
      const params: unknown[] = [];
      const venueWhere = venueConditions(query, params);
      let after = '';
      if (cursor) {
        params.push(cursor.publishedAt, cursor.tenantId);
        after = `AND (p.published_at, p.tenant_id) < ($${params.length - 1}::timestamptz, $${params.length}::uuid)`;
      }
      params.push(query.limit + 1);
      const found = await client.query<PublicProfileRow>(
        `SELECT ${PUBLIC_PROFILE_COLUMNS} FROM mod_clubs.club_profile AS p
         WHERE p.status = 'published'
           AND EXISTS (SELECT 1 FROM mod_clubs.venue AS v WHERE v.tenant_id = p.tenant_id AND ${venueWhere})
           ${after}
         ORDER BY p.published_at DESC, p.tenant_id DESC
         LIMIT $${params.length}`,
        params,
      );
      const page = found.rows.slice(0, query.limit);
      return {
        clubs: page,
        venues: await this.publicVenuesOf(client, page.map((row) => row.tenant_id), query),
        hasMore: found.rows.length > query.limit,
      };
    });

    const covers = await this.coverUrls(clubs);
    const last = clubs.at(-1);
    return {
      items: clubs.map((club) => ({
        tenantId: club.tenant_id,
        displayName: club.display_name,
        sports: club.sports,
        coverUrl: covers.get(club.tenant_id) ?? null,
        venues: venues.filter((venue) => venue.tenant_id === club.tenant_id).map((venue) => publicVenue(venue, club.display_name)),
      })),
      nextCursor:
        hasMore && last?.published_at
          ? encodeClubCursor({ publishedAt: last.published_at.toISOString(), tenantId: last.tenant_id })
          : null,
    };
  }

  /** Counts are clubs, matching how the list groups results. */
  async filters(sport: ClubSport | undefined) {
    await this.limitPublicRead();
    const rows = await withPublicClubsTransaction(this.pool, async (client) => {
      const result = await client.query<{ city_code: string; district_code: string | null; n: number }>(
        `SELECT city_code, district_code, count(DISTINCT tenant_id)::int AS n
         FROM mod_clubs.venue
         WHERE status = 'published' AND ($1::text IS NULL OR sports @> ARRAY[$1::text])
         GROUP BY GROUPING SETS ((city_code), (city_code, district_code))
         ORDER BY city_code, district_code NULLS FIRST`,
        [sport ?? null],
      );
      return result.rows;
    });
    return {
      cities: rows
        .filter((row) => row.district_code === null)
        .map((city) => ({
          code: city.city_code,
          name: cityName(city.city_code),
          count: city.n,
          districts: rows.flatMap((row) =>
            row.city_code === city.city_code && row.district_code !== null
              ? [{ code: row.district_code, name: districtName(row.district_code), count: row.n }]
              : [],
          ),
        })),
    };
  }

  async getClub(tenantId: string) {
    await this.limitPublicRead();
    const found = await withPublicClubsTransaction(this.pool, async (client) => {
      const result = await client.query<PublicProfileRow>(
        `SELECT ${PUBLIC_PROFILE_COLUMNS} FROM mod_clubs.club_profile AS p WHERE p.tenant_id = $1 AND p.status = 'published'`,
        [tenantId],
      );
      const club = result.rows[0];
      if (!club) return null;
      return { club, venues: await this.publicVenuesOf(client, [tenantId], {}) };
    });
    if (!found) throw new ApiException(404, 'CLUB_NOT_FOUND');
    const { club, venues } = found;
    const covers = await this.coverUrls([club]);
    return {
      tenantId: club.tenant_id,
      displayName: club.display_name,
      intro: club.intro,
      sports: club.sports,
      publicPhone: club.public_phone,
      coverUrl: covers.get(club.tenant_id) ?? null,
      acceptsPlayerRanked: club.accepts_player_ranked,
      venues: venues.map((venue) => publicVenue(venue, club.display_name)),
    };
  }

  async getVenue(venueId: string) {
    await this.limitPublicRead();
    const row = await withPublicClubsTransaction(this.pool, async (client) => {
      const result = await client.query<PublicVenueRow & { club_name: string }>(
        `SELECT ${PUBLIC_VENUE_COLUMNS}, p.display_name AS club_name
         FROM mod_clubs.venue AS v JOIN mod_clubs.club_profile AS p ON p.tenant_id = v.tenant_id
         WHERE v.id = $1 AND v.status = 'published' AND p.status = 'published'`,
        [venueId],
      );
      return result.rows[0];
    });
    if (!row) throw new ApiException(404, 'VENUE_NOT_FOUND');
    return publicVenue(row, row.club_name);
  }

  // ---- Merchant --------------------------------------------------------------------------------

  async mine(actor: TenantContext) {
    return withClubsTransaction(this.pool, actor.tenantId, async (client) => {
      const profile = await this.profileOf(client, actor.tenantId);
      const venues = await client.query<VenueRow>(
        `SELECT ${VENUE_COLUMNS} FROM mod_clubs.venue WHERE tenant_id = $1 ORDER BY created_at, id`,
        [actor.tenantId],
      );
      const locations = await client.query<LocationRow>(
        `SELECT l.id, l.name, l.address_line, l.city_code, l.district_code, l.latitude, l.longitude
         FROM core_tenancy.location AS l
         WHERE l.tenant_id = $1 AND NOT EXISTS (SELECT 1 FROM mod_clubs.venue AS v WHERE v.location_id = l.id)
         ORDER BY l.created_at, l.id`,
        [actor.tenantId],
      );
      return {
        profile: profile ? staffProfile(profile) : null,
        venues: venues.rows.map((venue) => staffVenue(venue, profile?.display_name ?? '')),
        unpublishedLocations: locations.rows.map((location) => ({
          locationId: location.id,
          name: location.name,
          addressLine: location.address_line,
          cityCode: location.city_code,
          districtCode: location.district_code,
        })),
      };
    });
  }

  async saveProfile(actor: TenantContext, input: ProfileInput) {
    await this.merchantWrite(actor, true);
    if (input.coverAssetId) await this.assertCover(actor.tenantId, input.coverAssetId);
    const held = await this.moderate([input.displayName, input.intro]);

    return withClubsTransaction(this.pool, actor.tenantId, async (client) => {
      const current = await this.profileOf(client, actor.tenantId, true);
      if ((current?.version ?? 0) !== input.version) throw new ApiException(409, 'VERSION_CONFLICT');
      // Held text never replaces the approved copy. Text equal to the approved copy needs no second review.
      const unchanged = current?.display_name === input.displayName && current.intro === input.intro;
      const pending: ProfilePending | null =
        held && !unchanged ? { submissionId: randomUUID(), displayName: input.displayName, intro: input.intro } : null;
      const displayName = pending ? (current?.display_name ?? '') : input.displayName;
      const intro = pending ? (current?.intro ?? '') : input.intro;
      const values = [
        actor.tenantId,
        displayName,
        intro,
        [...new Set(input.sports)],
        input.publicPhone,
        input.coverAssetId,
        input.acceptsPlayerRanked,
        pending ? JSON.stringify(pending) : null,
      ];
      const saved = current
        ? await client.query<ProfileRow>(
            `UPDATE mod_clubs.club_profile
             SET display_name = $2, intro = $3, sports = $4, public_phone = $5, cover_asset_id = $6,
                 accepts_player_ranked = $7, pending_text = $8::jsonb, version = version + 1, updated_at = now()
             WHERE tenant_id = $1
             RETURNING ${PROFILE_COLUMNS}`,
            values,
          )
        : await client.query<ProfileRow>(
            `INSERT INTO mod_clubs.club_profile
               (tenant_id, display_name, intro, sports, public_phone, cover_asset_id, accepts_player_ranked, pending_text)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
             ON CONFLICT (tenant_id) DO NOTHING
             RETURNING ${PROFILE_COLUMNS}`,
            values,
          );
      const row = saved.rows[0];
      // A concurrent first save won the insert.
      if (!row) throw new ApiException(409, 'VERSION_CONFLICT');
      return staffProfile(row);
    });
  }

  async publish(actor: TenantContext) {
    await this.merchantWrite(actor, true);
    return withClubsTransaction(this.pool, actor.tenantId, async (client) => {
      const current = await this.profileOf(client, actor.tenantId, true);
      if (!current) throw new ApiException(422, 'CLUB_INCOMPLETE');
      if (hiddenByPlatform(current.hidden_by)) throw new ApiException(409, 'HIDDEN_BY_PLATFORM');
      const venues = await client.query(
        `SELECT 1 FROM mod_clubs.venue WHERE tenant_id = $1 AND status = 'published' AND name <> '' LIMIT 1`,
        [actor.tenantId],
      );
      if (!current.display_name || current.sports.length === 0 || venues.rows.length === 0) {
        throw new ApiException(422, 'CLUB_INCOMPLETE');
      }
      if (current.status === 'published') return staffProfile(current);
      const updated = await client.query<ProfileRow>(
        `UPDATE mod_clubs.club_profile
         SET status = 'published', hidden_by = NULL, hidden_reason = NULL, restore_to = NULL,
             published_at = $2, updated_at = now()
         WHERE tenant_id = $1
         RETURNING ${PROFILE_COLUMNS}`,
        [actor.tenantId, new Date()],
      );
      await this.events.publish('clubs.profile_published', { tenantId: actor.tenantId }, client);
      await this.record(client, 'user', actor.userId, 'clubs.profile_published', 'club_profile', actor.tenantId);
      return staffProfile(required(updated.rows[0]));
    });
  }

  async unpublish(actor: TenantContext) {
    await this.merchantWrite(actor, false);
    return withClubsTransaction(this.pool, actor.tenantId, async (client) => {
      const current = await this.profileOf(client, actor.tenantId, true);
      if (!current) throw new ApiException(404, 'CLUB_NOT_FOUND');
      // Drafts have nothing to take down, and a platform hide must not be downgraded to a merchant one.
      if (current.status !== 'published') return staffProfile(current);
      const updated = await client.query<ProfileRow>(
        `UPDATE mod_clubs.club_profile
         SET status = 'hidden', hidden_by = 'merchant', hidden_reason = NULL, updated_at = now()
         WHERE tenant_id = $1
         RETURNING ${PROFILE_COLUMNS}`,
        [actor.tenantId],
      );
      await this.publishHidden(client, actor.tenantId, 'merchant');
      await this.record(client, 'user', actor.userId, 'clubs.profile_unpublished', 'club_profile', actor.tenantId);
      return staffProfile(required(updated.rows[0]));
    });
  }

  async publishVenue(actor: TenantContext, locationId: string, input: VenueInput) {
    await this.merchantWrite(actor, true);
    const location = await withClubsTransaction(this.pool, actor.tenantId, async (client) => {
      const result = await client.query<LocationRow>(
        `SELECT id, name, address_line, city_code, district_code, latitude, longitude
         FROM core_tenancy.location WHERE id = $1 AND tenant_id = $2`,
        [locationId, actor.tenantId],
      );
      return result.rows[0];
    });
    if (!location) throw new ApiException(404, 'LOCATION_NOT_FOUND');
    const region = resolveRegion(location, input);
    const held = await this.moderate([location.name, location.address_line, input.note]);

    return withClubsTransaction(this.pool, actor.tenantId, async (client) => {
      const existing = await client.query<VenueRow>(`SELECT ${VENUE_COLUMNS} FROM mod_clubs.venue WHERE location_id = $1 FOR UPDATE`, [
        locationId,
      ]);
      const current = existing.rows[0];
      const unchanged =
        current?.name === location.name && current.address_line === location.address_line && current.note === input.note;
      const pending: VenuePending | null =
        held && !unchanged
          ? { submissionId: randomUUID(), name: location.name, addressLine: location.address_line, note: input.note }
          : null;
      const saved = await client.query<VenueRow>(
        `INSERT INTO mod_clubs.venue AS v
           (id, tenant_id, location_id, name, address_line, city_code, district_code, latitude, longitude,
            sports, unit_count, note, pending_text)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb)
         ON CONFLICT (location_id) DO UPDATE SET
           name = EXCLUDED.name, address_line = EXCLUDED.address_line, city_code = EXCLUDED.city_code,
           district_code = EXCLUDED.district_code, latitude = EXCLUDED.latitude, longitude = EXCLUDED.longitude,
           sports = EXCLUDED.sports, unit_count = EXCLUDED.unit_count, note = EXCLUDED.note,
           pending_text = EXCLUDED.pending_text, status = 'published', hidden_by = NULL, hidden_reason = NULL,
           restore_to = NULL, synced_at = now()
         WHERE v.hidden_by IS NULL OR v.hidden_by = 'merchant'
         RETURNING ${VENUE_COLUMNS}`,
        [
          current?.id ?? randomUUID(),
          actor.tenantId,
          locationId,
          pending ? (current?.name ?? '') : location.name,
          pending ? (current?.address_line ?? '') : location.address_line,
          region.cityCode,
          region.districtCode,
          location.latitude,
          location.longitude,
          [...new Set(input.sports)],
          input.unitCount,
          pending ? (current?.note ?? '') : input.note,
          pending ? JSON.stringify(pending) : null,
        ],
      );
      const row = saved.rows[0];
      if (!row) throw new ApiException(409, 'HIDDEN_BY_PLATFORM');
      await this.record(client, 'user', actor.userId, 'clubs.venue_published', 'venue', row.id);
      const profile = await this.profileOf(client, actor.tenantId);
      return staffVenue(row, profile?.display_name ?? '');
    });
  }

  async hideOwnVenue(actor: TenantContext, locationId: string) {
    await this.merchantWrite(actor, false);
    return withClubsTransaction(this.pool, actor.tenantId, async (client) => {
      const existing = await client.query<VenueRow>(
        `SELECT ${VENUE_COLUMNS} FROM mod_clubs.venue WHERE location_id = $1 AND tenant_id = $2 FOR UPDATE`,
        [locationId, actor.tenantId],
      );
      let row = existing.rows[0];
      if (!row) throw new ApiException(404, 'VENUE_NOT_FOUND');
      if (row.status === 'published') {
        const updated = await client.query<VenueRow>(
          `UPDATE mod_clubs.venue SET status = 'hidden', hidden_by = 'merchant', hidden_reason = NULL
           WHERE id = $1 RETURNING ${VENUE_COLUMNS}`,
          [row.id],
        );
        row = required(updated.rows[0]);
        await this.record(client, 'user', actor.userId, 'clubs.venue_hidden', 'venue', row.id);
      }
      const profile = await this.profileOf(client, actor.tenantId);
      return staffVenue(row, profile?.display_name ?? '');
    });
  }

  // ---- Platform --------------------------------------------------------------------------------

  async adminHideClub(adminId: string, tenantId: string, reason: string) {
    return withTransaction(this.pool, async (client) => {
      const current = await this.profileOf(client, tenantId, true);
      if (!current) throw new ApiException(404, 'CLUB_NOT_FOUND');
      const restoreTo = restoreTarget({ status: current.status, hiddenBy: current.hidden_by, restoreTo: current.restore_to });
      const updated = await client.query<ProfileRow>(
        `UPDATE mod_clubs.club_profile
         SET status = 'hidden', hidden_by = 'admin', hidden_reason = $2, restore_to = $3, updated_at = now()
         WHERE tenant_id = $1
         RETURNING ${PROFILE_COLUMNS}`,
        [tenantId, reason, restoreTo],
      );
      if (current.hidden_by !== 'admin') await this.publishHidden(client, tenantId, 'admin');
      await this.record(client, 'admin', adminId, 'clubs.profile_admin_hidden', 'club_profile', tenantId, { reason });
      return staffProfile(required(updated.rows[0]));
    });
  }

  async adminRestoreClub(adminId: string, tenantId: string, reason: string) {
    return withTransaction(this.pool, async (client) => {
      let row = await this.profileOf(client, tenantId, true);
      if (!row) throw new ApiException(404, 'CLUB_NOT_FOUND');
      await this.assertVerified(client, tenantId);
      if (hiddenByPlatform(row.hidden_by)) {
        const target = row.restore_to ?? 'draft';
        const updated = await client.query<ProfileRow>(
          `UPDATE mod_clubs.club_profile
           SET status = $2::mod_clubs.profile_status,
               hidden_by = CASE WHEN $2 = 'hidden' THEN 'merchant'::mod_clubs.hidden_by END,
               hidden_reason = NULL, restore_to = NULL, updated_at = now()
           WHERE tenant_id = $1
           RETURNING ${PROFILE_COLUMNS}`,
          [tenantId, target],
        );
        row = required(updated.rows[0]);
        if (target === 'published') await this.events.publish('clubs.profile_published', { tenantId }, client);
      }
      // A suspension hid the venues together with the club, so they come back together.
      await client.query(
        `UPDATE mod_clubs.venue
         SET status = COALESCE(restore_to, 'hidden'),
             hidden_by = CASE WHEN COALESCE(restore_to, 'hidden') = 'hidden' THEN 'merchant'::mod_clubs.hidden_by END,
             hidden_reason = NULL, restore_to = NULL
         WHERE tenant_id = $1 AND hidden_by = 'system'`,
        [tenantId],
      );
      await this.record(client, 'admin', adminId, 'clubs.profile_admin_restored', 'club_profile', tenantId, { reason });
      return staffProfile(row);
    });
  }

  async adminHideVenue(adminId: string, venueId: string, reason: string) {
    return withTransaction(this.pool, async (client) => {
      const current = await this.venueForUpdate(client, venueId);
      const restoreTo = restoreTarget({ status: current.status, hiddenBy: current.hidden_by, restoreTo: current.restore_to });
      const updated = await client.query<VenueRow>(
        `UPDATE mod_clubs.venue SET status = 'hidden', hidden_by = 'admin', hidden_reason = $2, restore_to = $3
         WHERE id = $1 RETURNING ${VENUE_COLUMNS}`,
        [venueId, reason, restoreTo],
      );
      await this.record(client, 'admin', adminId, 'clubs.venue_admin_hidden', 'venue', venueId, { reason });
      return this.adminVenueView(client, required(updated.rows[0]));
    });
  }

  async adminRestoreVenue(adminId: string, venueId: string, reason: string) {
    return withTransaction(this.pool, async (client) => {
      let row = await this.venueForUpdate(client, venueId);
      await this.assertVerified(client, row.tenant_id);
      if (hiddenByPlatform(row.hidden_by)) {
        const target = row.restore_to ?? 'hidden';
        const updated = await client.query<VenueRow>(
          `UPDATE mod_clubs.venue
           SET status = $2::mod_clubs.venue_status,
               hidden_by = CASE WHEN $2 = 'hidden' THEN 'merchant'::mod_clubs.hidden_by END,
               hidden_reason = NULL, restore_to = NULL
           WHERE id = $1 RETURNING ${VENUE_COLUMNS}`,
          [venueId, target],
        );
        row = required(updated.rows[0]);
      }
      await this.record(client, 'admin', adminId, 'clubs.venue_admin_restored', 'venue', venueId, { reason });
      return this.adminVenueView(client, row);
    });
  }

  async moderationQueue() {
    const profiles = await this.pool.query<ProfileRow>(
      `SELECT ${PROFILE_COLUMNS} FROM mod_clubs.club_profile WHERE pending_text IS NOT NULL ORDER BY updated_at, tenant_id LIMIT 100`,
    );
    const venues = await this.pool.query<VenueRow>(
      `SELECT ${VENUE_COLUMNS} FROM mod_clubs.venue WHERE pending_text IS NOT NULL ORDER BY synced_at, id LIMIT 100`,
    );
    return {
      items: [
        ...profiles.rows.map((row) => ({
          type: 'profile' as const,
          id: row.tenant_id,
          tenantId: row.tenant_id,
          current: { displayName: row.display_name, intro: row.intro },
          pending: row.pending_text,
        })),
        ...venues.rows.map((row) => ({
          type: 'venue' as const,
          id: row.id,
          tenantId: row.tenant_id,
          current: { name: row.name, addressLine: row.address_line, note: row.note },
          pending: row.pending_text,
        })),
      ],
    };
  }

  /** `submissionId` pins the decision to the text the moderator actually read. */
  async decideModeration(adminId: string, type: 'profile' | 'venue', id: string, input: ModerationDecisionInput) {
    return withTransaction(this.pool, async (client) => {
      const approve = input.decision === 'approve';
      if (type === 'profile') {
        const current = await this.profileOf(client, id, true);
        if (!current) throw new ApiException(404, 'CLUB_NOT_FOUND');
        if (current.pending_text?.submissionId !== input.submissionId) throw new ApiException(409, 'VERSION_CONFLICT');
        await client.query(
          `UPDATE mod_clubs.club_profile
           SET display_name = $2, intro = $3, pending_text = NULL, version = version + $4, updated_at = now()
           WHERE tenant_id = $1`,
          [
            id,
            approve ? current.pending_text.displayName : current.display_name,
            approve ? current.pending_text.intro : current.intro,
            approve ? 1 : 0,
          ],
        );
      } else {
        const current = await this.venueForUpdate(client, id);
        if (current.pending_text?.submissionId !== input.submissionId) throw new ApiException(409, 'VERSION_CONFLICT');
        await client.query(`UPDATE mod_clubs.venue SET name = $2, address_line = $3, note = $4, pending_text = NULL WHERE id = $1`, [
          id,
          approve ? current.pending_text.name : current.name,
          approve ? current.pending_text.addressLine : current.address_line,
          approve ? current.pending_text.note : current.note,
        ]);
      }
      await this.record(
        client,
        'admin',
        adminId,
        approve ? 'clubs.text_approved' : 'clubs.text_rejected',
        type === 'profile' ? 'club_profile' : 'venue',
        id,
        { reason: input.reason },
      );
      return { type, id, decision: input.decision };
    });
  }

  // ---- Internals -------------------------------------------------------------------------------

  private async hideSuspendedTenant(client: PoolClient, tenantId: string): Promise<void> {
    const current = await this.profileOf(client, tenantId, true);
    // An admin hide outranks a suspension and stays as it is.
    if (current && !hiddenByPlatform(current.hidden_by)) {
      await client.query(
        `UPDATE mod_clubs.club_profile
         SET status = 'hidden', hidden_by = 'system', hidden_reason = $2, restore_to = status, updated_at = now()
         WHERE tenant_id = $1`,
        [tenantId, SUSPENDED_REASON],
      );
      await this.publishHidden(client, tenantId, 'system');
      await this.record(client, 'system', 'clubs', 'clubs.profile_system_hidden', 'club_profile', tenantId, {
        reason: SUSPENDED_REASON,
      });
    }
    const venues = await client.query<{ id: string }>(
      `UPDATE mod_clubs.venue
       SET status = 'hidden', hidden_by = 'system', hidden_reason = $2, restore_to = status
       WHERE tenant_id = $1 AND (hidden_by IS NULL OR hidden_by = 'merchant')
       RETURNING id`,
      [tenantId, SUSPENDED_REASON],
    );
    for (const venue of venues.rows) {
      await this.record(client, 'system', 'clubs', 'clubs.venue_system_hidden', 'venue', venue.id, { reason: SUSPENDED_REASON });
    }
  }

  private async limitPublicRead(): Promise<void> {
    await this.limits.hit(`clubs:public:${currentIp()}`, PUBLIC_READ_LIMIT, PUBLIC_READ_WINDOW_MS, 'RATE_LIMITED');
  }

  private async merchantWrite(actor: TenantContext, requiresVerified: boolean): Promise<void> {
    if (requiresVerified && actor.merchantStatus !== 'verified') throw new ApiException(403, 'TENANT_NOT_VERIFIED');
    await this.limits.hit(`clubs:write:${actor.tenantId}`, MERCHANT_WRITE_LIMIT, MERCHANT_WRITE_WINDOW_MS, 'RATE_LIMITED');
  }

  /** Returns true when the text must wait for a moderator. */
  private async moderate(parts: readonly string[]): Promise<boolean> {
    const decision = await this.moderation.checkText({ text: parts.filter((part) => part.length > 0).join('\n') });
    if (decision.verdict === 'block') throw new ApiException(422, 'CONTENT_REJECTED');
    return decision.verdict === 'review';
  }

  private async assertVerified(client: PoolClient, tenantId: string): Promise<void> {
    const merchant = await client.query<{ status: string }>(`SELECT status FROM core_tenancy.merchant WHERE id = $1`, [tenantId]);
    if (merchant.rows[0]?.status !== 'verified') throw new ApiException(403, 'TENANT_NOT_VERIFIED');
  }

  private async assertCover(tenantId: string, assetId: string): Promise<void> {
    const asset = await this.pool.query(
      `SELECT 1 FROM core_media.asset
       WHERE id = $1 AND owner_type = 'tenant' AND owner_id = $2 AND purpose = 'venue' AND status = 'usable'`,
      [assetId, tenantId],
    );
    if (asset.rows.length === 0) throw new ApiException(409, 'ASSET_NOT_USABLE');
  }

  /** Signed cover URLs keyed by tenant. The asset is re-checked so a removed or foreign image is never signed. */
  private async coverUrls(clubs: readonly PublicProfileRow[]): Promise<Map<string, string>> {
    const wanted = clubs.filter((club) => club.cover_asset_id !== null);
    const urls = new Map<string, string>();
    if (wanted.length === 0) return urls;
    const variants = await this.pool.query<{ owner_id: string; asset_id: string; storage_key: string }>(
      `SELECT a.owner_id, a.id AS asset_id, v.storage_key
       FROM core_media.asset AS a
       JOIN core_media.asset_variant AS v ON v.asset_id = a.id AND v.variant = 'medium'
       WHERE a.id = ANY($1::uuid[]) AND a.owner_type = 'tenant' AND a.purpose = 'venue' AND a.status = 'usable'`,
      [wanted.map((club) => club.cover_asset_id)],
    );
    for (const club of wanted) {
      const variant = variants.rows.find((row) => row.asset_id === club.cover_asset_id && row.owner_id === club.tenant_id);
      if (!variant) continue;
      urls.set(club.tenant_id, await this.storage.presignGet({ key: variant.storage_key, expiresInSeconds: READ_TTL_SECONDS }));
    }
    return urls;
  }

  private async publicVenuesOf(client: PoolClient, tenantIds: readonly string[], filter: VenueFilter): Promise<PublicVenueRow[]> {
    if (tenantIds.length === 0) return [];
    const params: unknown[] = [tenantIds];
    const where = venueConditions(filter, params);
    const result = await client.query<PublicVenueRow>(
      `SELECT ${PUBLIC_VENUE_COLUMNS}
       FROM mod_clubs.venue AS v JOIN mod_clubs.club_profile AS p ON p.tenant_id = v.tenant_id
       WHERE v.tenant_id = ANY($1::uuid[]) AND ${where}
       ORDER BY v.created_at, v.id`,
      params,
    );
    return result.rows;
  }

  private async profileOf(client: PoolClient, tenantId: string, lock = false): Promise<ProfileRow | undefined> {
    const result = await client.query<ProfileRow>(
      `SELECT ${PROFILE_COLUMNS} FROM mod_clubs.club_profile WHERE tenant_id = $1 ${lock ? 'FOR UPDATE' : ''}`,
      [tenantId],
    );
    return result.rows[0];
  }

  private async venueForUpdate(client: PoolClient, venueId: string): Promise<VenueRow> {
    const result = await client.query<VenueRow>(`SELECT ${VENUE_COLUMNS} FROM mod_clubs.venue WHERE id = $1 FOR UPDATE`, [venueId]);
    const row = result.rows[0];
    if (!row) throw new ApiException(404, 'VENUE_NOT_FOUND');
    return row;
  }

  private async adminVenueView(client: PoolClient, row: VenueRow) {
    const profile = await this.profileOf(client, row.tenant_id);
    return staffVenue(row, profile?.display_name ?? '');
  }

  private async publishHidden(client: PoolClient, tenantId: string, hiddenBy: HiddenBy): Promise<void> {
    await this.events.publish('clubs.profile_hidden', { tenantId, hiddenBy, occurredAt: new Date().toISOString() }, client);
  }

  private async record(
    client: PoolClient,
    actorType: 'user' | 'admin' | 'system',
    actorId: string,
    action: string,
    targetType: 'club_profile' | 'venue',
    targetId: string,
    metadata: Record<string, unknown> = {},
  ): Promise<void> {
    await this.audit.append({ actorType, actorId, action, targetType, targetId, metadata, client });
  }
}

/** SQL conditions on `v` (venue) and `p` (profile). Appends its values to `params`. */
function venueConditions(filter: VenueFilter, params: unknown[]): string {
  const where = [`v.status = 'published'`];
  const bind = (value: unknown): string => `$${params.push(value)}`;
  if (filter.sport) where.push(`v.sports @> ARRAY[${bind(filter.sport)}::text]`);
  if (filter.cityCode) where.push(`v.city_code = ${bind(filter.cityCode)}`);
  if (filter.districtCode) where.push(`v.district_code = ${bind(filter.districtCode)}`);
  if (filter.q) {
    const like = bind(`%${escapeLike(filter.q)}%`);
    where.push(`(v.name ILIKE ${like} OR v.address_line ILIKE ${like} OR p.display_name ILIKE ${like})`);
  }
  return where.join(' AND ');
}

/** C5 codes win when they are a known pair; otherwise the request must supply one. */
function resolveRegion(location: LocationRow, input: VenueInput): { cityCode: string; districtCode: string } {
  if (location.city_code && location.district_code && isRegion(location.city_code, location.district_code)) {
    return { cityCode: location.city_code, districtCode: location.district_code };
  }
  if (!isRegion(input.cityCode, input.districtCode)) throw new ApiException(400, 'VALIDATION_FAILED', 'region');
  return { cityCode: input.cityCode, districtCode: input.districtCode };
}

function required<T>(row: T | undefined): T {
  if (row === undefined) throw new ApiException(500, 'INTERNAL_ERROR');
  return row;
}

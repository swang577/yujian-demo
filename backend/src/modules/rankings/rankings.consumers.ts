import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { Pool, PoolClient } from 'pg';
import { PG_POOL } from '../../core/config/tokens';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ExtensionRegistry, type NotificationTemplateDefinition } from '../../core/kernel/extension-points';
import { NotificationsService } from '../../core/notifications/notifications.service';

function template(templateKey: string, titleZh: string, titleEn: string, bodyZh: string, bodyEn: string): NotificationTemplateDefinition {
  // No names or scores: push text is visible on a locked screen.
  return {
    templateKey,
    moduleId: 'rankings',
    category: 'booking',
    critical: false,
    titleZh,
    titleEn,
    bodyZh,
    bodyEn,
    deepLinkSchema: 'aiyundong://events/{{eventId}}',
    paramKeys: ['eventId'],
  };
}

export const RANKING_TEMPLATES: readonly NotificationTemplateDefinition[] = [
  template('rankings.result_recorded', '成绩已录入', 'Result recorded', '一场比赛成绩已录入', 'A match result was recorded'),
  template('rankings.result_corrected', '成绩有更正', 'Result corrected', '一场比赛成绩已更正', 'A match result was corrected'),
];

/** Members whose account or guardian is `$1`: their own profile, or a household member who is not an adult elsewhere. */
const MINE = `SELECT m.id FROM core_profiles.members AS m JOIN core_profiles.households AS h ON h.id = m.household_id
  WHERE m.account_id = $1
     OR (h.primary_guardian_account_id = $1 AND (m.account_id IS NULL OR m.date_of_birth > current_date - interval '18 years'))`;

@Injectable()
export class RankingsConsumers implements OnModuleInit {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  onModuleInit(): void {
    this.extensions.registerNotificationTemplate({ moduleId: 'rankings', templates: () => RANKING_TEMPLATES });
    this.extensions.registerDataExport({ moduleId: 'rankings', exportForUser: (userId) => this.exportForUser(userId) });
    this.extensions.registerEventResults({
      hasResults: async (eventId) => {
        const found = await this.pool.query(`SELECT 1 FROM mod_rankings.match WHERE event_id = $1 AND status = 'recorded' LIMIT 1`, [eventId]);
        return found.rows.length > 0;
      },
    });
    // Matches stay for the opponents' history; the person behind them becomes anonymous.
    this.subscribe('identity.account_deleted', async (payload, client) => {
      const { userId } = payload as { userId: string };
      // A row for every member, also those never listed yet, so a later read cannot name them.
      await client.query(
        `INSERT INTO mod_rankings.listing (member_id, public_code, mode)
         SELECT mine.id, upper(substr(md5(gen_random_uuid()::text), 1, 10)), 'anonymous' FROM (${MINE}) AS mine
         ON CONFLICT (member_id) DO UPDATE SET mode = 'anonymous', set_by_user_id = NULL, updated_at = now()`,
        [userId],
      );
      await client.query(`UPDATE mod_rankings.rating SET birth_year = NULL WHERE member_id IN (${MINE})`, [userId]);
    });
    this.notifyOn('rankings.match_recorded', 'rankings.result_recorded');
    this.notifyOn('rankings.match_corrected', 'rankings.result_corrected');
  }

  private notifyOn(event: string, templateKey: string): void {
    this.subscribe(event, async (payload, client) => {
      const { userIds, eventId } = payload as { userIds: string[]; eventId: string };
      for (const userId of userIds) {
        await this.notifications.deliverWithin(client, { userId, templateKey, category: 'booking', payload: { eventId } });
      }
    });
  }

  private subscribe(event: string, handle: (payload: unknown, client: PoolClient) => Promise<void>): void {
    this.events.subscribe({
      id: `rankings.on-${event}`,
      moduleId: 'rankings',
      event,
      handle: async (payload, _event, client) => handle(payload, client as PoolClient),
    });
  }

  private async exportForUser(userId: string): Promise<Record<string, unknown>> {
    const ratings = await this.pool.query(
      `SELECT member_id AS "memberId", sport_id AS "sportId", discipline, rating::float AS rating, matches, wins
       FROM mod_rankings.rating WHERE member_id IN (${MINE}) ORDER BY member_id, sport_id, discipline`,
      [userId],
    );
    const changes = await this.pool.query(
      `SELECT c.member_id AS "memberId", c.match_id AS "matchId", m.played_at AS "playedAt", c.before::float AS before,
              c.delta::float AS delta, c.after::float AS after
       FROM mod_rankings.rating_change AS c JOIN mod_rankings.match AS m ON m.id = c.match_id
       WHERE c.member_id IN (${MINE}) ORDER BY m.played_at, m.id`,
      [userId],
    );
    const listings = await this.pool.query(
      `SELECT member_id AS "memberId", mode FROM mod_rankings.listing WHERE member_id IN (${MINE})`,
      [userId],
    );
    return { ratings: ratings.rows, changes: changes.rows, listings: listings.rows };
  }
}

import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { attendanceCheckedInSchema, attendanceMissedSchema } from '../../contracts/events/classes';
import { ExtensionRegistry } from '../../core/kernel/extension-points';
import type { DomainEvent } from '../../core/kernel/events/dispatch';
import { EventBus } from '../../core/kernel/events/event-bus';
import { ApiException } from '../../core/kernel/http/api.exception';
import { ageYears } from '../../core/profiles/age';
import { dateOnly } from '../../core/profiles/profiles.format';
import type { NotificationCategory } from '../../core/notifications/notifications.policy';
import { NotificationsService } from '../../core/notifications/notifications.service';
import { manifest } from './guardian-notices.manifest';
import { GUARDIAN_NOTICE_TEMPLATES } from './guardian-notices.templates';

const CHECKED_IN = 'attendance.checked_in';
const MISSED = 'attendance.missed';

interface NoticePlan {
  templateKey: 'guardian.attendance_checked_in' | 'guardian.attendance_missed';
  category: NotificationCategory;
  channels?: readonly string[];
}

const NOTICES: Record<string, NoticePlan> = {
  [CHECKED_IN]: {
    templateKey: 'guardian.attendance_checked_in',
    category: 'class',
    channels: ['push', 'inbox'],
  },
  [MISSED]: {
    templateKey: 'guardian.attendance_missed',
    category: 'attendance',
  },
};

interface HouseholdMember {
  displayName: string;
  minor: boolean;
  guardianUserIds: string[];
}

interface SessionContext {
  className: string;
  coachName: string;
}

@Injectable()
export class GuardianNoticesService implements OnModuleInit {
  constructor(
    @Inject(EventBus) private readonly events: EventBus,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
    @Inject(NotificationsService) private readonly notifications: NotificationsService,
  ) {}

  onModuleInit(): void {
    this.extensions.registerNotificationTemplate({
      moduleId: manifest.id,
      templates: () => GUARDIAN_NOTICE_TEMPLATES,
    });
    for (const event of manifest.subscribes) {
      this.events.subscribe({
        id: `guardian-notices.${event}`,
        moduleId: manifest.id,
        event,
        handle: async (payload, domainEvent, client) => {
          await this.handle(domainEvent, payload, client as PoolClient);
        },
      });
    }
  }

  private async handle(event: DomainEvent, payload: unknown, client: PoolClient): Promise<void> {
    const notice = NOTICES[event.name];
    if (!notice) throw new ApiException(400, 'VALIDATION_FAILED');
    const parsed = (event.name === CHECKED_IN ? attendanceCheckedInSchema : attendanceMissedSchema).safeParse(payload);
    if (!parsed.success) throw new ApiException(400, 'VALIDATION_FAILED');
    const member = await this.loadMember(client, parsed.data.memberId);
    if (!member?.minor || member.guardianUserIds.length === 0) return;
    const session = await this.loadSession(client, parsed.data.sessionId, parsed.data.tenantId);
    if (!session) return;
    for (const guardianUserId of member.guardianUserIds) {
      const claimed = await this.claim(client, event.id, guardianUserId, notice.templateKey);
      if (!claimed) continue;
      await this.notifications.deliverWithin(client, {
        userId: guardianUserId,
        templateKey: notice.templateKey,
        category: notice.category,
        critical: false,
        ...(notice.channels ? { channels: notice.channels } : {}),
        payload: {
          memberName: member.displayName,
          className: session.className,
          coachName: session.coachName,
          sessionId: parsed.data.sessionId,
        },
      });
    }
  }

  private async loadMember(client: PoolClient, memberId: string): Promise<HouseholdMember | null> {
    const rows = await client.query<{
      display_name: string;
      date_of_birth: string;
      guardian_user_id: string;
    }>(
      `SELECT m.display_name, m.date_of_birth::text AS date_of_birth,
              h.primary_guardian_account_id AS guardian_user_id
       FROM core_profiles.members AS m
       JOIN core_profiles.households AS h ON h.id = m.household_id
       WHERE m.id = $1`,
      [memberId],
    );
    const row = rows.rows[0];
    if (!row) return null;
    const guardianUserIds = row.guardian_user_id ? [row.guardian_user_id] : [];
    return {
      displayName: row.display_name.trim() || '学员',
      minor: ageYears(dateOnly(row.date_of_birth)) < 14,
      guardianUserIds,
    };
  }

  private async loadSession(client: PoolClient, sessionId: string, tenantId: string): Promise<SessionContext | null> {
    const rows = await client.query<{ class_name: string; coach_name: string | null }>(
      `SELECT t.name AS class_name, u.display_name AS coach_name
       FROM mod_classes.class_session AS s
       JOIN mod_classes.class_template AS t ON t.id = s.template_id
       JOIN mod_coaching.coach_profile AS p ON p.id = t.coach_profile_id
       JOIN core_tenancy.staff_membership AS membership ON membership.id = p.staff_membership_id
       JOIN core_identity.users AS u ON u.id = membership.user_id
       WHERE s.id = $1 AND s.tenant_id = $2`,
      [sessionId, tenantId],
    );
    const row = rows.rows[0];
    if (!row) return null;
    return {
      className: row.class_name,
      coachName: row.coach_name?.trim() || '教练',
    };
  }

  private async claim(client: PoolClient, eventId: string, guardianUserId: string, templateKey: string): Promise<boolean> {
    const rows = await client.query(
      `INSERT INTO mod_guardian_notices.notification_dedupe (event_id, guardian_user_id, template_key)
       VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING
       RETURNING event_id`,
      [eventId, guardianUserId, templateKey],
    );
    return (rows.rowCount ?? 0) > 0;
  }
}

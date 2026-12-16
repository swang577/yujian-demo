import type { NotificationTemplateDefinition } from '../../core/kernel/extension-points';

export const GUARDIAN_NOTICE_TEMPLATES: readonly NotificationTemplateDefinition[] = [
  {
    templateKey: 'guardian.attendance_checked_in',
    moduleId: 'guardian-notices',
    category: 'class',
    critical: false,
    titleZh: '孩子已签到',
    titleEn: 'Child checked in',
    bodyZh: '{{memberName}} 已签到 {{className}}，教练 {{coachName}}',
    bodyEn: '{{memberName}} checked in to {{className}} with coach {{coachName}}',
    deepLinkSchema: 'aiyundong://classes/sessions/{{sessionId}}',
    paramKeys: ['memberName', 'className', 'coachName', 'sessionId'],
  },
  {
    templateKey: 'guardian.attendance_missed',
    moduleId: 'guardian-notices',
    category: 'attendance',
    critical: false,
    titleZh: '孩子缺课',
    titleEn: 'Child missed class',
    bodyZh: '{{memberName}} 未出勤 {{className}}，教练 {{coachName}}',
    bodyEn: '{{memberName}} missed {{className}} with coach {{coachName}}',
    deepLinkSchema: 'aiyundong://classes/sessions/{{sessionId}}',
    paramKeys: ['memberName', 'className', 'coachName', 'sessionId'],
  },
];

export const GUARDIAN_NOTICE_TEMPLATE_KEYS: readonly string[] = GUARDIAN_NOTICE_TEMPLATES.map(
  (template) => template.templateKey,
);

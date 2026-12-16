import type { Locale } from '@aiyundong/ui';

export type { Locale };

export function fmt(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ''));
}

/** Strings shared by every M1 screen. Each module adds its own messages.ts next to its code. */
const zh = {
  retry: '重试',
  cancel: '取消',
  close: '关闭',
  save: '保存',
  back: '返回',
  readonly: '只读',
  noAccess: '你的角色没有权限查看此页面，请联系店长。',
  noAccessTitle: '没有权限',
  loading: '正在加载',
  requestId: '请求编号',
  copy: '复制',
  copied: '已复制',
  yes: '是',
} as const;
const en: Record<keyof typeof zh, string> = {
  retry: 'Retry',
  cancel: 'Cancel',
  close: 'Close',
  save: 'Save',
  back: 'Back',
  readonly: 'Read only',
  noAccess: 'Your role cannot view this page. Ask your manager.',
  noAccessTitle: 'No access',
  loading: 'Loading',
  requestId: 'Request id',
  copy: 'Copy',
  copied: 'Copied',
  yes: 'Yes',
};

export const common = (locale: Locale) => (locale === 'en' ? en : zh);

'use client';

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react';
import { errorCopy, type ApiError } from '@/lib/errors';
import { IconAlert, IconCheck, IconClose, IconInfo } from './icons';
import { useI18n } from './i18n-provider';

export function Spinner({ label }: { label?: string }) {
  return <span className="spinner" role={label ? 'status' : undefined} aria-label={label} aria-hidden={label ? undefined : true} />;
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  busy?: boolean;
  block?: boolean;
};

export function Button({ variant = 'primary', busy, block, className, children, disabled, type = 'button', ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={`btn btn-${variant}${block ? ' btn-block' : ''}${className ? ` ${className}` : ''}`}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {busy ? <Spinner /> : null}
      {children}
    </button>
  );
}

type FieldProps = {
  label: string;
  hint?: string;
  error?: string | null;
  optional?: boolean;
  children: (props: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }) => ReactNode;
};

/** Label, hint and error wired together with aria-describedby. */
export function Field({ label, hint, error, optional, children }: FieldProps) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errId = error ? `${id}-err` : undefined;
  const describedBy = [hintId, errId].filter(Boolean).join(' ') || undefined;
  const { t } = useI18n();
  return (
    <div className={`field${error ? ' field-error' : ''}`}>
      <label htmlFor={id} className="field-label">
        {label}
        {optional ? <span className="field-opt">{t('common.optional')}</span> : null}
      </label>
      {children({ id, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined })}
      {hint ? (
        <p id={hintId} className="field-hint">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errId} className="field-msg" role="alert">
          <IconAlert size={16} /> {error}
        </p>
      ) : null}
    </div>
  );
}

export function Chip({ tone = 'neutral', icon, children }: { tone?: 'neutral' | 'ok' | 'warn' | 'navy' | 'green' | 'red'; icon?: ReactNode; children: ReactNode }) {
  return (
    <span className={`chip chip-${tone}`}>
      {icon}
      {children}
    </span>
  );
}

export function Skeleton({ height = 16, width = '100%', radius }: { height?: number; width?: number | string; radius?: number }) {
  return <span className="skeleton" style={{ height, width, borderRadius: radius }} aria-hidden="true" />;
}

export function EmptyState({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="empty">
      <p className="empty-title">{title}</p>
      {body ? <p className="empty-body">{body}</p> : null}
      {action ? <div className="empty-action">{action}</div> : null}
    </div>
  );
}

/** Mapped message, fix hint, retry and the reference id. Raw backend text never reaches this component. */
export function ErrorState({ error, onRetry, title }: { error: ApiError; onRetry?: () => void; title?: string }) {
  const { t, locale } = useI18n();
  const copy = errorCopy(error.code, locale);
  return (
    <div className="errorbox" role="alert">
      <IconAlert size={22} />
      <div>
        <p className="errorbox-title">{title ?? copy.message}</p>
        <p className="errorbox-hint">
          <span className="sr-only">{t('common.fixHint')}: </span>
          {copy.hint}
        </p>
        {error.requestId ? (
          <p className="errorbox-ref">
            {t('common.requestId')}: <code>{error.requestId}</code>
          </p>
        ) : null}
        {onRetry ? (
          <Button variant="secondary" onClick={onRetry}>
            {t('common.retry')}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

/** Inline form-level message, announced assertively. */
export function FormError({ error, retryAfter }: { error: ApiError | null; retryAfter?: number }) {
  const { locale } = useI18n();
  if (!error) return <div aria-live="assertive" className="formerror-slot" />;
  const copy = errorCopy(error.code, locale, { n: retryAfter });
  return (
    <div aria-live="assertive" className="formerror-slot">
      <p className="formerror">
        <IconAlert size={18} />
        <span>
          <strong>{copy.message}</strong>
          <span className="formerror-hint"> {copy.hint}</span>
          {error.requestId ? <span className="formerror-ref"> · {error.requestId.slice(0, 8)}</span> : null}
        </span>
      </p>
    </div>
  );
}

export function Banner({ tone = 'info', children, action }: { tone?: 'info' | 'warn' | 'danger' | 'ok'; children: ReactNode; action?: ReactNode }) {
  return (
    <div className={`notice notice-${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>
      {tone === 'ok' ? <IconCheck size={20} /> : tone === 'info' ? <IconInfo size={20} /> : <IconAlert size={20} />}
      <div className="notice-body">{children}</div>
      {action ? <div className="notice-action">{action}</div> : null}
    </div>
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Modal with a focus trap, Escape to close, and focus returned to the opener. */
export function Dialog({ open, title, onClose, children, footer }: { open: boolean; title: string; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const opener = useRef<Element | null>(null);

  useEffect(() => {
    if (!open) return;
    opener.current = document.activeElement;
    const node = ref.current;
    const first = node?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? node)?.focus();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
      if (opener.current instanceof HTMLElement) opener.current.focus();
    };
  }, [open]);

  const onKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = Array.from(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    },
    [onClose],
  );

  if (!open) return null;
  return (
    <div className="dialog-scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className="dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} onKeyDown={onKeyDown}>
        <h2 id={titleId} className="dialog-title">
          {title}
        </h2>
        <div className="dialog-body">{children}</div>
        {footer ? <div className="dialog-foot">{footer}</div> : null}
      </div>
    </div>
  );
}

/** Confirm step that names the consequence before a sensitive action runs. */
export function ConfirmDialog({
  open,
  title,
  consequence,
  confirmLabel,
  danger,
  busy,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  consequence: string;
  confirmLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  return (
    <Dialog
      open={open}
      title={title}
      onClose={onCancel}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button variant={danger ? 'danger' : 'primary'} onClick={onConfirm} busy={busy}>
            {confirmLabel ?? t('common.confirm')}
          </Button>
        </>
      }
    >
      <p>{consequence}</p>
    </Dialog>
  );
}

type Toast = { id: number; text: string; tone: 'ok' | 'error' };

/** Small polite live region. Returns the node to render and a `push` function. */
export function useToasts() {
  const { t } = useI18n();
  const [items, setItems] = useState<Toast[]>([]);
  const counter = useRef(0);
  const push = useCallback((text: string, tone: Toast['tone'] = 'ok') => {
    const id = (counter.current += 1);
    setItems((list) => [...list, { id, text, tone }]);
    window.setTimeout(() => setItems((list) => list.filter((x) => x.id !== id)), 5000);
  }, []);
  const node = (
    <div className="toasts" role="status" aria-live="polite" aria-label={t('toast.region')}>
      {items.map((item) => (
        <p key={item.id} className={`toast toast-${item.tone}`}>
          {item.tone === 'ok' ? <IconCheck size={18} /> : <IconAlert size={18} />}
          {item.text}
          <button type="button" className="toast-x" aria-label={t('common.close')} onClick={() => setItems((list) => list.filter((x) => x.id !== item.id))}>
            <IconClose size={16} />
          </button>
        </p>
      ))}
    </div>
  );
  return { push, node };
}

'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { SMS_RESEND_SECONDS } from '@aiyundong/api-client/phone';
import { Button, Field, FormError } from '@/components/ui';
import { useI18n } from '@/components/i18n-provider';
import type { ApiError } from '@/lib/errors';
import { isMainlandMobile, isSmsCode } from '@/lib/phone';
import { safeNext } from '@/lib/safe-next';
import { requestCode, verifyCode } from '../lib/auth-client';

type Props = { next?: string; navigate?: (to: string) => void };

/** Codes after which the typed code can never work: the user must request a new one. */
const LOCKING = new Set(['OTP_MAX_ATTEMPTS', 'OTP_EXPIRED']);

export function LoginForm({ next, navigate }: Props) {
  const { t } = useI18n();
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [phoneErr, setPhoneErr] = useState<string | null>(null);
  const [codeErr, setCodeErr] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [sent, setSent] = useState(false);
  const [locked, setLocked] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => window.clearTimeout(id);
  }, [cooldown]);

  // The 429 message counts down with the cooldown instead of freezing at its first value.
  const retryAfter = error?.code === 'TOO_MANY_REQUESTS' && cooldown > 0 ? cooldown : undefined;

  const send = useCallback(async () => {
    if (sending || cooldown > 0) return;
    setError(null);
    if (!isMainlandMobile(phone)) {
      setPhoneErr(t('login.phoneInvalid'));
      return;
    }
    setPhoneErr(null);
    setSending(true);
    const r = await requestCode(phone);
    setSending(false);
    if (r.ok) {
      setSent(true);
      setLocked(false);
      setCode('');
      setCodeErr(null);
      setCooldown(SMS_RESEND_SECONDS);
      window.setTimeout(() => codeRef.current?.focus(), 0);
      return;
    }
    setError(r.error);
    if (r.error.code === 'OTP_RESEND_COOLDOWN') setCooldown(SMS_RESEND_SECONDS);
    if (r.status === 429 || r.error.code === 'TOO_MANY_REQUESTS') {
      const wait = r.retryAfter ?? SMS_RESEND_SECONDS;
      setCooldown(wait);
    }
  }, [phone, sending, cooldown, t]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (verifying || locked) return;
    setError(null);
    if (!isMainlandMobile(phone)) {
      setPhoneErr(t('login.phoneInvalid'));
      return;
    }
    setPhoneErr(null);
    if (!isSmsCode(code)) {
      setCodeErr(t('login.codeInvalid'));
      return;
    }
    setCodeErr(null);
    setVerifying(true);
    const r = await verifyCode(phone, code);
    if (r.ok) {
      const to = safeNext(next);
      if (navigate) navigate(to);
      else window.location.assign(to);
      return;
    }
    setVerifying(false);
    setError(r.error);
    if (LOCKING.has(r.error.code)) {
      setLocked(true);
      setCode('');
    }
  }

  const resendLabel = cooldown > 0 ? t('login.resend', { n: cooldown }) : sent ? t('login.resendNow') : t('login.getCode');

  return (
    <form className="loginform" onSubmit={submit} noValidate>
      <Field label={t('login.phone')} hint={t('login.phone.hint')} error={phoneErr}>
        {(a) => (
          <div className="phonefield">
            <span className="phonefield-cc" aria-hidden="true">
              +86
            </span>
            <input
              {...a}
              className="input"
              type="tel"
              inputMode="numeric"
              autoComplete="tel-national"
              maxLength={11}
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value.replace(/\D/g, '').slice(0, 11));
                setPhoneErr(null);
              }}
            />
          </div>
        )}
      </Field>
      <div className="sendrow">
        <Button variant="secondary" onClick={send} busy={sending} disabled={cooldown > 0} block>
          {sending ? t('login.sending') : resendLabel}
        </Button>
      </div>
      <p className="sr-only" role="status" aria-live="polite">
        {sent ? t('login.codeSent') : ''}
      </p>
      {sent ? (
        <p className="sent-note" aria-hidden="true">
          {t('login.codeSent')}
        </p>
      ) : null}

      <Field label={t('login.code')} error={codeErr}>
        {(a) => (
          <input
            {...a}
            ref={codeRef}
            className="input input-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            disabled={locked}
            onChange={(e) => {
              setCode(e.target.value.replace(/\D/g, '').slice(0, 6));
              setCodeErr(null);
            }}
          />
        )}
      </Field>
      <FormError error={error} retryAfter={retryAfter} />
      {locked ? <p className="field-hint">{t('login.attemptsLeft')}</p> : null}
      <Button type="submit" block busy={verifying} disabled={locked}>
        {verifying ? t('login.verifying') : t('login.submit')}
      </Button>
      <p className="terms">{t('login.terms')}</p>
    </form>
  );
}

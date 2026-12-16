'use client';

import { brand, BrandMark } from '@aiyundong/config/brand';
import { MAINLAND_MOBILE } from '@aiyundong/api-client/phone';
import type { Locale } from '@aiyundong/ui';
import { QRCode } from 'antd';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useReducer, useRef, useState, type FormEvent } from 'react';
import { postAuth } from '@/lib/auth-client';
import { LOCALE_COOKIE } from '@/lib/cookies';
import { describeError } from '@/lib/error-messages';
import { safeNext } from '@/lib/safe-next';
import {
  groupSecret,
  initialLoginState,
  loginReducer,
  maskPhone,
  REJECTED_CODE_ERRORS,
  TOTP_TRIES_WARNING,
} from './login-state';

type Props = { locale: Locale; next: string; reason: 'expired' | 'session' | null; secureCookies: boolean; demo: boolean };

export function LoginScreen({ locale, next, reason, secureCookies, demo }: Props) {
  const [demoState, setDemoState] = useState<'idle' | 'busy' | 'failed'>('idle');
  async function demoSignIn() {
    setDemoState('busy');
    const result = await postAuth('/api/demo-login', {});
    if (result.ok) window.location.assign(safeNext(next));
    else setDemoState('failed');
  }
  const router = useRouter();
  const en = locale === 'en';
  const [state, dispatch] = useReducer(loginReducer, initialLoginState);
  const [copied, setCopied] = useState(false);
  const totpRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const submitting = useRef(false);
  const t = (zh: string, enText: string) => (en ? enText : zh);

  // Count the resend cooldown down once a second.
  useEffect(() => {
    if (state.cooldown <= 0) return;
    const id = window.setInterval(() => dispatch({ type: 'TICK' }), 1000);
    return () => window.clearInterval(id);
  }, [state.cooldown > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  // Focus the 6-digit field when a TOTP step opens or after a failed try.
  useEffect(() => {
    if ((state.step === 'totp' || state.step === 'enroll') && state.pending === null) {
      totpRef.current?.focus();
    }
  }, [state.step, state.pending, state.error]);

  // After a refused SMS code the field is emptied; put the cursor back in it.
  useEffect(() => {
    if (state.step === 'phone' && state.error && REJECTED_CODE_ERRORS.has(state.error.code)) {
      codeRef.current?.focus();
    }
  }, [state.step, state.error]);

  function toggleLocale() {
    const target = en ? 'zh-CN' : 'en';
    const secure = secureCookies ? '; Secure' : '';
    document.cookie = `${LOCALE_COOKIE}=${target}; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
    router.refresh();
  }

  async function sendCode() {
    if (!MAINLAND_MOBILE.test(state.phone)) {
      dispatch({ type: 'SEND_FAIL', code: 'INVALID_INPUT' });
      return;
    }
    dispatch({ type: 'SEND_START' });
    const result = await postAuth('/api/auth/request-code', { phone: state.phone });
    dispatch(result.ok ? { type: 'SEND_OK' } : { type: 'SEND_FAIL', code: result.code });
  }

  async function verifySms(event: FormEvent) {
    event.preventDefault();
    if (state.pending || !MAINLAND_MOBILE.test(state.phone) || !/^\d{6}$/.test(state.code)) {
      dispatch({ type: 'VERIFY_FAIL', code: 'INVALID_INPUT' });
      return;
    }
    dispatch({ type: 'VERIFY_START' });
    const result = await postAuth<{ step: 'totp' | 'enroll'; secret?: string; otpauthUri?: string }>(
      '/api/auth/verify',
      { phone: state.phone, code: state.code },
    );
    if (!result.ok) {
      dispatch({ type: 'VERIFY_FAIL', code: result.code });
      return;
    }
    dispatch({ type: 'VERIFY_OK', step: result.data.step, secret: result.data.secret, otpauthUri: result.data.otpauthUri });
  }

  const submitTotp = useCallback(
    async (value: string) => {
      if (submitting.current || !/^\d{6}$/.test(value)) return;
      submitting.current = true;
      dispatch({ type: 'TOTP_START' });
      const result = await postAuth('/api/auth/totp', { totpCode: value });
      submitting.current = false;
      if (!result.ok) {
        dispatch({ type: 'TOTP_FAIL', code: result.code });
        return;
      }
      dispatch({ type: 'TOTP_OK' });
      window.location.assign(safeNext(next));
    },
    [next],
  );

  async function back() {
    dispatch({ type: 'BACK' });
    await postAuth('/api/auth/restart');
  }

  async function copySecret() {
    if (!state.secret) return;
    try {
      await navigator.clipboard.writeText(state.secret);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  const described = state.error ? describeError(state.error.code, locale, state.error.scope) : null;
  const stepNo = state.step === 'phone' ? 1 : 2;
  const busy = state.pending !== null;

  const totpField = (
    <label className="field">
      <span>{t('6 位动态口令', '6-digit code')}</span>
      <input
        ref={totpRef}
        className="totp-input num"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={state.totp}
        disabled={busy || state.totpLocked}
        aria-describedby="login-alert"
        onChange={(e) => {
          dispatch({ type: 'EDIT_TOTP', value: e.target.value });
          const value = e.target.value.replace(/\D/g, '').slice(0, 6);
          if (value.length === 6) void submitTotp(value);
        }}
      />
    </label>
  );

  return (
    <main className="login">
      <section className="login-art" aria-hidden>
        <div className="logo">
          <BrandMark inverse />
          {t(brand.zh, brand.en)}
        </div>
        <div className="login-brand">
          <b>{t('平台管理', 'Platform console')}</b>
          <p>{t('平台运营后台，仅限授权人员。', 'Platform operations console. Authorised staff only.')}</p>
        </div>
      </section>
      <section className="login-panel">
        <div className="login-card">
          <div className="login-title">
            <h1>{t('管理登录', 'Admin sign in')}</h1>
            <div className="mode" role="group" aria-label={t('语言', 'Language')}>
              <button type="button" className={en ? undefined : 'on'} aria-pressed={!en} onClick={en ? toggleLocale : undefined}>
                中文
              </button>
              <button type="button" className={en ? 'on' : undefined} aria-pressed={en} onClick={en ? undefined : toggleLocale}>
                EN
              </button>
            </div>
          </div>
          <ol className="steps" aria-label={t('登录步骤', 'Sign-in steps')}>
            <li aria-current={stepNo === 1 ? 'step' : undefined}>
              <i>1</i>
              {t('短信验证', 'SMS check')}
            </li>
            <li aria-current={stepNo === 2 ? 'step' : undefined}>
              <i>2</i>
              {t('动态口令', 'Authenticator')}
            </li>
          </ol>

          {reason ? (
            <div className="notice notice-info" role="status">
              {reason === 'expired'
                ? t('登录已过期，请重新登录。', 'Your session has ended. Sign in again.')
                : t('为保护账号，请重新登录以确认身份。', 'For safety, sign in again to confirm it is you.')}
            </div>
          ) : null}

          {demo ? (
            <div style={{ marginBottom: 20 }}>
              <button type="button" className="btn btn-primary btn-lg" onClick={demoSignIn} disabled={demoState === 'busy'}>
                {demoState === 'busy' ? t('登录中…', 'Signing in…') : t('演示登录：平台管理员', 'Demo sign-in: platform admin')}
              </button>
              {demoState === 'failed' ? (
                <div className="notice notice-err" role="alert">
                  {t('没有登录成功。请等一分钟再点一次。', 'That did not work. Wait a minute and tap it again.')}
                </div>
              ) : null}
            </div>
          ) : null}

          {state.step === 'phone' ? (
            <form onSubmit={verifySms} noValidate>
              <label className="field">
                <span>{t('手机号', 'Mobile number')}</span>
                <span className="field-row">
                  <span className="prefix">+86</span>
                  <input
                    type="tel"
                    inputMode="numeric"
                    autoComplete="username"
                    value={state.phone}
                    onChange={(e) => dispatch({ type: 'EDIT_PHONE', value: e.target.value })}
                  />
                </span>
              </label>
              <label className="field">
                <span>{t('短信验证码', 'SMS code')}</span>
                <span className="field-row">
                  <input
                    ref={codeRef}
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={state.code}
                    onChange={(e) => dispatch({ type: 'EDIT_CODE', value: e.target.value })}
                  />
                  <button
                    type="button"
                    className="btn o"
                    onClick={sendCode}
                    disabled={busy || state.cooldown > 0}
                  >
                    {state.pending === 'send'
                      ? t('发送中…', 'Sending…')
                      : state.cooldown > 0
                        ? state.cooldown > 60
                          ? t('已限流', 'Rate limited')
                          : t(`重新发送 (${state.cooldown})`, `Resend (${state.cooldown})`)
                        : t('获取验证码', 'Send code')}
                  </button>
                </span>
              </label>
              <Alert
                id="login-alert"
                described={described}
                ok={
                  state.codeSent
                    ? t(`验证码已发送到 +86 ${maskPhone(state.phone)}`, `Code sent to +86 ${maskPhone(state.phone)}`)
                    : null
                }
              />
              <button type="submit" className="btn btn-lg" disabled={busy}>
                {state.pending === 'verify' ? t('验证中…', 'Checking…') : t('下一步', 'Next')}
              </button>
            </form>
          ) : (
            <div>
              {state.step === 'enroll' && state.secret && state.otpauthUri ? (
                <>
                  <h2 className="login-h2">{t('绑定验证器（仅首次）', 'Set up your authenticator (first time only)')}</h2>
                  <div className="enrol">
                    <QRCode type="svg" value={state.otpauthUri} size={176} errorLevel="M" bordered={false} />
                    <ol>
                      <li>{t('在手机上安装验证器 App（如 Google Authenticator）。', 'Install an authenticator app on your phone.')}</li>
                      <li>{t('扫描二维码，或手动输入下方密钥。', 'Scan the QR code, or type the key below.')}</li>
                      <li>{t('输入验证器里显示的 6 位口令。', 'Enter the 6-digit code it shows.')}</li>
                    </ol>
                  </div>
                  <div className="secret">
                    <code className="num" aria-label={t('验证器密钥', 'Authenticator key')}>{groupSecret(state.secret)}</code>
                    <button type="button" className="btn o sm" onClick={copySecret}>
                      {copied ? t('已复制', 'Copied') : t('复制密钥', 'Copy key')}
                    </button>
                    <span className="sr-only" role="status">{copied ? t('已复制', 'Copied') : ''}</span>
                  </div>
                  <div className="notice notice-warn">
                    {t(
                      '此密钥只显示一次，请立即保存到验证器。如果你之前已经添加过此账号的条目，请删除旧条目后重新扫描，旧条目已失效。',
                      'This key is shown once. Save it in your authenticator now. If you added an entry for this account before, delete the old entry and scan again; the old one no longer works.',
                    )}
                  </div>
                </>
              ) : (
                <>
                  <h2 className="login-h2">{t('输入动态口令', 'Enter your authenticator code')}</h2>
                  <p className="help">
                    {t(
                      '打开手机上的验证器 App（如 Google Authenticator），输入本管理账号的 6 位口令。',
                      'Open your authenticator app and enter the 6-digit code for this admin account.',
                    )}
                  </p>
                </>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitTotp(state.totp);
                }}
                noValidate
              >
                {totpField}
                <Alert id="login-alert" described={described} />
                {state.totpFailures >= TOTP_TRIES_WARNING && !state.totpLocked ? (
                  <div className="notice notice-warn">
                    {t(
                      '已多次输入错误。请确认手机时间准确；连续错误过多账号会被锁定 1 小时。',
                      'Several wrong tries. Check your phone clock; too many wrong codes lock the account for 1 hour.',
                    )}
                  </div>
                ) : null}
                <button
                  type="submit"
                  className="btn btn-primary btn-lg"
                  style={{ marginTop: 14 }}
                  disabled={busy || state.totpLocked || state.totp.length !== 6}
                >
                  {state.pending === 'totp' ? t('验证中…', 'Checking…') : t('验证并登录', 'Verify and sign in')}
                </button>
              </form>
              <button type="button" className="linkbtn" onClick={back} disabled={state.pending === 'totp'}>
                {t('返回', 'Back')}
              </button>
            </div>
          )}
        </div>
      </section>
    </main>
  );
}

/** The slot keeps its height so messages do not push the button down. */
function Alert({ id, described, ok }: { id: string; described: { message: string; hint: string } | null; ok?: string | null }) {
  return (
    <div className="alert-slot">
      <div id={id} role="alert" aria-live="assertive">
        {described ? (
          <div className="notice notice-err">
            <b>{described.message}</b>
            {described.hint}
          </div>
        ) : null}
      </div>
      {ok && !described ? (
        <div className="notice notice-ok" role="status">
          {ok}
        </div>
      ) : null}
    </div>
  );
}

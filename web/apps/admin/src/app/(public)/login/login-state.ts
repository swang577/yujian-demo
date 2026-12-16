import type { ErrorScope } from '@/lib/error-messages';

export const SMS_COOLDOWN_SECONDS = 60;
export const RATE_LIMIT_COOLDOWN_SECONDS = 900;
export const TOTP_TRIES_WARNING = 3;

/** The backend refused the SMS code itself, so the typed one is useless. Same handling for both codes. */
export const REJECTED_CODE_ERRORS: ReadonlySet<string> = new Set(['INVALID_OTP', 'ADMIN_NOT_FOUND']);
/** Authenticator-step errors that send the admin back to the SMS step. */
const RESTART_ERRORS: ReadonlySet<string> = new Set(['CHALLENGE_EXPIRED', 'TOTP_NOT_ENROLLED', 'TOTP_TRIES_EXCEEDED']);

export type Step = 'phone' | 'totp' | 'enroll';
export type Pending = null | 'send' | 'verify' | 'totp';
export type LoginError = { code: string; scope: ErrorScope } | null;

export type LoginState = {
  step: Step;
  phone: string;
  code: string;
  totp: string;
  pending: Pending;
  codeSent: boolean;
  cooldown: number;
  error: LoginError;
  /** Held in React state only; cleared on success, back and unmount. */
  secret: string | null;
  otpauthUri: string | null;
  totpFailures: number;
  totpLocked: boolean;
};

export const initialLoginState: LoginState = {
  step: 'phone',
  phone: '',
  code: '',
  totp: '',
  pending: null,
  codeSent: false,
  cooldown: 0,
  error: null,
  secret: null,
  otpauthUri: null,
  totpFailures: 0,
  totpLocked: false,
};

export type LoginAction =
  | { type: 'EDIT_PHONE'; value: string }
  | { type: 'EDIT_CODE'; value: string }
  | { type: 'EDIT_TOTP'; value: string }
  | { type: 'SEND_START' }
  | { type: 'SEND_OK' }
  | { type: 'SEND_FAIL'; code: string }
  | { type: 'VERIFY_START' }
  | { type: 'VERIFY_OK'; step: 'totp' | 'enroll'; secret?: string; otpauthUri?: string }
  | { type: 'VERIFY_FAIL'; code: string }
  | { type: 'TOTP_START' }
  | { type: 'TOTP_FAIL'; code: string }
  | { type: 'TOTP_OK' }
  | { type: 'BACK' }
  | { type: 'TICK' };

const digits = (value: string, max: number) => value.replace(/\D/g, '').slice(0, max);

export function loginReducer(state: LoginState, action: LoginAction): LoginState {
  switch (action.type) {
    case 'EDIT_PHONE':
      return { ...state, phone: digits(action.value, 11) };
    case 'EDIT_CODE':
      return { ...state, code: digits(action.value, 6) };
    case 'EDIT_TOTP':
      return { ...state, totp: digits(action.value, 6) };
    case 'SEND_START':
      return { ...state, pending: 'send', error: null };
    case 'SEND_OK':
      return { ...state, code: '', pending: null, codeSent: true, cooldown: SMS_COOLDOWN_SECONDS, error: null };
    case 'SEND_FAIL':
      return {
        ...state,
        pending: null,
        error: { code: action.code, scope: 'sms' },
        cooldown: action.code === 'RATE_LIMITED' ? RATE_LIMIT_COOLDOWN_SECONDS : state.cooldown,
      };
    case 'VERIFY_START':
      return { ...state, pending: 'verify', error: null };
    case 'VERIFY_OK':
      return {
        ...state,
        pending: null,
        step: action.step,
        code: '',
        totp: '',
        error: null,
        totpFailures: 0,
        totpLocked: false,
        secret: action.step === 'enroll' ? (action.secret ?? null) : null,
        otpauthUri: action.step === 'enroll' ? (action.otpauthUri ?? null) : null,
      };
    case 'VERIFY_FAIL':
      return {
        ...state,
        pending: null,
        code: REJECTED_CODE_ERRORS.has(action.code) ? '' : state.code,
        error: { code: action.code, scope: 'sms' },
      };
    case 'TOTP_START':
      return { ...state, pending: 'totp', error: null };
    case 'TOTP_FAIL': {
      if (RESTART_ERRORS.has(action.code)) {
        return {
          ...initialLoginState,
          phone: state.phone,
          error: { code: action.code, scope: 'sms' },
        };
      }
      return {
        ...state,
        pending: null,
        totp: '',
        error: { code: action.code, scope: 'totp' },
        totpFailures: action.code === 'INVALID_TOTP' ? state.totpFailures + 1 : state.totpFailures,
        totpLocked: action.code === 'RATE_LIMITED' ? true : state.totpLocked,
      };
    }
    case 'TOTP_OK':
      return { ...state, secret: null, otpauthUri: null, totp: '', error: null };
    case 'BACK':
      return { ...initialLoginState, phone: state.phone };
    case 'TICK':
      return state.cooldown > 0 ? { ...state, cooldown: state.cooldown - 1 } : state;
    default:
      return state;
  }
}

export function maskPhone(phone: string): string {
  return phone.length === 11 ? `${phone.slice(0, 3)}****${phone.slice(7)}` : phone;
}

export function groupSecret(secret: string): string {
  return secret.replace(/(.{4})/g, '$1 ').trim();
}

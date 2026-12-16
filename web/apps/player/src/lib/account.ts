import { phoneToE164 } from './phone';

/** Whether the typed 11 digits can be this account's number, judged by the masked form `+86139****3201`. */
export function phoneMatchesMask(national: string, masked: string): boolean {
  const e164 = phoneToE164(national);
  return e164.slice(0, 6) === masked.slice(0, 6) && e164.slice(-4) === masked.slice(-4);
}

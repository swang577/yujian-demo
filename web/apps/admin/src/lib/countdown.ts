export const SESSION_WARN_SECONDS = 120;

export function remainingSeconds(expSeconds: number, nowMs: number = Date.now()): number {
  return Math.max(0, Math.ceil(expSeconds - nowMs / 1000));
}

export function formatCountdown(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mm = String(Math.floor(safe / 60)).padStart(2, '0');
  const ss = String(safe % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

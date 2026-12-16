import { newKey } from './uuid';

/**
 * One Idempotency-Key per user action. `get()` stays stable across retries of the same submit;
 * call `renew()` once the action succeeded or the user changed the form.
 */
export function createActionKey() {
  let key: string | null = null;
  return {
    get(): string {
      key ??= newKey();
      return key;
    },
    renew(): void {
      key = null;
    },
  };
}

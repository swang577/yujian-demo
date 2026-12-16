/**
 * One Idempotency-Key per user action: the same key while the payload is unchanged (a retry),
 * a fresh key when the payload changes, and a fresh key after the action succeeded.
 */
export class KeyHolder {
  private key: string | null = null;
  private sig: string | null = null;

  keyFor(signature: string): string {
    if (this.key === null || this.sig !== signature) {
      this.key = crypto.randomUUID();
      this.sig = signature;
    }
    return this.key;
  }

  reset(): void {
    this.key = null;
    this.sig = null;
  }
}

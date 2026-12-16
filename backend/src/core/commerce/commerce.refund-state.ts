import { ApiException } from '../kernel/http/api.exception';

/**
 * The provider accepted the refund and will complete it later; commerce keeps the reservation and finishes it. It is an
 * exception so that nothing books the money as returned by accident: a caller has to say what "on its way" means for it.
 * Left uncaught it reads as the old "provider did not complete" answer.
 */
export class RefundOnItsWay extends ApiException {
  constructor(
    readonly refundId: string,
    readonly amountFen: number,
  ) {
    super(503, 'PAYMENT_PROVIDER_UNAVAILABLE');
  }
}

/** True when the money is on its way but not there yet; false when it has gone. Every other failure is thrown. */
export async function isOnItsWay(refund: Promise<unknown>): Promise<boolean> {
  try {
    await refund;
    return false;
  } catch (error) {
    if (error instanceof RefundOnItsWay) return true;
    throw error;
  }
}

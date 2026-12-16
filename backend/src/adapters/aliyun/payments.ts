import { NotImplementedError } from '../../ports/not-implemented.error';

export interface PaymentsLive {
  enabled(): Promise<boolean>;
}

export async function assertLivePayment(live: PaymentsLive, ready: boolean, feature: string): Promise<void> {
  if (!ready) throw new NotImplementedError(feature);
  if (!(await live.enabled())) throw new NotImplementedError(feature);
}

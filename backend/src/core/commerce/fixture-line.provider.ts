import { Injectable } from '@nestjs/common';
import type { CheckoutLineProvider, CheckoutPriceInput, CheckoutPricedLine, DisplayStatus } from '../kernel/extension-points';

export interface FixtureLineSeed {
  type: string;
  refId: string;
  unitPriceFen: number;
  title: string;
  subtitle: string;
  displayStatus: DisplayStatus;
  autoFulfill: boolean;
  holdTtlSeconds?: number;
  refType?: string | null;
  memberId?: string | null;
  metadata?: Record<string, unknown>;
  refundable?: boolean;
}

export interface FixtureCall {
  type: string;
  refId: string;
  orderId?: string;
}

@Injectable()
export class FixtureCatalog {
  private readonly items = new Map<string, Required<Pick<FixtureLineSeed, 'holdTtlSeconds' | 'refType' | 'memberId' | 'metadata' | 'refundable'>> & FixtureLineSeed>();
  readonly holds: FixtureCall[] = [];
  readonly confirms: FixtureCall[] = [];
  readonly releases: FixtureCall[] = [];
  holdDelayMs = 0;

  put(seed: FixtureLineSeed): void {
    this.items.set(this.key(seed.type, seed.refId), {
      ...seed,
      holdTtlSeconds: seed.holdTtlSeconds ?? 900,
      refType: seed.refType ?? null,
      memberId: seed.memberId ?? null,
      metadata: seed.metadata ?? {},
      refundable: seed.refundable ?? true,
    });
  }

  get(type: string, refId: string): (FixtureLineSeed & { holdTtlSeconds: number; refundable: boolean; metadata: Record<string, unknown> }) | undefined {
    return this.items.get(this.key(type, refId));
  }

  reset(): void {
    this.items.clear();
    this.holds.length = 0;
    this.confirms.length = 0;
    this.releases.length = 0;
    this.holdDelayMs = 0;
  }

  private key(type: string, refId: string): string {
    return `${type}:${refId}`;
  }
}

const LOCAL_FIXTURE_REF_ID = '00000000-0000-4000-8000-000000000001';

export function seedLocalFixtureLine(appEnv: string, catalog: FixtureCatalog): void {
  if (appEnv !== 'local' && appEnv !== 'sandbox') return;
  catalog.put({
    type: 'fixture',
    refId: LOCAL_FIXTURE_REF_ID,
    unitPriceFen: 100,
    title: '本地验收商品',
    subtitle: 'Local exit-check item',
    displayStatus: { key: 'fixture.ready', zh: '待支付', en: 'Ready to pay' },
    autoFulfill: true,
    holdTtlSeconds: 900,
    refType: 'fixture',
    refundable: true,
  });
}

export class FixtureCheckoutLineProvider implements CheckoutLineProvider {
  readonly moduleId = 'commerce';

  constructor(
    readonly type: string,
    private readonly catalog: FixtureCatalog,
  ) {}

  async priceLine(input: CheckoutPriceInput): Promise<CheckoutPricedLine> {
    const item = this.catalog.get(this.type, input.refId ?? '');
    if (!item) throw new Error('missing fixture');
    return {
      unitPriceFen: item.unitPriceFen,
      title: item.title,
      subtitle: item.subtitle,
      displayStatus: item.displayStatus,
      autoFulfill: item.autoFulfill,
      holdTtlSeconds: item.holdTtlSeconds,
      refType: item.refType ?? null,
      refId: item.refId,
      memberId: item.memberId ?? null,
      metadata: item.metadata,
    };
  }

  async hold(refId: string): Promise<void> {
    this.catalog.holds.push({ type: this.type, refId });
    if (this.catalog.holdDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, this.catalog.holdDelayMs));
  }

  async confirm(refId: string, orderId: string): Promise<void> {
    const index = this.catalog.confirms.findIndex((item) => item.type === this.type && item.refId === refId);
    const next = { type: this.type, refId, orderId };
    if (index >= 0) this.catalog.confirms[index] = next;
    else this.catalog.confirms.push(next);
  }

  async release(refId: string): Promise<void> {
    this.catalog.releases.push({ type: this.type, refId });
    const index = this.catalog.confirms.findIndex((item) => item.type === this.type && item.refId === refId);
    if (index >= 0) this.catalog.confirms.splice(index, 1);
  }

  async refundPolicy(orderLine: {
    lineType: string;
    refId: string | null;
    amountFen: number;
    refundedFen: number;
    metadata: Record<string, unknown>;
  }): Promise<{ refundable: boolean; maxFen?: number }> {
    const item = this.catalog.get(orderLine.lineType, orderLine.refId ?? '');
    if (item && !item.refundable) return { refundable: false, maxFen: 0 };
    return { refundable: true };
  }
}

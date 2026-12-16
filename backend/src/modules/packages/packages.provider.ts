import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  ExtensionRegistry,
  type CheckoutHoldContext,
  type CheckoutLineProvider,
  type CheckoutPriceInput,
  type CheckoutPricedLine,
} from '../../core/kernel/extension-points';
import { HOLD_TTL_SECONDS } from './packages.policy';
import { PackagesService } from './packages.service';

@Injectable()
export class PackagePurchaseLineProvider implements CheckoutLineProvider, OnModuleInit {
  readonly type = 'package_purchase';
  readonly moduleId = 'packages';
  readonly holdTtlSeconds = HOLD_TTL_SECONDS;

  constructor(
    @Inject(PackagesService) private readonly packages: PackagesService,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
  ) {}

  onModuleInit(): void {
    this.extensions.registerCheckoutLine(this);
  }

  priceLine(input: CheckoutPriceInput): Promise<CheckoutPricedLine> {
    return this.packages.priceLine(input);
  }

  hold(refId: string, context?: CheckoutHoldContext): Promise<void> {
    return this.packages.holdLine(refId, context);
  }

  confirm(refId: string, orderId: string): Promise<void> {
    return this.packages.confirmLine(refId, orderId);
  }

  release(refId: string): Promise<void> {
    return this.packages.releaseLine(refId);
  }

  refundPolicy(): Promise<{ refundable: boolean; maxFen?: number }> {
    return Promise.resolve({ refundable: false, maxFen: 0 });
  }
}

import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  ExtensionRegistry,
  type CheckoutHoldContext,
  type CheckoutLineProvider,
  type CheckoutPriceInput,
  type CheckoutPricedLine,
} from '../../core/kernel/extension-points';
import { SHARE_LINE_TYPE, TRANSFER_LINE_TYPE } from './court-share.policy';
import { CourtShareService } from './court-share.service';

/** The order lines `court_share` and `court_transfer`: somebody else paying towards a booking that is already paid. */
@Injectable()
export class CourtShareLineProviders implements OnModuleInit {
  constructor(
    @Inject(CourtShareService) private readonly shares: CourtShareService,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
  ) {}

  onModuleInit(): void {
    this.extensions.registerCheckoutLine(this.provider(SHARE_LINE_TYPE, 'share'));
    this.extensions.registerCheckoutLine(this.provider(TRANSFER_LINE_TYPE, 'transfer'));
  }

  private provider(type: string, kind: 'share' | 'transfer'): CheckoutLineProvider {
    return {
      type,
      moduleId: 'court-booking',
      // Cancelling such an order gives a place up, which must not take other lines with it.
      soleLine: true,
      priceLine: (input: CheckoutPriceInput): Promise<CheckoutPricedLine> => this.shares.priceLine(kind, input),
      hold: (refId: string, context?: CheckoutHoldContext) => this.shares.holdLine(kind, refId, context),
      confirm: (refId: string, orderId: string) => this.shares.confirmLine(refId, orderId),
      release: (refId: string, context?: { orderId: string }) => this.shares.releaseLine(refId, context?.orderId),
      refundPolicy: (line) => this.shares.refundPolicy(line),
    };
  }
}

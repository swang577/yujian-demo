import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import { ExtensionRegistry, type CheckoutHoldContext, type CheckoutLineProvider, type CheckoutPriceInput, type CheckoutPricedLine } from '../../core/kernel/extension-points';
import { HOLD_TTL_SECONDS } from './court-booking.policy';
import { CourtBookingService } from './court-booking.service';

@Injectable()
export class CourtBookingLineProvider implements CheckoutLineProvider, OnModuleInit {
  readonly type = 'court_booking';
  readonly moduleId = 'court-booking';
  readonly holdTtlSeconds = HOLD_TTL_SECONDS;

  constructor(
    @Inject(CourtBookingService) private readonly bookings: CourtBookingService,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
  ) {}

  onModuleInit(): void {
    this.extensions.registerCheckoutLine(this);
  }

  priceLine(input: CheckoutPriceInput): Promise<CheckoutPricedLine> {
    return this.bookings.priceLine(input);
  }

  hold(refId: string, context?: CheckoutHoldContext): Promise<void> {
    return this.bookings.holdLine(refId, context);
  }

  confirm(refId: string, orderId: string): Promise<void> {
    return this.bookings.confirmLine(refId, orderId);
  }

  release(refId: string): Promise<void> {
    return this.bookings.releaseLine(refId);
  }

  refundPolicy(orderLine: {
    lineType: string;
    refId: string | null;
    amountFen: number;
    refundedFen: number;
    metadata: Record<string, unknown>;
  }): Promise<{ refundable: boolean; maxFen?: number }> {
    return this.bookings.refundPolicy(orderLine);
  }
}

import { Inject, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  ExtensionRegistry,
  type CheckoutHoldContext,
  type CheckoutLineProvider,
  type CheckoutPriceInput,
  type CheckoutPricedLine,
} from '../../core/kernel/extension-points';
import { HOLD_TTL_SECONDS } from './coaching.policy';
import { CoachingService } from './coaching.service';

@Injectable()
export class LessonLineProvider implements CheckoutLineProvider, OnModuleInit {
  readonly type = 'lesson';
  readonly moduleId = 'coaching';
  readonly holdTtlSeconds = HOLD_TTL_SECONDS;

  constructor(
    @Inject(CoachingService) private readonly coaching: CoachingService,
    @Inject(ExtensionRegistry) private readonly extensions: ExtensionRegistry,
  ) {}

  onModuleInit(): void {
    this.extensions.registerCheckoutLine(this);
  }

  priceLine(input: CheckoutPriceInput): Promise<CheckoutPricedLine> {
    return this.coaching.priceLine(input);
  }

  hold(refId: string, context?: CheckoutHoldContext): Promise<void> {
    return this.coaching.holdLine(refId, context);
  }

  confirm(refId: string, orderId: string): Promise<void> {
    return this.coaching.confirmLine(refId, orderId);
  }

  release(refId: string): Promise<void> {
    return this.coaching.releaseLine(refId);
  }

  refundPolicy(orderLine: {
    lineType: string;
    refId: string | null;
    amountFen: number;
    refundedFen: number;
    metadata: Record<string, unknown>;
  }): Promise<{ refundable: boolean; maxFen?: number }> {
    return this.coaching.refundPolicy(orderLine);
  }
}

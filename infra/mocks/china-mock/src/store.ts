import { randomUUID } from "node:crypto";

export type Provider = "wechatpay" | "alipay";

export type SmsMessage = {
  id: string;
  phone: string;
  template: string;
  params: Record<string, unknown>;
  code: string | null;
  createdAt: string;
};

export type CallbackStatus = "pending" | "delivered" | "failed";

export type Order = {
  provider: Provider;
  outTradeNo: string;
  amountFen: number;
  description: string;
  notifyUrl: string;
  prepayId: string;
  status: "pending" | "paid" | "cancelled" | "partially_refunded" | "refunded";
  callbackStatus: CallbackStatus;
  createdAt: string;
};

export type Refund = {
  refundId: string;
  provider: Provider;
  outTradeNo: string;
  amountFen: number;
  status: "SUCCESS";
  createdAt: string;
};

export type PushMessage = {
  id: string;
  platform: string;
  tokens: string[];
  title: string;
  body: string;
  data: Record<string, unknown>;
  createdAt: string;
};

export type ModerationCall = {
  id: string;
  kind: "text" | "image";
  input: string;
  verdict: "pass" | "review" | "block";
  labels: string[];
  createdAt: string;
};

export function extractCode(params: Record<string, unknown>): string | null {
  for (const [key, value] of Object.entries(params)) {
    const normalized = key.toLowerCase();
    if (normalized !== "code" && normalized !== "verifycode") {
      continue;
    }
    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      return String(value);
    }
  }
  return null;
}

export class MemoryStore {
  private readonly sms: SmsMessage[] = [];
  private readonly orders: Order[] = [];
  private readonly refunds: Refund[] = [];
  private readonly pushes: PushMessage[] = [];
  private readonly moderation: ModerationCall[] = [];

  reset(): void {
    this.sms.length = 0;
    this.orders.length = 0;
    this.refunds.length = 0;
    this.pushes.length = 0;
    this.moderation.length = 0;
  }

  addSms(phone: string, template: string, params: Record<string, unknown>): SmsMessage {
    const message: SmsMessage = {
      id: randomUUID(),
      phone,
      template,
      params,
      code: extractCode(params),
      createdAt: new Date().toISOString(),
    };
    this.sms.push(message);
    return message;
  }

  listSms(phone?: string): SmsMessage[] {
    if (!phone) {
      return [...this.sms];
    }
    return this.sms.filter((message) => message.phone === phone);
  }

  createOrder(input: {
    provider: Provider;
    outTradeNo: string;
    amountFen: number;
    description: string;
    notifyUrl: string;
  }): Order {
    const existing = this.orders.find(
      (order) => order.provider === input.provider && order.outTradeNo === input.outTradeNo,
    );
    if (existing) {
      return existing;
    }
    const order: Order = {
      ...input,
      prepayId: `prepay_${randomUUID()}`,
      status: "pending",
      callbackStatus: "pending",
      createdAt: new Date().toISOString(),
    };
    this.orders.push(order);
    return order;
  }

  findOrder(prepayId: string): Order | undefined {
    return this.orders.find((order) => order.prepayId === prepayId);
  }

  findOrderByTrade(provider: Provider, outTradeNo: string): Order | undefined {
    return this.orders.find((order) => order.provider === provider && order.outTradeNo === outTradeNo);
  }

  markPaid(prepayId: string): Order | undefined {
    const order = this.findOrder(prepayId);
    if (!order || order.status !== "pending") {
      return order;
    }
    order.status = "paid";
    return order;
  }

  markCancelled(prepayId: string): Order | undefined {
    const order = this.findOrder(prepayId);
    if (!order || order.status !== "pending") {
      return order;
    }
    order.status = "cancelled";
    return order;
  }

  setCallbackStatus(prepayId: string, status: CallbackStatus): void {
    const order = this.findOrder(prepayId);
    if (order) {
      order.callbackStatus = status;
    }
  }

  listOrders(): Order[] {
    return [...this.orders];
  }

  refundedTotal(provider: Provider, outTradeNo: string): number {
    return this.refunds
      .filter((refund) => refund.provider === provider && refund.outTradeNo === outTradeNo)
      .reduce((sum, refund) => sum + refund.amountFen, 0);
  }

  addRefund(provider: Provider, outTradeNo: string, amountFen: number): Refund {
    const refund: Refund = {
      refundId: `refund_${randomUUID()}`,
      provider,
      outTradeNo,
      amountFen,
      status: "SUCCESS",
      createdAt: new Date().toISOString(),
    };
    this.refunds.push(refund);
    const order = this.findOrderByTrade(provider, outTradeNo);
    if (order && (order.status === "paid" || order.status === "partially_refunded")) {
      const total = this.refundedTotal(provider, outTradeNo);
      order.status = total >= order.amountFen ? "refunded" : "partially_refunded";
    }
    return refund;
  }

  listRefunds(): Refund[] {
    return [...this.refunds];
  }

  addPush(input: {
    platform: string;
    tokens: string[];
    title: string;
    body: string;
    data: Record<string, unknown>;
  }): PushMessage {
    const message: PushMessage = {
      id: randomUUID(),
      ...input,
      createdAt: new Date().toISOString(),
    };
    this.pushes.push(message);
    return message;
  }

  listPush(): PushMessage[] {
    return [...this.pushes];
  }

  addModeration(call: Omit<ModerationCall, "id" | "createdAt">): ModerationCall {
    const stored: ModerationCall = {
      id: randomUUID(),
      createdAt: new Date().toISOString(),
      ...call,
    };
    this.moderation.push(stored);
    return stored;
  }

  listModeration(): ModerationCall[] {
    return [...this.moderation];
  }
}

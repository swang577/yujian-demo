import Fastify, { type FastifyInstance, type FastifyReply } from "fastify";
import { deliverCallback } from "./callback.js";
import { distanceMeters, geocodeAddress, parsePoint } from "./geo.js";
import { renderCheckout, renderHome, renderResult } from "./html.js";
import { DEFAULT_BLOCKLIST, DEFAULT_REVIEWLIST, judgeText, parseWordList } from "./moderate.js";
import { signBody } from "./sign.js";
import { MemoryStore, type Provider } from "./store.js";

const PROVIDERS = new Set<Provider>(["wechatpay", "alipay"]);

export type AppOptions = {
  paySecret?: string;
  blocklist?: string[];
  reviewlist?: string[];
  logger?: boolean;
  publicBaseUrl?: string;
};

export type RegisteredRoute = {
  method: string;
  url: string;
};

export type ChinaMockApp = FastifyInstance & {
  registeredRoutes: RegisteredRoute[];
};

function html(reply: FastifyReply, body: string) {
  return reply.type("text/html; charset=utf-8").send(body);
}

function showsPaid(status: string): boolean {
  return status === "paid" || status === "partially_refunded" || status === "refunded";
}

function isProvider(value: string): value is Provider {
  return PROVIDERS.has(value as Provider);
}

function httpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function callbackPayload(order: {
  provider: Provider;
  outTradeNo: string;
  amountFen: number;
  description: string;
  prepayId: string;
}): string {
  return JSON.stringify({
    provider: order.provider,
    outTradeNo: order.outTradeNo,
    amountFen: order.amountFen,
    description: order.description,
    prepayId: order.prepayId,
    status: "SUCCESS",
  });
}

export function buildApp(options: AppOptions = {}): ChinaMockApp {
  const paySecret = options.paySecret ?? process.env.MOCK_PAY_SECRET ?? "local-dev-only";
  const blocklist = options.blocklist ?? parseWordList(process.env.MODERATION_BLOCKLIST, DEFAULT_BLOCKLIST);
  const reviewlist = options.reviewlist ?? parseWordList(process.env.MODERATION_REVIEWLIST, DEFAULT_REVIEWLIST);
  const publicBaseUrl = (options.publicBaseUrl ?? process.env.PUBLIC_BASE_URL ?? "http://127.0.0.1:4600").replace(/\/$/, "");
  const store = new MemoryStore();
  const app = Fastify({ logger: options.logger ?? false });
  const registeredRoutes: RegisteredRoute[] = [];
  app.addHook("onRoute", (route) => {
    const methods = Array.isArray(route.method) ? route.method : [route.method];
    for (const method of methods) {
      if (method !== "HEAD") {
        registeredRoutes.push({ method, url: route.url });
      }
    }
  });

  app.addHook("onRequest", async (_request, reply) => {
    reply.header(
      "content-security-policy",
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'",
    );
  });

  app.setErrorHandler((error: unknown, _request, reply) => {
    const statusCode =
      typeof error === "object" &&
      error !== null &&
      "statusCode" in error &&
      typeof error.statusCode === "number" &&
      error.statusCode >= 400
        ? error.statusCode
        : 500;
    const message = statusCode >= 500 ? "internal error" : error instanceof Error ? error.message : "request failed";
    return reply.code(statusCode).send({ error: message });
  });

  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "string" },
    (_request, _body, done) => {
      done(null, {});
    },
  );

  app.get("/health", async () => ({ status: "ok", service: "china-mock" }));

  app.post("/reset", async (request, reply) => {
    store.reset();
    const contentType = request.headers["content-type"] ?? "";
    if (contentType.includes("application/x-www-form-urlencoded")) {
      return reply.redirect("/", 303);
    }
    return { ok: true };
  });

  app.get("/", async (_request, reply) => html(reply, renderHome(store)));

  app.post<{
    Body: { phone: string; template: string; params: Record<string, unknown> };
  }>(
    "/sms/send",
    {
      schema: {
        body: {
          type: "object",
          required: ["phone", "template", "params"],
          additionalProperties: false,
          properties: {
            phone: { type: "string", minLength: 1 },
            template: { type: "string", minLength: 1 },
            params: { type: "object" },
          },
        },
      },
    },
    async (request) => {
      const message = store.addSms(request.body.phone, request.body.template, request.body.params);
      return { id: message.id, phone: message.phone, code: message.code };
    },
  );

  app.get<{ Querystring: { phone?: string } }>("/sms/messages", async (request) => ({
    messages: store.listSms(request.query.phone),
  }));

  app.post<{
    Params: { provider: string };
    Body: { outTradeNo: string; amountFen: number; description: string; notifyUrl: string };
  }>(
    "/pay/:provider/orders",
    {
      schema: {
        body: {
          type: "object",
          required: ["outTradeNo", "amountFen", "description", "notifyUrl"],
          additionalProperties: false,
          properties: {
            outTradeNo: { type: "string", minLength: 1 },
            amountFen: { type: "integer", minimum: 1 },
            description: { type: "string", minLength: 1 },
            notifyUrl: { type: "string", minLength: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      if (!isProvider(request.params.provider)) {
        return reply.code(404).send({ error: "unknown provider" });
      }
      if (!httpUrl(request.body.notifyUrl)) {
        return reply.code(400).send({ error: "notifyUrl must be an http(s) URL" });
      }
      const order = store.createOrder({
        provider: request.params.provider,
        outTradeNo: request.body.outTradeNo,
        amountFen: request.body.amountFen,
        description: request.body.description,
        notifyUrl: request.body.notifyUrl,
      });
      return {
        prepayId: order.prepayId,
        checkoutUrl: `${publicBaseUrl}/pay/checkout/${order.prepayId}`,
      };
    },
  );

  app.get<{ Params: { id: string } }>("/pay/checkout/:id", async (request, reply) => {
    const order = store.findOrder(request.params.id);
    if (!order) {
      return reply.code(404).type("text/html; charset=utf-8").send(renderResult("Not found"));
    }
    return html(reply, renderCheckout(order));
  });

  app.post<{ Params: { id: string } }>("/pay/checkout/:id/pay", async (request, reply) => {
    const existing = store.findOrder(request.params.id);
    if (!existing) {
      return reply.code(404).type("text/html; charset=utf-8").send(renderResult("Not found"));
    }
    if (existing.status !== "pending") {
      return html(reply, renderResult(showsPaid(existing.status) ? "Paid" : "Cancelled"));
    }
    const order = store.markPaid(existing.prepayId);
    if (!order) {
      return reply.code(404).type("text/html; charset=utf-8").send(renderResult("Not found"));
    }
    const body = callbackPayload(order);
    try {
      await deliverCallback(order.notifyUrl, body, signBody(paySecret, body));
      store.setCallbackStatus(order.prepayId, "delivered");
    } catch {
      store.setCallbackStatus(order.prepayId, "failed");
    }
    return html(reply, renderResult("Paid"));
  });

  app.post<{ Params: { id: string } }>("/pay/checkout/:id/cancel", async (request, reply) => {
    const existing = store.findOrder(request.params.id);
    if (!existing) {
      return reply.code(404).type("text/html; charset=utf-8").send(renderResult("Not found"));
    }
    if (existing.status === "pending") {
      store.markCancelled(existing.prepayId);
    }
    return html(reply, renderResult(showsPaid(existing.status) ? "Paid" : "Cancelled"));
  });

  app.post<{
    Params: { provider: string };
    Body: { outTradeNo: string; amountFen?: number };
  }>(
    "/pay/:provider/refunds",
    {
      schema: {
        body: {
          type: "object",
          required: ["outTradeNo"],
          additionalProperties: false,
          properties: {
            outTradeNo: { type: "string", minLength: 1 },
            amountFen: { type: "integer", minimum: 1 },
          },
        },
      },
    },
    async (request, reply) => {
      if (!isProvider(request.params.provider)) {
        return reply.code(404).send({ error: "unknown provider" });
      }
      const order = store.findOrderByTrade(request.params.provider, request.body.outTradeNo);
      if (!order) {
        return reply.code(404).send({ error: "order not found" });
      }
      if (order.status !== "paid" && order.status !== "partially_refunded") {
        return reply.code(409).send({ error: "order is not paid" });
      }
      const remainder = order.amountFen - store.refundedTotal(request.params.provider, request.body.outTradeNo);
      const amountFen = request.body.amountFen ?? remainder;
      if (amountFen > remainder) {
        return reply.code(409).send({ error: "refund exceeds remainder" });
      }
      const refund = store.addRefund(request.params.provider, request.body.outTradeNo, amountFen);
      return { refundId: refund.refundId, outTradeNo: refund.outTradeNo, amountFen: refund.amountFen, status: refund.status };
    },
  );

  app.get("/pay/orders", async () => ({
    orders: store.listOrders(),
    refunds: store.listRefunds(),
  }));

  app.post<{
    Body: {
      platform: string;
      tokens: string[];
      title: string;
      body: string;
      data?: Record<string, unknown>;
    };
  }>(
    "/push/send",
    {
      schema: {
        body: {
          type: "object",
          required: ["platform", "tokens", "title", "body"],
          additionalProperties: false,
          properties: {
            platform: { type: "string", minLength: 1 },
            tokens: { type: "array", items: { type: "string", minLength: 1 }, minItems: 1 },
            title: { type: "string", minLength: 1 },
            body: { type: "string" },
            data: { type: "object" },
          },
        },
      },
    },
    async (request) => {
      const message = store.addPush({
        platform: request.body.platform,
        tokens: request.body.tokens,
        title: request.body.title,
        body: request.body.body,
        data: request.body.data ?? {},
      });
      return { id: message.id };
    },
  );

  app.get("/push/messages", async () => ({ messages: store.listPush() }));

  app.post<{ Body: { text: string } }>(
    "/moderation/text",
    {
      schema: {
        body: {
          type: "object",
          required: ["text"],
          additionalProperties: false,
          properties: { text: { type: "string" } },
        },
      },
    },
    async (request) => {
      const judged = judgeText(request.body.text, blocklist, reviewlist);
      store.addModeration({ kind: "text", input: request.body.text, ...judged });
      return judged;
    },
  );

  app.post<{ Body: { url: string } }>(
    "/moderation/image",
    {
      schema: {
        body: {
          type: "object",
          required: ["url"],
          additionalProperties: false,
          properties: { url: { type: "string", minLength: 1 } },
        },
      },
    },
    async (request) => {
      const judged = judgeText(request.body.url, blocklist, reviewlist);
      store.addModeration({ kind: "image", input: request.body.url, ...judged });
      return judged;
    },
  );

  app.get<{ Querystring: { address?: string } }>("/maps/geocode", async (request, reply) => {
    const address = request.query.address?.trim();
    if (!address) {
      return reply.code(400).send({ error: "address is required" });
    }
    return {
      address,
      city: "上海市",
      location: geocodeAddress(address),
    };
  });

  app.get<{ Querystring: { origin?: string; destination?: string } }>("/maps/distance", async (request, reply) => {
    const origin = request.query.origin ? parsePoint(request.query.origin) : undefined;
    const destination = request.query.destination ? parsePoint(request.query.destination) : undefined;
    if (!origin || !destination) {
      return reply.code(400).send({ error: "origin and destination must be lat,lng" });
    }
    const meters = distanceMeters(origin, destination);
    return {
      origin,
      destination,
      distanceMeters: meters,
      durationSeconds: Math.round(meters / 1.4),
    };
  });

  const typed = app as unknown as ChinaMockApp;
  typed.registeredRoutes = registeredRoutes;
  return typed;
}

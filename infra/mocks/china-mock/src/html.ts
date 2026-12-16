import type { MemoryStore } from "./store.js";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function page(title: string, body: string): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
<style>
body{font-family:sans-serif;margin:24px;line-height:1.4}
section{margin:0 0 24px}
button{margin-right:8px}
code{font-family:ui-monospace,monospace}
</style>
</head>
<body>
${body}
</body>
</html>`;
}

export function renderHome(store: MemoryStore): string {
  const sms = store
    .listSms()
    .map((message) => {
      const code = message.code ? `<strong>${escapeHtml(message.code)}</strong>` : "(no code)";
      return `<li>${escapeHtml(message.phone)} ${escapeHtml(message.template)} code ${code}</li>`;
    })
    .join("");
  const payments = store
    .listOrders()
    .map(
      (order) =>
        `<li>${escapeHtml(order.provider)} ${escapeHtml(order.outTradeNo)} ${order.amountFen} ${escapeHtml(order.status)} ${escapeHtml(order.callbackStatus)}</li>`,
    )
    .join("");
  const pushes = store
    .listPush()
    .map(
      (message) =>
        `<li>${escapeHtml(message.platform)} ${escapeHtml(message.title)} ${escapeHtml(message.body)}</li>`,
    )
    .join("");
  const moderation = store
    .listModeration()
    .map(
      (call) =>
        `<li>${escapeHtml(call.kind)} ${escapeHtml(call.verdict)} ${escapeHtml(call.input)}</li>`,
    )
    .join("");
  return page(
    "china-mock",
    `<h1>china-mock</h1>
<form method="post" action="/reset"><button type="submit">Reset</button></form>
<section><h2>SMS</h2><ul>${sms || "<li>none</li>"}</ul></section>
<section><h2>Payments</h2><ul>${payments || "<li>none</li>"}</ul></section>
<section><h2>Push</h2><ul>${pushes || "<li>none</li>"}</ul></section>
<section><h2>Moderation</h2><ul>${moderation || "<li>none</li>"}</ul></section>`,
  );
}

export function renderCheckout(input: {
  provider: string;
  outTradeNo: string;
  amountFen: number;
  description: string;
  prepayId: string;
}): string {
  return page(
    "Checkout",
    `<h1>Checkout</h1>
<p>${escapeHtml(input.provider)} ${escapeHtml(input.outTradeNo)}</p>
<p>${escapeHtml(input.description)}</p>
<p>${input.amountFen} fen</p>
<form method="post" action="/pay/checkout/${escapeHtml(input.prepayId)}/pay"><button type="submit">Pay</button></form>
<form method="post" action="/pay/checkout/${escapeHtml(input.prepayId)}/cancel"><button type="submit">Cancel</button></form>`,
  );
}

export function renderResult(title: string): string {
  return page(title, `<h1>${escapeHtml(title)}</h1><p><a href="/">Back</a></p>`);
}

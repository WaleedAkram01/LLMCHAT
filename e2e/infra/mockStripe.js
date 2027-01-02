// A small in-memory Stripe, so tests can buy, upgrade, renew and cancel
// without the real one. It follows what real test mode does for the calls we
// make (checked on 2027-01-02 with test clocks, API 2025-03-31.basil).
//
// Test hooks (not part of Stripe):
//   POST /__pay/:session        pay an open checkout session
//   POST /__renew/:subscription end the period now and charge the next one
//   POST /__card/:customer?ok=0 make the customer's card fail (ok=1: work)
//   GET  /pay/:session          the "Stripe page": pays at once and goes back
//   GET  /__state               everything in memory
import http from "node:http";
import qs from "node:querystring";

const DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);

// "items[0][price]=x" -> { items: { 0: { price: "x" } } }
const parseForm = (text) => {
  const out = {};
  for (const [key, value] of Object.entries(qs.parse(text))) {
    const path = key.split(/[[\]]+/).filter(Boolean);
    let node = out;
    path.slice(0, -1).forEach((part) => (node = node[part] ??= {}));
    node[path.at(-1)] = value;
  }
  return out;
};

export function startMockStripe(port) {
  const db = {
    customers: {}, products: {}, prices: {}, subscriptions: {}, invoices: {},
    invoiceitems: {}, sessions: {}, configurations: {}, badCards: {}, calls: [],
  };
  db.products.prod_e2e = { id: "prod_e2e", name: "Pro" };
  db.prices.price_e2e_monthly = {
    id: "price_e2e_monthly", active: true, unit_amount: 1000, product: "prod_e2e",
    recurring: { interval: "month" },
  };
  let counter = 0;
  const newId = (prefix) => `${prefix}_e2e_${++counter}`;
  const list = (rows) => ({ object: "list", data: rows, has_more: false });
  const length = (price) => (price.recurring.interval === "year" ? 365 : 30) * DAY;

  const makeInvoice = (sub, reason) => {
    const price = sub.items.data[0].price;
    const pending = Object.values(db.invoiceitems).filter((i) => i.customer === sub.customer && !i.invoice);
    const total = Math.max(price.unit_amount + pending.reduce((n, i) => n + i.amount, 0), 0);
    const paid = total === 0 || !db.badCards[sub.customer];
    const invoice = {
      id: newId("in"), object: "invoice", billing_reason: reason, status: paid ? "paid" : "open",
      amount_due: total, amount_paid: paid ? total : 0, customer: sub.customer,
      parent: { type: "subscription_details", subscription_details: { subscription: sub.id } },
      lines: list([
        ...pending.map((i) => ({
          amount: i.amount, period: { start: now(), end: now() },
          parent: { type: "invoice_item_details" },
          pricing: { price_details: { price: "price_inline", product: "prod_inline" } },
        })),
        {
          amount: price.unit_amount,
          period: { start: sub.items.data[0].current_period_start, end: sub.items.data[0].current_period_end },
          parent: { type: "subscription_item_details" },
          pricing: { price_details: { price: price.id, product: price.product } },
        },
      ]),
    };
    return { invoice, pending, paid };
  };
  const commit = (sub, { invoice, pending }) => {
    db.invoices[invoice.id] = invoice;
    pending.forEach((i) => (i.invoice = invoice.id));
    sub.latest_invoice = invoice.id;
    sub.status = invoice.status === "paid" ? "active" : "past_due";
  };
  const startPeriod = (sub, from = now()) => {
    const item = sub.items.data[0];
    item.current_period_start = from;
    item.current_period_end = from + length(item.price);
  };

  const notFound = (what) => ({
    status: 404,
    body: { error: { type: "invalid_request_error", code: "resource_missing", message: `No such ${what}` } },
  });
  const ok = (body) => ({ status: 200, body });

  const handle = (method, path, query, body) => {
    const [a, b, c] = path.split("/").filter(Boolean);

    if (a === "__state") return ok(db);
    if (a === "__card") {
      db.badCards[b] = query.ok === "0";
      return ok({});
    }
    if (a === "__pay") {
      const session = db.sessions[b];
      if (session.status !== "open") return { status: 400, body: { error: { message: "not open" } } };
      const price = db.prices[session.price];
      const sub = {
        id: newId("sub"), object: "subscription", customer: session.customer, status: "active",
        // One second apart, so "newest" is clear
        created: now() + counter, cancel_at_period_end: false,
        metadata: session.metadata, items: list([{ id: newId("si"), price }]),
      };
      startPeriod(sub);
      db.subscriptions[sub.id] = sub;
      commit(sub, makeInvoice(sub, "subscription_create"));
      Object.assign(session, { status: "complete", payment_status: "paid", subscription: sub.id });
      return ok(session);
    }
    if (a === "pay") {
      const session = handle("POST", `/__pay/${b}`, {}, {}).body;
      return { status: 302, location: session.success_url.replace("{CHECKOUT_SESSION_ID}", b), body: {} };
    }
    if (a === "__renew") {
      const sub = db.subscriptions[b];
      if (sub.cancel_at_period_end) sub.status = "canceled";
      else {
        startPeriod(sub);
        commit(sub, makeInvoice(sub, "subscription_cycle"));
      }
      return ok(sub);
    }

    // Everything below is /v1/...
    const [resource, id, action] =
      b === "checkout" || b === "billing_portal"
        ? [`${b}/${c}`, ...path.split("/").filter(Boolean).slice(3)]
        : [b, ...path.split("/").filter(Boolean).slice(2)];

    if (resource === "customers") {
      if (method === "GET") return db.customers[id] ? ok(db.customers[id]) : notFound("customer");
      const customer = { id: newId("cus"), ...body };
      return ok((db.customers[customer.id] = customer));
    }
    if (resource === "products") {
      if (method === "GET") return !id ? ok(list(Object.values(db.products))) : db.products[id] ? ok(db.products[id]) : notFound("product");
      const product = id ? Object.assign(db.products[id], body) : { id: newId("prod"), ...body };
      return ok((db.products[product.id] = product));
    }
    if (resource === "prices") {
      if (method === "GET" && id) return db.prices[id] ? ok(db.prices[id]) : notFound("price");
      if (method === "GET")
        return ok(list(Object.values(db.prices).filter((p) => p.product === query.product && p.recurring.interval === query["recurring[interval]"])));
      const price = { id: newId("price"), active: true, ...body, unit_amount: Number(body.unit_amount) };
      return ok((db.prices[price.id] = price));
    }
    if (resource === "invoiceitems") {
      if (method === "DELETE") {
        delete db.invoiceitems[id];
        return ok({ id, deleted: true });
      }
      if (method === "GET") return ok(list(Object.values(db.invoiceitems).filter((i) => i.customer === query.customer && !i.invoice)));
      const item = { id: newId("ii"), ...body, amount: Number(body.amount) };
      return ok((db.invoiceitems[item.id] = item));
    }
    if (resource === "subscriptions") {
      if (method === "GET" && !id)
        return ok(list(Object.values(db.subscriptions).filter((s) => s.customer === query.customer && s.status !== "canceled")));
      const sub = db.subscriptions[id];
      if (!sub) return notFound("subscription");
      if (method === "GET") return ok({ ...sub, latest_invoice: db.invoices[sub.latest_invoice] });
      if (method === "DELETE") {
        sub.status = "canceled";
        return ok(sub);
      }
      const next = structuredClone(sub);
      if (body.items) next.items.data[0].price = db.prices[body.items[0].price];
      if (body.cancel_at_period_end !== undefined) next.cancel_at_period_end = body.cancel_at_period_end === "true";
      if (body.billing_cycle_anchor === "now") {
        startPeriod(next);
        const attempt = makeInvoice(next, "subscription_update");
        if (!attempt.paid && body.payment_behavior === "error_if_incomplete")
          return { status: 402, body: { error: { type: "card_error", code: "card_declined", message: "Your card was declined." } } };
        commit(next, attempt);
      }
      return ok((db.subscriptions[id] = next));
    }
    if (resource === "checkout/sessions") {
      if (method === "GET" && id) return db.sessions[id] ? ok(db.sessions[id]) : notFound("checkout session");
      if (method === "GET")
        return ok(list(Object.values(db.sessions).filter(
          (s) => (!query.customer || s.customer === query.customer) && (!query.status || s.status === query.status) &&
            (!query.subscription || s.subscription === query.subscription))));
      if (action === "expire") return ok(Object.assign(db.sessions[id], { status: "expired" }));
      const session = {
        id: newId("cs"), object: "checkout.session", mode: body.mode, status: "open", payment_status: "unpaid",
        payment_intent: null, subscription: null, customer: body.customer, metadata: body.metadata,
        price: body.line_items[0].price, success_url: body.success_url,
      };
      session.url = `http://127.0.0.1:${port}/pay/${session.id}`;
      return ok((db.sessions[session.id] = session));
    }
    if (resource === "billing_portal/configurations") {
      if (method === "GET") return ok(list(Object.values(db.configurations)));
      const configuration = { id: newId("bpc"), ...body };
      return ok((db.configurations[configuration.id] = configuration));
    }
    if (resource === "billing_portal/sessions")
      return ok({ id: newId("bps"), url: `http://127.0.0.1:${port}/portal/${body.customer}` });

    return { status: 404, body: { error: { message: `mock Stripe: ${method} ${path} is not supported` } } };
  };

  const server = http.createServer((req, res) => {
    let text = "";
    req.on("data", (chunk) => (text += chunk));
    req.on("end", () => {
      const url = new URL(req.url, "http://mock");
      let out;
      try {
        out = handle(req.method, url.pathname, Object.fromEntries(url.searchParams), parseForm(text));
      } catch (error) {
        out = { status: 500, body: { error: { message: error.stack } } };
      }
      res.writeHead(out.status, {
        "content-type": "application/json",
        ...(out.location ? { location: out.location } : {}),
      });
      res.end(JSON.stringify(out.body));
    });
  });
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => resolve({ server }));
  });
}

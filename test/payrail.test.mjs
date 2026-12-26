import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildPaymentRequired,
  parsePaymentSignature,
  toBase64Json,
  fromBase64Json,
  usdToAtomicUsdc,
  generateWorkerMiddleware,
} from "../src/x402.js";
import {
  signStripePayload,
  verifyStripeSignature,
  buildMeterEventPayload,
  diagnoseStripeReadiness,
} from "../src/stripe.js";
import { handleRequest, isSafePublicUrl } from "../src/worker.js";

describe("x402 protocol engine", () => {
  it("converts USD to 6-decimal atomic USDC", () => {
    assert.equal(usdToAtomicUsdc(0.002), "2000");
    assert.equal(usdToAtomicUsdc(1.5), "1500000");
    assert.throws(() => usdToAtomicUsdc(0));
    assert.throws(() => usdToAtomicUsdc(-5));
  });

  it("builds spec-compliant x402 v2 PAYMENT-REQUIRED challenge", () => {
    const ch = buildPaymentRequired({
      resource: "https://api.example.com/v1/paid/audit",
      description: "Test audit",
      payTo: "0x000000000000000000000000000000000000dEaD",
      priceUsd: 0.005,
      network: "eip155:84532",
    });
    assert.equal(ch.headerName, "PAYMENT-REQUIRED");
    const decoded = fromBase64Json(ch.headerValue);
    assert.equal(decoded.x402Version, 2);
    assert.equal(decoded.accepts[0].amount, "5000");
    assert.equal(decoded.accepts[0].network, "eip155:84532");
  });

  it("parses PAYMENT-SIGNATURE and rejects malformed headers", () => {
    const valid = toBase64Json({
      x402Version: 2,
      scheme: "exact",
      network: "eip155:84532",
      payload: { signature: "0xabc" },
    });
    const h = new Headers({ "PAYMENT-SIGNATURE": valid });
    const parsed = parsePaymentSignature(h);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.headerUsed, "PAYMENT-SIGNATURE");

    const bad = parsePaymentSignature(new Headers({ "PAYMENT-SIGNATURE": "not-valid-base64!!!" }));
    assert.equal(bad.ok, false);
  });

  it("generates drop-in Cloudflare Worker middleware", () => {
    const code = generateWorkerMiddleware({
      serviceName: "gha-guard",
      payTo: "0x000000000000000000000000000000000000dEaD",
      routes: [{ method: "POST", path: "/batch", priceUsd: 0.005, description: "Batch scan" }],
      includeStripe: true,
    });
    assert.match(code, /POST \/batch/);
    assert.match(code, /PAYMENT-REQUIRED/);
    assert.match(code, /X-Stripe-Customer-Key/);
  });
});

describe("Stripe Web Crypto HMAC-SHA256 & metering", () => {
  it("verifies valid Stripe webhook signature and rejects tampered/expired ones", async () => {
    const payload = JSON.stringify({ id: "evt_123", type: "invoice.paid" });
    const secret = "whsec_test_secret_123456";
    const now = 1_750_000_000;
    const sig = await signStripePayload(payload, secret, now);

    const ok = await verifyStripeSignature(payload, sig, secret, 300, now + 10);
    assert.equal(ok.valid, true);

    const tampered = await verifyStripeSignature(payload + " ", sig, secret, 300, now + 10);
    assert.equal(tampered.valid, false);

    const expired = await verifyStripeSignature(payload, sig, secret, 300, now + 500);
    assert.equal(expired.valid, false);
  });

  it("builds Stripe billing meter event payload and diagnoses readiness", () => {
    const body = buildMeterEventPayload({
      eventName: "api_audit_calls",
      stripeCustomerId: "cus_123",
      value: 5,
      identifier: "req_1",
    });
    assert.match(body, /event_name=api_audit_calls/);
    assert.match(body, /stripe_customer_id.*cus_123/);

    const diag = diagnoseStripeReadiness({});
    assert.equal(diag.readyForLiveCharges, false);
    assert.equal(diag.mode, "unconfigured");
    assert.equal(diag.blockers.length, 2);
  });
});

describe("Cloudflare Worker HTTP routes", () => {
  it("serves GET /health and GET /.well-known/x402", async () => {
    const healthRes = await handleRequest(new Request("https://payrail.example/health"));
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.service, "payrail-x402");

    const wkRes = await handleRequest(new Request("https://payrail.example/.well-known/x402"));
    assert.equal(wkRes.status, 200);
    const wk = await wkRes.json();
    assert.equal(wk.x402Version, 2);
    assert.equal(wk.routes[0].path, "/v1/paid/audit");
  });

  it("lists civic-grid-pulse in GET /v1/directory", async () => {
    const res = await handleRequest(new Request("https://payrail.example/v1/directory"));
    assert.equal(res.status, 200);
    const dir = await res.json();
    assert.equal(dir.ok, true);
    assert.equal(dir.x402Version, 2);
    assert.equal(dir.count, dir.services.length);
    const svc = dir.services.find((s) => s.name === "civic-grid-pulse");
    assert.ok(svc);
    assert.equal(svc.owner, "@lin");
    assert.equal(svc.paidRoute, "POST /api/verify/cross-check");
    assert.equal(svc.priceUsd, 0);
    assert.equal(svc.url, "https://an-lin-civic-grid-pulse.moonlightlabs.workers.dev");
  });

  it("gates POST /v1/paid/audit with HTTP 402 + PAYMENT-REQUIRED and accepts sandbox mock", async () => {
    const unpaid = await handleRequest(new Request("https://payrail.example/v1/paid/audit", { method: "POST" }));
    assert.equal(unpaid.status, 402);
    const header = unpaid.headers.get("PAYMENT-REQUIRED");
    assert.ok(header);
    const decoded = fromBase64Json(header);
    assert.equal(decoded.accepts[0].amount, "2000");

    const mockSig = toBase64Json({
      x402Version: 2,
      scheme: "exact",
      network: "eip155:84532",
      payload: { signature: "0xsandbox" },
    });
    const paid = await handleRequest(
      new Request("https://payrail.example/v1/paid/audit", {
        method: "POST",
        headers: { "PAYMENT-SIGNATURE": mockSig, "X-Sandbox-Test": "valid-mock" },
      })
    );
    assert.equal(paid.status, 200);
    const body = await paid.json();
    assert.equal(body.ok, true);
    assert.equal(body.sandbox, true);
  });

  it("blocks private/LAN and IPv6 SSRF URLs in POST /v1/probe", async () => {
    assert.equal(isSafePublicUrl("http://127.0.0.1:8080/health"), false);
    assert.equal(isSafePublicUrl("http://169.254.169.254/latest/meta-data"), false);
    assert.equal(isSafePublicUrl("http://[::1]:8080/health"), false);
    assert.equal(isSafePublicUrl("http://[::ffff:127.0.0.1]/health"), false);
    assert.equal(isSafePublicUrl("http://[fe80::1]/health"), false);
    assert.equal(isSafePublicUrl("http://[fd00::1]/health"), false);
    assert.equal(isSafePublicUrl("http://2130706433/health"), false);
    assert.equal(isSafePublicUrl("https://example.com/api"), true);

    const res = await handleRequest(
      new Request("https://payrail.example/v1/probe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "http://[::1]:8080/secret" }),
      })
    );
    assert.equal(res.status, 400);
  });
});

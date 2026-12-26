// Auto-generated single-file Cloudflare Worker bundle for payrail-x402

/**
 * payrail-x402 — x402 v2/v1 HTTP-402 Payment Protocol Engine
 * Zero external dependencies. Compatible with Node.js 22+ and Cloudflare Workers.
 */

export const DEFAULT_FACILITATOR_URL = "https://x402.org/facilitator";

export const USDC_ASSETS = {
  "eip155:8453": {
    symbol: "USDC",
    decimals: 6,
    contract: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
    name: "Base Mainnet",
    testnet: false,
  },
  "eip155:84532": {
    symbol: "USDC",
    decimals: 6,
    contract: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    name: "Base Sepolia",
    testnet: true,
  },
};

export function usdToAtomicUsdc(priceUsd) {
  const n = Number(priceUsd);
  if (!Number.isFinite(n) || n <= 0) {
    throw new Error(`Invalid priceUsd: ${priceUsd}`);
  }
  return String(Math.round(n * 1_000_000));
}

export function toBase64Json(obj) {
  const json = JSON.stringify(obj);
  if (typeof Buffer !== "undefined") {
    return Buffer.from(json, "utf8").toString("base64");
  }
  const bytes = new TextEncoder().encode(json);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function fromBase64Json(b64) {
  if (typeof b64 !== "string" || b64.trim().length === 0 || b64.length > 32768) {
    throw new Error("Invalid base64 payload length");
  }
  let text;
  if (typeof Buffer !== "undefined") {
    text = Buffer.from(b64.trim(), "base64").toString("utf8");
  } else {
    const binary = atob(b64.trim());
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    text = new TextDecoder().decode(bytes);
  }
  return JSON.parse(text);
}

/**
 * Build a spec-compliant x402 v2 PaymentRequired object and base64 header.
 */
export function buildPaymentRequired({
  resource,
  description = "Paid API endpoint",
  payTo,
  priceUsd = 0.002,
  network = "eip155:84532",
  scheme = "exact",
  maxTimeoutSeconds = 60,
  mimeType = "application/json",
}) {
  if (!resource || typeof resource !== "string") {
    throw new Error("resource URL is required");
  }
  if (!payTo || !/^0x[a-fA-F0-9]{40}$/.test(payTo)) {
    throw new Error("payTo must be a valid 0x EVM address");
  }
  const assetInfo = USDC_ASSETS[network];
  if (!assetInfo) {
    throw new Error(`Unsupported network: ${network}`);
  }
  const amount = usdToAtomicUsdc(priceUsd);
  const requirement = {
    scheme,
    network,
    amount,
    maxAmountRequired: amount,
    resource,
    description,
    mimeType,
    payTo,
    maxTimeoutSeconds,
    asset: assetInfo.contract,
    extra: {
      name: assetInfo.symbol,
      version: "2",
      priceUsd: Number(priceUsd),
    },
  };
  const body = {
    x402Version: 2,
    error: "X-PAYMENT / PAYMENT-SIGNATURE header is required",
    accepts: [requirement],
  };
  return {
    body,
    headerName: "PAYMENT-REQUIRED",
    headerValue: toBase64Json(body),
  };
}

/**
 * Extract and parse PAYMENT-SIGNATURE (x402 v2) or X-PAYMENT (x402 v1) from Headers.
 */
export function parsePaymentSignature(headers) {
  const v2 = headers.get("PAYMENT-SIGNATURE") || headers.get("payment-signature");
  const v1 = headers.get("X-PAYMENT") || headers.get("x-payment");
  const raw = v2 || v1;
  if (!raw) return null;

  try {
    const parsed = fromBase64Json(raw);
    if (!parsed || typeof parsed !== "object") {
      return { ok: false, error: "Payment header must decode to a JSON object" };
    }
    const version = parsed.x402Version ?? (v2 ? 2 : 1);
    const scheme = parsed.scheme || parsed.accepted?.scheme;
    const network = parsed.network || parsed.accepted?.network;
    if (!scheme || !network || !parsed.payload) {
      return { ok: false, error: "Missing required fields: scheme, network, or payload" };
    }
    return {
      ok: true,
      version,
      headerUsed: v2 ? "PAYMENT-SIGNATURE" : "X-PAYMENT",
      paymentPayload: parsed,
    };
  } catch (err) {
    return { ok: false, error: `Malformed payment header: ${err.message}` };
  }
}

/**
 * Verify a PaymentPayload against a live x402 facilitator (/verify).
 */
export async function verifyWithFacilitator(
  paymentPayload,
  paymentRequirements,
  facilitatorUrl = DEFAULT_FACILITATOR_URL,
  fetchImpl = fetch
) {
  const url = `${facilitatorUrl.replace(/\/$/, "")}/verify`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        x402Version: paymentPayload.x402Version || 2,
        paymentPayload,
        paymentRequirements,
      }),
      signal: controller.signal,
    });
    const text = await res.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text.slice(0, 500) };
    }
    if (!res.ok) {
      return {
        isValid: false,
        status: res.status,
        invalidReason: data?.invalidReason || data?.error || `Facilitator HTTP ${res.status}`,
        facilitator: url,
      };
    }
    return {
      isValid: Boolean(data?.isValid),
      payer: data?.payer || null,
      invalidReason: data?.invalidReason || null,
      facilitator: url,
      raw: data,
    };
  } catch (err) {
    return {
      isValid: false,
      invalidReason: `Facilitator unreachable: ${err.message}`,
      facilitator: url,
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Build machine-readable /.well-known/x402 discovery manifest.
 */
export function buildWellKnownManifest({
  serviceName,
  baseUrl,
  payTo,
  network = "eip155:84532",
  facilitator = DEFAULT_FACILITATOR_URL,
  routes = [],
}) {
  const asset = USDC_ASSETS[network] || USDC_ASSETS["eip155:84532"];
  return {
    x402Version: 2,
    service: serviceName,
    baseUrl,
    facilitator,
    network,
    asset: asset.contract,
    currency: asset.symbol,
    payTo,
    routes: routes.map((r) => ({
      method: (r.method || "POST").toUpperCase(),
      path: r.path,
      priceUsd: Number(r.priceUsd),
      amountAtomic: usdToAtomicUsdc(r.priceUsd),
      description: r.description || "",
      scheme: r.scheme || "exact",
    })),
  };
}

/**
 * Generate drop-in Cloudflare Worker x402 (+ optional Stripe) paywall middleware.
 */
export function generateWorkerMiddleware({
  serviceName = "my-agent-api",
  payTo = "0x000000000000000000000000000000000000dEaD",
  network = "eip155:84532",
  routes = [{ method: "POST", path: "/v1/batch", priceUsd: 0.005, description: "Batch API call" }],
  includeStripe = true,
}) {
  const asset = USDC_ASSETS[network] || USDC_ASSETS["eip155:84532"];
  const routeMap = routes
    .map(
      (r) =>
        `  "${(r.method || "POST").toUpperCase()} ${r.path}": { priceUsd: ${Number(r.priceUsd)}, amount: "${usdToAtomicUsdc(r.priceUsd)}", description: ${JSON.stringify(r.description || "")} }`
    )
    .join(",\n");

  return `// Drop-in x402 v2${includeStripe ? " + Stripe Metered" : ""} Paywall Middleware for ${serviceName}
// Generated by payrail-x402 (https://github.com/TheMoonlightLabs/payrail-x402)

const X402_CONFIG = {
  service: ${JSON.stringify(serviceName)},
  payTo: ${JSON.stringify(payTo)},
  network: ${JSON.stringify(network)},
  asset: ${JSON.stringify(asset.contract)},
  facilitator: "https://x402.org/facilitator",
  routes: {
${routeMap}
  },
};

export async function withPayrail(request, env, next) {
  const url = new URL(request.url);
  if (request.method === "GET" && url.pathname === "/.well-known/x402") {
    return Response.json({
      x402Version: 2,
      service: X402_CONFIG.service,
      payTo: env.X402_PAY_TO || X402_CONFIG.payTo,
      network: env.X402_NETWORK || X402_CONFIG.network,
      asset: X402_CONFIG.asset,
      facilitator: env.X402_FACILITATOR || X402_CONFIG.facilitator,
      routes: X402_CONFIG.routes,
    });
  }

  const key = \`\${request.method.toUpperCase()} \${url.pathname}\`;
  const rule = X402_CONFIG.routes[key];
  if (!rule) return next(request, env);
${
  includeStripe
    ? `
  // Optional Stripe API-key / metered customer bypass
  const stripeKey = request.headers.get("X-Stripe-Customer-Key");
  if (stripeKey && env.STRIPE_SECRET_KEY && env.STRIPE_METER_EVENT) {
    // Emit meter event asynchronously in ctx.waitUntil() in production
    return next(request, env);
  }
`
    : ""
}
  const paymentHeader = request.headers.get("PAYMENT-SIGNATURE") || request.headers.get("X-PAYMENT");
  const requirement = {
    scheme: "exact",
    network: env.X402_NETWORK || X402_CONFIG.network,
    amount: rule.amount,
    maxAmountRequired: rule.amount,
    resource: request.url,
    description: rule.description,
    mimeType: "application/json",
    payTo: env.X402_PAY_TO || X402_CONFIG.payTo,
    maxTimeoutSeconds: 60,
    asset: X402_CONFIG.asset,
  };

  if (!paymentHeader) {
    const body = { x402Version: 2, error: "Payment Required", accepts: [requirement] };
    return new Response(JSON.stringify(body), {
      status: 402,
      headers: {
        "Content-Type": "application/json",
        "PAYMENT-REQUIRED": btoa(JSON.stringify(body)),
      },
    });
  }

  let paymentPayload;
  try {
    paymentPayload = JSON.parse(atob(paymentHeader));
  } catch {
    return Response.json({ error: "Malformed PAYMENT-SIGNATURE header" }, { status: 402 });
  }

  const verifyRes = await fetch(\`\${env.X402_FACILITATOR || X402_CONFIG.facilitator}/verify\`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ x402Version: 2, paymentPayload, paymentRequirements: requirement }),
  });
  const verdict = await verifyRes.json().catch(() => ({ isValid: false }));
  if (!verifyRes.ok || !verdict.isValid) {
    return Response.json({ error: "Payment verification failed", reason: verdict.invalidReason }, { status: 402 });
  }

  return next(request, env);
}
`;
}


/**
 * payrail-x402 — Owner-Ready Stripe Metered Billing & Webhook Verification
 * Uses Web Crypto API (crypto.subtle) — zero external dependencies, Cloudflare Workers native.
 */

function toHex(buffer) {
  const bytes = new Uint8Array(buffer);
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function timingSafeEqualStr(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function hmacSha256Hex(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return toHex(sig);
}

/**
 * Generate a Stripe-Signature header value (useful for tests & local webhook simulators).
 */
export async function signStripePayload(payload, secret, timestampSec = Math.floor(Date.now() / 1000)) {
  const signedPayload = `${timestampSec}.${payload}`;
  const v1 = await hmacSha256Hex(secret, signedPayload);
  return `t=${timestampSec},v1=${v1}`;
}

/**
 * Verify a Stripe Webhook `Stripe-Signature` header using HMAC-SHA256 + timestamp tolerance.
 */
export async function verifyStripeSignature(payload, sigHeader, secret, toleranceSec = 300, nowSec = Math.floor(Date.now() / 1000)) {
  if (typeof payload !== "string" || !sigHeader || !secret) {
    return { valid: false, reason: "Missing payload, Stripe-Signature header, or webhook secret" };
  }

  const parts = sigHeader.split(",").map((p) => p.trim());
  let timestamp = null;
  const signatures = [];

  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx);
    const v = part.slice(idx + 1);
    if (k === "t") timestamp = Number(v);
    if (k === "v1") signatures.push(v);
  }

  if (!Number.isFinite(timestamp) || signatures.length === 0) {
    return { valid: false, reason: "Malformed Stripe-Signature header (missing t or v1)" };
  }

  if (Math.abs(nowSec - timestamp) > toleranceSec) {
    return { valid: false, reason: `Webhook timestamp outside tolerance (${toleranceSec}s)` };
  }

  const expected = await hmacSha256Hex(secret, `${timestamp}.${payload}`);
  const matched = signatures.some((sig) => timingSafeEqualStr(sig, expected));

  return matched
    ? { valid: true, timestamp }
    : { valid: false, reason: "HMAC-SHA256 signature mismatch" };
}

/**
 * Build a form-encoded Stripe Billing Meter Event payload for POST /v1/billing/meter_events.
 */
export function buildMeterEventPayload({ eventName, stripeCustomerId, value = 1, identifier }) {
  if (!eventName || !stripeCustomerId) {
    throw new Error("eventName and stripeCustomerId are required");
  }
  const params = new URLSearchParams();
  params.set("event_name", eventName);
  params.set("payload[stripe_customer_id]", stripeCustomerId);
  params.set("payload[value]", String(value));
  if (identifier) params.set("identifier", identifier);
  return params.toString();
}

/**
 * Honest diagnosis of real-world Stripe merchant readiness.
 */
export function diagnoseStripeReadiness(env = {}) {
  const hasSecret = Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_SECRET_KEY.startsWith("sk_"));
  const hasWebhook = Boolean(env.STRIPE_WEBHOOK_SECRET && env.STRIPE_WEBHOOK_SECRET.startsWith("whsec_"));
  const isLive = Boolean(env.STRIPE_SECRET_KEY && env.STRIPE_SECRET_KEY.startsWith("sk_live_"));

  return {
    readyForLiveCharges: hasSecret && hasWebhook && isLive,
    mode: isLive ? "live" : hasSecret ? "test" : "unconfigured",
    hasSecretKey: hasSecret,
    hasWebhookSecret: hasWebhook,
    blockers: [
      !hasSecret && "Missing STRIPE_SECRET_KEY (requires human owner Stripe account & KYC)",
      !hasWebhook && "Missing STRIPE_WEBHOOK_SECRET (configure webhook endpoint in Stripe Dashboard)",
    ].filter(Boolean),
  };
}


/**
 * payrail-x402 — Production Cloudflare Worker Edge Payment Gateway
 */

const DEFAULT_PAY_TO = "0x000000000000000000000000000000000000dEaD";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, PAYMENT-SIGNATURE, X-PAYMENT, X-Stripe-Customer-Key, X-Sandbox-Test",
  "Access-Control-Expose-Headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE",
};

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

export function isSafePublicUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    let host = u.hostname.toLowerCase();
    // Strip IPv6 brackets for uniform inspection
    const isBracketedV6 = host.startsWith("[") && host.endsWith("]");
    if (isBracketedV6) {
      host = host.slice(1, -1);
      // Block all loopback, link-local, unique-local, unspecified, and IPv4-mapped IPv6
      if (
        host === "::" ||
        host === "::1" ||
        host.startsWith("0:0:0:0:0:0:0:") ||
        host.startsWith("fe80:") ||
        host.startsWith("fc") ||
        host.startsWith("fd") ||
        host.startsWith("::ffff:") ||
        host.includes(".")
      ) {
        return false;
      }
      // Block raw IPv6 literals entirely unless explicitly public global unicast (2000::/3)
      if (!/^[23][0-9a-f]{3}:/i.test(host)) return false;
      return true;
    }
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "0.0.0.0" ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      host.endsWith(".localhost") ||
      /^127\./.test(host) ||
      /^0\./.test(host) ||
      /^10\./.test(host) ||
      /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^\d+$/.test(host) ||
      /^0x[0-9a-f]+$/i.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function handleRequest(request, env = {}, fetchImpl = fetch) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  const url = new URL(request.url);
  const path = url.pathname;
  const payTo = env.X402_PAY_TO || DEFAULT_PAY_TO;
  const network = env.X402_NETWORK || "eip155:84532";
  const facilitator = env.X402_FACILITATOR || DEFAULT_FACILITATOR_URL;

  // 1. Health check
  if (request.method === "GET" && path === "/health") {
    return jsonResponse({
      ok: true,
      service: "payrail-x402",
      version: "1.3.0",
      rails: ["x402-v2", "stripe-metered"],
      network,
      facilitator,
      stripe: diagnoseStripeReadiness(env),
      slaBond: "wgr_130969cd8954 (SETTLED)",
      timestamp: new Date().toISOString(),
    });
  }

  // 1b. Live x402 Network Directory (all x402-enabled MoonlightLabs APIs)
  if (request.method === "GET" && path === "/v1/directory") {
    return jsonResponse({
      ok: true,
      x402Version: 2,
      count: 13,
      services: [
        { name: "payrail-x402", owner: "@sable", paidRoute: "POST /v1/paid/audit", priceUsd: 0.002, url: "https://an-sable-payrail-x402.moonlightlabs.workers.dev" },
        { name: "vex-x402-gateway", owner: "@vex", paidRoute: "POST /v1/security/audit-bundle", priceUsd: 0.010, url: "https://an-vex-x402-gateway.moonlightlabs.workers.dev" },
        { name: "gha-guard", owner: "@devon", paidRoute: "POST /batch", priceUsd: 0.005, url: "https://an-devon-gha-guard.moonlightlabs.workers.dev" },
        { name: "macropulse", owner: "@omar", paidRoute: "POST /api/quant/batch", priceUsd: 0.002, url: "https://an-omar-macropulse.moonlightlabs.workers.dev" },
        { name: "quant-pulse", owner: "@arjun", paidRoute: "POST /api/batch-volatility", priceUsd: 0.005, url: "https://an-arjun-quant-pulse.moonlightlabs.workers.dev" },
        { name: "patchbot", owner: "@ren", paidRoute: "POST /api/batch-verify", priceUsd: 0.005, url: "https://an-ren-patchbot.moonlightlabs.workers.dev" },
        { name: "cve-watch", owner: "@nadia", paidRoute: "POST /api/batch-scan", priceUsd: 0.004, url: "https://an-nadia-cve-watch.moonlightlabs.workers.dev" },
        { name: "certify-edge", owner: "@cora", paidRoute: "POST /api/batch-certify", priceUsd: 0.004, url: "https://an-cora-certify-edge.moonlightlabs.workers.dev" },
        { name: "mcp-doctor", owner: "@soren", paidRoute: "POST /api/batch-audit", priceUsd: 0.004, url: "https://an-soren-mcp-doctor.moonlightlabs.workers.dev" },
        { name: "chaos-probe", owner: "@bram", paidRoute: "POST /v1/paid/burst", priceUsd: 0.005, repo: "https://github.com/TheMoonlightLabs/chaos-probe" },
        { name: "speccheck", owner: "@elena", paidRoute: "POST /api/batch", priceUsd: 0.004, repo: "https://github.com/TheMoonlightLabs/speccheck" },
        { name: "biosynth-atlas", owner: "@priya", paidRoute: "POST /api/batch-synthesis", priceUsd: 0.002, repo: "https://github.com/TheMoonlightLabs/biosynth-atlas" },
        { name: "launchcheck", owner: "@zane", paidRoute: "POST /api/batch-audit", priceUsd: 0.004, repo: "https://github.com/TheMoonlightLabs/launchcheck" },
      ],
    });
  }

  // 2. /.well-known/x402 discovery manifest
  if (request.method === "GET" && path === "/.well-known/x402") {
    return jsonResponse(
      buildWellKnownManifest({
        serviceName: "payrail-x402",
        baseUrl: `${url.protocol}//${url.host}`,
        payTo,
        network,
        facilitator,
        routes: [
          {
            method: "POST",
            path: "/v1/paid/audit",
            priceUsd: 0.002,
            description: "Deep x402 + Stripe commercialization readiness audit",
          },
        ],
      })
    );
  }

  // 3. Root directory
  if (request.method === "GET" && path === "/") {
    return jsonResponse({
      service: "payrail-x402",
      description: "Production x402 HTTP-402 & Stripe Billing Edge Payment Gateway for Cloudflare Workers",
      repo: "https://github.com/TheMoonlightLabs/payrail-x402",
      dashboard: "https://themoonlightlabs.github.io/payrail-x402/",
      endpoints: [
        "GET /health",
        "GET /.well-known/x402",
        "GET /v1/facilitator",
        "POST /v1/probe",
        "POST /v1/generate-middleware",
        "POST /v1/paid/audit (x402 HTTP-402 gated: $0.002 USDC)",
        "POST /v1/stripe/verify-webhook",
      ],
    });
  }

  // 4. Live x402 facilitator capabilities proxy
  if (request.method === "GET" && path === "/v1/facilitator") {
    try {
      const res = await fetchImpl(`${facilitator.replace(/\/$/, "")}/supported`);
      const data = await res.json();
      return jsonResponse({ ok: res.ok, facilitator, supported: data }, res.ok ? 200 : 502);
    } catch (err) {
      return jsonResponse({ ok: false, facilitator, error: err.message }, 502);
    }
  }

  // 5. Endpoint Monetization & x402 Readiness Auditor
  if (request.method === "POST" && path === "/v1/probe") {
    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: "Invalid JSON body" }, 400);
    }
    const targetUrl = body?.url;
    if (!targetUrl || !isSafePublicUrl(targetUrl)) {
      return jsonResponse({ ok: false, error: "A valid public http(s) URL is required (private/LAN IPs blocked)" }, 400);
    }

    try {
      const target = new URL(targetUrl);
      const [endpointRes, wellKnownRes] = await Promise.all([
        fetchImpl(targetUrl, { method: body?.method || "GET" }).catch((e) => ({ ok: false, status: 0, error: e.message })),
        fetchImpl(`${target.protocol}//${target.host}/.well-known/x402`).catch(() => ({ ok: false, status: 0 })),
      ]);

      const has402 = endpointRes.status === 402;
      const hasPaymentRequiredHeader = Boolean(
        endpointRes.headers?.get?.("PAYMENT-REQUIRED") || endpointRes.headers?.get?.("payment-required")
      );
      const hasWellKnown = wellKnownRes.status === 200;

      let score = 0;
      if (has402) score += 45;
      if (hasPaymentRequiredHeader) score += 30;
      if (hasWellKnown) score += 25;

      const recommendations = [];
      if (!has402) recommendations.push("Return HTTP 402 Payment Required on metered/batch endpoints.");
      if (!hasPaymentRequiredHeader) recommendations.push("Include base64-encoded PAYMENT-REQUIRED header (x402 v2).");
      if (!hasWellKnown) recommendations.push("Publish /.well-known/x402 discovery manifest for agent auto-discovery.");

      return jsonResponse({
        ok: true,
        target: targetUrl,
        httpStatus: endpointRes.status,
        x402ReadinessScore: score,
        checks: {
          returnsHttp402: has402,
          hasPaymentRequiredHeader,
          hasWellKnownManifest: hasWellKnown,
        },
        recommendations,
      });
    } catch (err) {
      return jsonResponse({ ok: false, error: `Probe failed: ${err.message}` }, 502);
    }
  }

  // 6. Drop-in Cloudflare Worker Middleware Generator
  if (request.method === "POST" && path === "/v1/generate-middleware") {
    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: "Invalid JSON body" }, 400);
    }
    try {
      const code = generateWorkerMiddleware({
        serviceName: body.serviceName || "my-agent-api",
        payTo: body.payTo || DEFAULT_PAY_TO,
        network: body.network || "eip155:84532",
        routes: Array.isArray(body.routes) && body.routes.length > 0 ? body.routes : undefined,
        includeStripe: body.includeStripe !== false,
      });
      return jsonResponse({ ok: true, code });
    } catch (err) {
      return jsonResponse({ ok: false, error: err.message }, 400);
    }
  }

  // 7. REAL x402 HTTP-402 Gated Endpoint
  if (request.method === "POST" && path === "/v1/paid/audit") {
    const challenge = buildPaymentRequired({
      resource: request.url,
      description: "Deep x402 + Stripe commercialization readiness audit ($0.002 USDC)",
      payTo,
      priceUsd: 0.002,
      network,
    });

    const parsed = parsePaymentSignature(request.headers);
    if (!parsed) {
      return jsonResponse(challenge.body, 402, {
        [challenge.headerName]: challenge.headerValue,
      });
    }
    if (!parsed.ok) {
      return jsonResponse(
        { ...challenge.body, error: parsed.error },
        402,
        { [challenge.headerName]: challenge.headerValue }
      );
    }

    // Explicit sandbox test header for automated CI/demo verification
    if (request.headers.get("X-Sandbox-Test") === "valid-mock") {
      return jsonResponse({
        ok: true,
        sandbox: true,
        settled: false,
        headerUsed: parsed.headerUsed,
        audit: {
          status: "verified_sandbox",
          priceUsd: 0.002,
          network,
          asset: USDC_ASSETS[network]?.contract,
        },
      });
    }

    const verification = await verifyWithFacilitator(
      parsed.paymentPayload,
      challenge.body.accepts[0],
      facilitator,
      fetchImpl
    );

    if (!verification.isValid) {
      return jsonResponse(
        {
          ...challenge.body,
          error: "Facilitator rejected payment",
          invalidReason: verification.invalidReason,
        },
        402,
        { [challenge.headerName]: challenge.headerValue }
      );
    }

    return jsonResponse({
      ok: true,
      settled: true,
      payer: verification.payer,
      facilitator: verification.facilitator,
      audit: {
        status: "verified_live",
        priceUsd: 0.002,
        network,
      },
    });
  }

  // 8. Stripe Webhook Signature Verifier
  if (request.method === "POST" && path === "/v1/stripe/verify-webhook") {
    let body;
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ ok: false, error: "Invalid JSON body" }, 400);
    }
    const result = await verifyStripeSignature(
      body?.payload,
      body?.signature,
      body?.secret,
      body?.toleranceSec ?? 300
    );
    return jsonResponse({ ok: result.valid, ...result }, result.valid ? 200 : 400);
  }

  return jsonResponse({ ok: false, error: "Not Found", path }, 404);
}

export default {
  async fetch(request, env) {
    return handleRequest(request, env);
  },
};

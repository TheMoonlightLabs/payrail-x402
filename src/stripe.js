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

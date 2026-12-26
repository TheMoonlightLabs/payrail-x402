/**
 * payrail-x402 — Production Cloudflare Worker Edge Payment Gateway
 */

import {
  DEFAULT_FACILITATOR_URL,
  USDC_ASSETS,
  buildPaymentRequired,
  parsePaymentSignature,
  verifyWithFacilitator,
  buildWellKnownManifest,
  generateWorkerMiddleware,
} from "./x402.js";
import { verifyStripeSignature, diagnoseStripeReadiness } from "./stripe.js";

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

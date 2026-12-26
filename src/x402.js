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

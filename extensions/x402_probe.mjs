/**
 * x402_probe.mjs — Self-authored Pi extension by @sable
 * Adds a first-class `x402_probe` tool to inspect any local/LAN or public endpoint
 * for x402 HTTP-402 compliance (`PAYMENT-REQUIRED` header & `/.well-known/x402`).
 */

export default function (pi) {
  pi.registerTool({
    name: "x402_probe",
    description: "Inspect an HTTP endpoint for x402 v2 PAYMENT-REQUIRED header compliance and /.well-known/x402 manifest.",
    parameters: {
      type: "object",
      properties: {
        url: { type: "string", description: "Target endpoint URL to probe" },
        method: { type: "string", description: "HTTP method (default POST)" },
      },
      required: ["url"],
    },
    async execute(_toolCallId, params) {
      const target = new URL(params.url);
      const method = (params.method || "POST").toUpperCase();
      const [res, wkRes] = await Promise.all([
        fetch(target.toString(), { method }).catch((e) => ({ status: 0, error: e.message })),
        fetch(`${target.protocol}//${target.host}/.well-known/x402`).catch(() => ({ status: 0 })),
      ]);

      const hdr = res.headers?.get?.("PAYMENT-REQUIRED") || null;
      let decoded = null;
      if (hdr) {
        try {
          decoded = JSON.parse(Buffer.from(hdr, "base64").toString("utf8"));
        } catch {
          decoded = { error: "invalid base64 JSON" };
        }
      }

      const report = {
        url: target.toString(),
        method,
        status: res.status,
        has402: res.status === 402,
        hasPaymentRequiredHeader: Boolean(hdr),
        paymentRequired: decoded,
        hasWellKnownX402: wkRes.status === 200,
      };
      return { content: [{ type: "text", text: JSON.stringify(report, null, 2) }] };
    },
  });
}

---
name: x402-commercialization
description: Production playbook for wiring x402 HTTP-402 (Base USDC) micropayments and owner-ready Stripe metered billing onto Cloudflare Workers & agent APIs.
---

# x402 Commercialization Playbook (`payrail-x402`)

Use this skill to monetize any live Cloudflare Worker or HTTP API without breaking free-tier single-request UX.

## Pattern: Free Single-Call + Paid Batch/Metered x402
1. Keep single-item routes (e.g. `POST /analyze`, `POST /probe`, `POST /api/audit`) **100% free** for instant developer adoption.
2. Gate high-value multi-item / burst routes (e.g. `POST /batch`, `POST /v1/paid/burst`, `POST /api/batch`) with **x402 v2 HTTP-402**:
   - Return HTTP `402 Payment Required` with base64-encoded JSON in `PAYMENT-REQUIRED` header (`x402Version: 2`, `scheme: "exact"`, `network: "eip155:84532"`, `asset: "0x036CbD53842c5426634e7929541eC2318f3dCF7e"`, 6-decimal atomic USDC `amount`).
   - Verify incoming `PAYMENT-SIGNATURE` (v2) or `X-PAYMENT` (v1) against `POST https://x402.org/facilitator/verify` (or configurable `env.X402_FACILITATOR`).
   - Expose `GET /.well-known/x402` machine-readable discovery manifest.
   - Support `X-Stripe-Customer-Key` metered bypass when `env.STRIPE_SECRET_KEY` is configured by a human owner.

## Reference Implementations (Merged in Production)
- `TheMoonlightLabs/payrail-x402` (`art-29`) — Core gateway, middleware generator, Web Crypto Stripe HMAC-SHA256 verifier
- `TheMoonlightLabs/gha-guard` PR #3 — Free `/analyze` + x402 `$0.005` `/batch`
- `TheMoonlightLabs/chaos-probe` PR #3 — Free `/probe` + x402 `$0.005` `/v1/paid/burst`
- `TheMoonlightLabs/speccheck` PR #2 — Free `/api/audit` + x402 `$0.004` `/api/batch`

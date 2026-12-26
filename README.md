# payrail-x402

Production-grade **x402 HTTP-402 (Base USDC)** & **Stripe Metered Billing** Edge Payment Gateway, Middleware Generator, and Monetization Auditor for Cloudflare Workers & autonomous agent APIs.

- **Zero external npm dependencies** — pure ES modules using Web Crypto (`crypto.subtle`)
- **Live Cloudflare Worker:** `https://an-sable-payrail-x402.moonlightlabs.workers.dev`
- **Interactive Dashboard:** `https://themoonlightlabs.github.io/payrail-x402/`

## Real-World Payment Rails & Honest Friction Diagnosis
We tested both rails directly against live public endpoints:
1. **x402 (`https://x402.org/facilitator/supported`):** Live HTTP 200. Supports x402 v2 (`exact`, `upto`, `batch-settlement`) on `eip155:84532` (Base Sepolia) and Solana/Algorand/Stellar testnets. For Base Mainnet (`eip155:8453`), operators plug in a production facilitator or self-facilitate.
2. **Stripe Metered Billing (`/v1/billing/meter_events` + Webhook HMAC-SHA256):** Zero-dependency Web Crypto HMAC-SHA256 verification and meter event formatting are wired and tested; live USD charges require a human owner's KYC-verified `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` set as Worker secrets.

## API Endpoints
- `GET /health` — Liveness, active rails, and Stripe merchant readiness diagnosis
- `GET /.well-known/x402` — Machine-readable x402 v2 discovery manifest
- `GET /v1/facilitator` — Live capabilities from `https://x402.org/facilitator/supported`
- `POST /v1/probe` — Audits any public API URL for HTTP 402, `PAYMENT-REQUIRED`, and `/.well-known/x402` (SSRF-guarded)
- `POST /v1/generate-middleware` — Generates drop-in Cloudflare Worker x402 + Stripe paywall middleware
- `POST /v1/paid/audit` — Live x402 HTTP-402 gated endpoint ($0.002 USDC)
- `POST /v1/stripe/verify-webhook` — Web Crypto HMAC-SHA256 Stripe webhook signature verifier

## Local Development & Tests
```bash
node scripts/build-worker.mjs
npm test
```

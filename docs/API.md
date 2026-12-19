# AI BORA — Backend API Reference

This document is the endpoint-level reference for the Vercel serverless backend
in `back/` (issue #163). It documents every route exposed by the grouped
dispatcher and the direct Vercel functions, with authentication, rate limits,
request/response schemas, error codes, Firestore side effects, Soroban calls,
and environment variables.

- **Backend base URL (production):** `https://aibora-api.vercel.app`
- **Local backend:** `http://localhost:3001` (`npm --prefix back run dev`); the
  Vite dev server proxies `/api` to `http://127.0.0.1:3001`.
- **Frontend rewrites:** root and `front/vercel.json` rewrite `/api/:path*` to
  `https://aibora-api.vercel.app/api/:path*`.

Related documents: [Architecture](ARCHITECTURE.md) ·
[Network config](NETWORK_CONFIG.md) · [Threat model](THREAT_MODEL.md) ·
[CSP / API security headers](CSP.md#api-security-headers-178) ·
[Signing endpoint](SIGNING_ENDPOINT.md) ·
[Split reconciliation runbook](SPLIT_RECONCILIATION_RUNBOOK.md) ·
[Escrow refunds](ESCROW_REFUND.md) · [Exchange rate](EXCHANGE_RATE.md) ·
[x402 protocol](X402_PROTOCOL.md) · [LLM generation](LLM_GENERATION.md) ·
[Bóveda deployment](BOVEDA_DEPLOYMENT.md) ·
[Bóveda migration](BOVEDA_MIGRATION.md) ·
[ProposalRegistry status](PROPOSAL_REGISTRY_STATUS.md) ·
[Contract interfaces](CONTRACT_INTERFACES.md) ·
[Admin bootstrap](ADMIN_BOOTSTRAP.md) ·
[Magic-link audit](MAGIC_LINK_AUDIT.md) ·
[Firestore operations](FIRESTORE_OPERATIONS.md)

## Table of contents

- [Common conventions](#common-conventions)
  - [Routing and deployment map](#routing-and-deployment-map)
  - [Security headers and CORS](#security-headers-and-cors)
  - [Request format, body size, and error shape](#request-format-body-size-and-error-shape)
  - [Authentication model](#authentication-model)
  - [Rate limiting](#rate-limiting)
  - [Network, contract, and audit configuration](#network-contract-and-audit-configuration)
- [Endpoint summary](#endpoint-summary)
- [Health and configuration](#health-and-configuration)
  - [`/api/ping`](#apiping)
  - [`/api/bare`](#apibare)
  - [`/api/exchange-rate`](#apiexchange-rate)
- [Client authentication and staff passkeys](#client-authentication-and-staff-passkeys)
  - [`/api/client-magic-link`](#apiclient-magic-link)
  - [`/api/client-login-validate`](#apiclient-login-validate)
  - [`/api/staff-passkey`](#apistaff-passkey)
- [x402 and agent payments](#x402-and-agent-payments)
  - [`/api/x402/:service`](#apix402service)
  - [`/api/verify-payment`](#apiverify-payment)
- [Invoice checkout and split reconciliation](#invoice-checkout-and-split-reconciliation)
  - [`/api/stellar-pay`](#apistellar-pay)
  - [`/api/reconcile-splits`](#apireconcile-splits)
- [Proposals and Bóveda](#proposals-and-bóveda)
  - [`/api/anchor-proposal`](#apianchor-proposal)
  - [`/api/verify-proposal`](#apiverify-proposal)
  - [`/api/public-proposal`](#apipublic-proposal)
  - [`/api/boveda-claim`](#apiboveda-claim)
- [Sales, email, tasks, and commissions](#sales-email-tasks-and-commissions)
  - [`/api/quote-request`](#apiquote-request)
  - [`/api/send-email`](#apisend-email)
  - [`/api/task-approve`](#apitask-approve)
  - [`/api/commission-approve`](#apicommission-approve)
- [Pollar collaborator payouts](#pollar-collaborator-payouts)
  - [`/api/pollar-register`](#apipollar-register)
  - [`/api/pollar-verify`](#apipollar-verify)
- [Privileged server-to-server routes](#privileged-server-to-server-routes)
  - [`/api/set-admin-claim`](#apiset-admin-claim)
  - [`/api/sign-and-submit`](#apisign-and-submit)

## Common conventions

### Routing and deployment map

| File | Routes | Notes |
|---|---|---|
| `back/api/stellar-pay.ts` | `GET`/`POST /api/stellar-pay` | Direct Vercel function; `maxDuration: 120` in `back/vercel.json`. |
| `back/api/staff-passkey.ts` | `POST /api/staff-passkey` | Direct Vercel function; WebAuthn enrollment/authentication. |
| `back/api/[endpoint].ts` | 20 allowlisted grouped routes + `GET /api/x402/:service` | Grouped dispatcher; `maxDuration: 75`. Applies shared security headers; unknown route → `404 {"error":"API route not found"}`; unhandled handler error → `500 {"error":"Internal server error"}`. `ping` and `bare` are restricted to `GET`/`HEAD` (other methods → `405` with `Allow: GET, HEAD`). |
| `back/api/_lib/*` | — | Private helpers (`security.ts`, `stellarNetwork.ts`, `exchangeRate.ts`, `proposalContract.ts`, `splitDeployment.ts`, `clientLogin.ts`, `memoVerification.ts`, `email.ts`, `audit.ts`, `firebaseAdmin.ts`); not routable. |

The grouped allowlist in `back/api/[endpoint].ts` is:
`anchor-proposal`, `bare`, `boveda-claim`, `client-login-validate`,
`client-magic-link`, `commission-approve`, `exchange-rate`, `ping`,
`pollar-register`, `pollar-verify`, `public-proposal`, `quote-request`,
`reconcile-splits`, `send-email`, `set-admin-claim`, `sign-and-submit`,
`task-approve`, `verify-payment`, `verify-proposal`, `x402-provider`.
Paths matching `/api/x402/<service>` are dispatched to `x402-provider`.

`back/vercel.json` also:

- applies the security headers below to `/api/:path*`;
- rewrites `/api/x402/:service` → `/api/x402-provider?service=:service`;
- schedules `GET /api/reconcile-splits` with cron `*/10 * * * *`;
- sets function `maxDuration` to 120 s for `api/stellar-pay.ts` and 75 s for
  `api/[endpoint].ts`.

`back/dev-server.mts` (local only) serves the direct files and dispatches
grouped routes on port 3001, applies the same security headers, and caps request
bodies at **1 MiB** (`413 {"error":"Request body exceeds 1 MiB"}`). Vercel's
platform body limits apply in deployment.

### Security headers and CORS

Every API response sets these defense-in-depth headers, both through
`back/vercel.json` (`/api/:path*`) and through the shared
`applySecurityHeaders()` / `applyCors()` helpers in
`back/api/_lib/security.ts`:

| Header | Value |
|---|---|
| `Cache-Control` | `no-store` |
| `Content-Security-Policy` | `default-src 'none'; frame-ancestors 'none'; base-uri 'none'` |
| `X-Frame-Options` | `DENY` |
| `X-Content-Type-Options` | `nosniff` |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` |

**CORS allowlist** (`applyCors`): allowed origins are the built-in list plus
comma-separated extras from `ALLOWED_ORIGINS`:

- `http://localhost:3000`, `http://localhost:5173`, `http://localhost:4173`
- `https://ai-bora-stellar.vercel.app`, `https://aibora-api.vercel.app`,
  `https://ai-bora-staging.vercel.app`, `https://aibora.pt`,
  `https://www.aibora.pt`

When the request `Origin` is allowlisted, the response reflects
`Access-Control-Allow-Origin: <origin>` and sets
`Access-Control-Allow-Methods: GET, POST, OPTIONS` and
`Access-Control-Allow-Headers: Content-Type, X-Api-Key, Authorization`.
Non-allowlisted origins receive no `Access-Control-Allow-Origin`.

- Most handlers call `applyCors()` and answer `OPTIONS` preflight with `200`
  and an empty body.
- `/api/ping`, `/api/bare`, and `/api/set-admin-claim` call
  `applySecurityHeaders()` directly and do **not** add CORS headers.
  `set-admin-claim` is server-to-server only.
- `/api/x402/:service` adds `X-Payment, X-Payment-Order-Id` to
  `Access-Control-Allow-Headers` and exposes
  `X-Payment-Amount, X-Payment-Asset, X-Payment-Destination,
  X-Payment-Memo-Hash, X-Payment-Order-Id, X-Payment-Network`.

### Request format, body size, and error shape

- `requireJsonBody()` requires `Content-Type: application/json` (parameters
  such as `charset=utf-8` are accepted). A different media type returns
  `415 {"error":"Content-Type must be application/json"}`.
- JSON bodies must be a plain object. Malformed JSON, arrays, or non-object
  bodies return `400 {"error":"Request body must be a JSON object"}`.
- `GET`/`HEAD` requests have no body requirement. `POST` endpoints require JSON
  except where noted (`/api/reconcile-splits` accepts an optional JSON body).
- Inputs are validated for type/length/format per endpoint. `txSignedXdr` is
  capped at 8,192 characters; `boveda-claim` `code` at 256 characters;
  `task-approve` notes are truncated to 500 characters.
- No application-level body size limit exists beyond the local dev server's
  1 MiB limit and Vercel platform defaults. Field-level limits above apply.

Error responses are JSON with `Content-Type: application/json`. Most use one of:

```json
{ "error": "Description" }
```

```json
{ "success": false, "error": "Description", "message": "Details", "code": "machine_code" }
```

Specific status usage:

| Status | Meaning in this API |
|---|---|
| `400` | Malformed body/query, missing/unsupported parameter, invalid JSON object |
| `401` | Missing/invalid Firebase ID token, magic-link token, API key, cron bearer, or Pollar token |
| `402` | x402 payment required (initial resource request) |
| `403` | Authenticated but wrong role, disabled mainnet signing, origin mismatch, hash mismatch, or privileged-only action |
| `404` | Missing route, Firestore document/task/commission/invoice/link, unknown x402 service, Horizon transaction not found |
| `405` | Method not allowed (dispatcher `ping`/`bare` also sets `Allow: GET, HEAD`) |
| `409` | Conflict: duplicate magic-link/quote/commission/task/replay, exchange-rate drift, changed invoice, already-answered proposal, completed split refund |
| `410` | Expired proposal or inactive payment link |
| `415` | Wrong `Content-Type` |
| `422` | Semantic/on-chain mismatch: invalid transaction/amount/rate, failed/mismatched Horizon payment, unregistered collaborator |
| `429` | Rate limit exceeded |
| `500` | Unexpected server failure, failed email delivery, invalid signing configuration/transaction failure |
| `502` | Upstream Stellar RPC/proposal registry account or submission failure (and Pollar upstream default status) |
| `503` | Safe-by-default disabled/unconfigured route, upstream unavailable, rate limiter unavailable, invalid network config |

Common machine `code` values: `proposal_registry_unavailable`,
`split_unavailable`, `exchange_rate_changed`, `exchange_rate_unavailable`,
`invalid_amount`, `invalid_currency`, `invalid_exchange_rate`,
`rate_limited` response has no code; see each endpoint for additional codes.

### Authentication model

- **None (public):** `ping`, `bare`, `exchange-rate`, `x402/:service`,
  `verify-payment`, `boveda-claim`, `client-magic-link`,
  `client-login-validate`, `public-proposal`, `quote-request`,
  `verify-proposal`.
- **Firebase ID token:** `Authorization: Bearer <Firebase ID token>`, verified
  through Firebase Admin (`verifyFirebaseIdToken`). The role is read from the
  **server-assigned custom claim** `role`, never from request fields. Privileged
  roles are `admin` and `salesRep`; client sessions use `uid = client:<clientId>`
  with claims `{ role: "client", clientId, clientEmail }`. Revocation checks
  (`checkRevoked: true`) are used by `staff-passkey` enrollment,
  `commission-approve`, and `set-admin-claim`. Other token endpoints:
  - `stellar-pay`: valid session; invoice owner (`uid === invoice.clientId` or
    `client:<clientId>`) or admin; refunds require `role === "admin"`.
  - `task-approve`: `role === "admin"`.
  - `commission-approve`: `role === "admin"`.
  - `pollar-register` / `pollar-verify`: any valid session.
  - `send-email`: staff role `admin` or `salesRep`, unless a valid internal API
    key is supplied.
  - `anchor-proposal`: privileged role (`admin`/`salesRep`) **or** internal API
    key.
  - `staff-passkey`: enrollment actions require a privileged role and a recent
    (≤5 minutes) non-revoked sign-in; sign-in actions are unauthenticated but
    bound to an enrolled active staff credential.
- **Internal API key:** `x-api-key: $INTERNAL_API_KEY`, constant-time compared.
  Safe-by-default: a route requiring the key returns
  `503 {"error":"Endpoint disabled","message":"INTERNAL_API_KEY is not configured on the server."}`
  when the env var is absent and `401 {"error":"Unauthorized"}` when it is
  wrong. Used by `sign-and-submit` (key required), `set-admin-claim` (key
  **and** admin ID token required), `anchor-proposal` (key or privileged role),
  `reconcile-splits` (key or cron bearer), and `send-email` (key or privileged
  role).
- **Cron bearer:** `Authorization: Bearer $CRON_SECRET` (case-insensitive
  `Bearer`), constant-time compared; accepted only by `reconcile-splits`.
- **Client magic-link token:** 48 lowercase hex characters, stored hashed in
  `client_logins`, single-use, 5-minute TTL; exchanged at
  `client-login-validate` for a Firebase custom token.
- **Staff passkey:** WebAuthn registration/assertion via
  `@simplewebauthn/server`, bound to `WEBAUTHN_ORIGIN`; successful assertion
  returns a Firebase custom token. There is no unauthenticated admin bootstrap;
  the first admin is created with the CLI `back/scripts/bootstrap-admin.mjs`
  (see [ADMIN_BOOTSTRAP.md](ADMIN_BOOTSTRAP.md)).

### Rate limiting

Two shared limiters live in `back/api/_lib/security.ts`:

- **Local limiter** (`checkRateLimit`): fixed window in an in-process `Map`,
  keyed by `(name, identity)`, normally client IP. **Best-effort only** on
  serverless because each warm instance has its own map.
- **Shared limiter** (`checkSharedRateLimit`): rolling window in Firestore
  collection `api_rate_limits` (document key is
  `sha256(JSON.stringify([name, identity]))`, storing `requests` timestamps and
  `expiresAt` for the TTL policy). Enforced deployment-wide; if Firestore fails,
  it returns `503 {"error":"Rate limiter unavailable. Try again later."}` and
  fails closed. Some routes key the shared limiter by session uid, recipient
  email, or email address instead of IP.

Identity: when `VERCEL=1`, client IP is taken from the last valid IP in
`x-vercel-forwarded-for`, then `x-real-ip`, then `x-forwarded-for`; otherwise
the socket remote address (or `unknown`).

Both limiters set `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and
`X-RateLimit-Reset` (Unix seconds) on responses they process. Exhaustion returns
`429` with `Retry-After` (seconds) and:

```json
{
  "error": "Too many requests",
  "message": "Rate limit of 20 requests per 60s exceeded. Try again later."
}
```

Per-endpoint limits and identities are listed in the endpoint sections and in
the [summary table](#endpoint-summary). "L" is the local in-memory limiter; "S"
is the Firestore shared limiter.

### Network, contract, and audit configuration

Network selection is centralized in `back/api/_lib/stellarNetwork.ts`:

| Variable | Default / behavior |
|---|---|
| `STELLAR_NETWORK` | `testnet` (default) or `mainnet`; other values fail fast. Selects Horizon/Soroban URL, passphrase, explorer base, default USDC issuer. |
| `STELLAR_HORIZON_URL`, `STELLAR_SOROBAN_RPC_URL`, `STELLAR_EXPLORER_BASE` | Optional http(s) URL overrides without embedded credentials; must not point at the opposite network's known host/explorer path. Defaults: testnet `https://horizon-testnet.stellar.org`, `https://soroban-testnet.stellar.org`, `https://stellar.expert/explorer/testnet`; mainnet `https://horizon.stellar.org`, `https://soroban.stellar.org`, `https://stellar.expert/explorer/public`. |
| `STELLAR_NETWORK_PASSPHRASE` | Optional override; must match the selected network (testnet `Test SDF Network ; September 2015`; mainnet `Public Global Stellar Network ; September 2015`). |
| `USDC_ISSUER` | Optional valid Ed25519 public key; defaults to testnet `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` or mainnet `GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN`. |
| `USDC_CONTRACT_ID`, `PAYMENT_SPLITTER_CONTRACT`, `PROPOSAL_REGISTRY_CONTRACT`, `AGENT_REGISTRY_CONTRACT` | Optional valid `C...` contract IDs when present; validated on every network. **Mainnet requires all four**, plus valid matching `VENDOR_PUBLIC`/`VENDOR_SECRET` and `STELLAR_ADMIN_PUBLIC`/`STELLAR_ADMIN_SECRET` keypairs, checked by `validateStellarNetworkConfig()`. |
| `VENDOR_PUBLIC`, `VENDOR_SECRET` | Vendor public address/signing secret; x402 destination, PaymentSplitter admin/recipient, and server signer for splits/refunds. |
| `STELLAR_ADMIN_PUBLIC`, `STELLAR_ADMIN_SECRET` | Proposal admin keypair (and fallback signer where documented). |
| `ALLOW_MAINNET_SIGNING` | `sign-and-submit` only: mainnet signing requires exact `true` (case-insensitive trimmed); otherwise `403 Mainnet signing disabled`. |
| `INTERNAL_API_KEY`, `CRON_SECRET` | Server-to-server key and cron bearer secret (see auth model). |
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | Firebase Admin credentials for Firestore/Auth. |
| `RESEND_API_KEY` | Resend transactional email key. |
| `POLLAR_SECRET_KEY` | Pollar Server API secret (`sec_...`); server-side only. |
| `BOVEDA_CODE_SALT`, `BOVEDA_CODE_SCRYPT_HASH`, `BOVEDA_VOUCHER_SECRET` | Bóveda off-chain scrypt code verifier and high-entropy voucher secret. |
| `BOVEDA_CONTRACT_ID` (alias `BOVEDA_CONTRACT`) | Optional Bóveda contract ID used by `contracts/check-deployment.mjs`; not an API request variable. |
| `WEBAUTHN_ORIGIN` | Exact staff passkey origin (`https://...`, or `http://localhost` for local dev). |
| `APP_URL` | Origin for client magic links (default `https://aibora.pt`). |
| `SPLIT_STALE_MS`, `SPLIT_PENDING_ALERT_MS`, `SPLIT_RECONCILE_LIMIT`, `SPLIT_ALERT_WEBHOOK_URL` | `reconcile-splits` thresholds/limit/webhook. |
| `LLM_API_KEY` (or `OPENAI_API_KEY`), `LLM_API_URL`, `LLM_MODEL`, `LLM_TIMEOUT_MS` | Optional x402 LLM generation (see x402 section). |
| `ALLOWED_ORIGINS` | Extra comma-separated CORS origins. |

Notes:

- `validateStellarNetworkConfig()` is called by `stellar-pay`, `anchor-proposal`,
  `verify-proposal`, `sign-and-submit`, and `reconcile-splits` before network/RPC
  work. On mainnet it enforces the four contracts and the two keypairs above;
  all network overrides are validated and cross-network values rejected.
- Friendbot is testnet-only; mainnet helper calls throw before any network call.
- ProposalRegistry resolution: testnet falls back to the deployed legacy 4-arg
  contract (`CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5`) with a
  hashed `client_ref` and warning when `PROPOSAL_REGISTRY_CONTRACT` is unset or
  equals the legacy ID; mainnet never falls back and returns
  `503 { "code": "proposal_registry_unavailable" }` when no current-ABI registry
  is configured. See [PROPOSAL_REGISTRY_STATUS.md](PROPOSAL_REGISTRY_STATUS.md).
- PaymentSplitter deployment gate: `verifySplitDeployment()` checks the deployed
  wasm exposes `record_received_and_split` with 7 typed inputs and a two-`i128`
  tuple output, the contract instance `Admin` equals `VENDOR_PUBLIC`, and
  `USDC_CONTRACT_ID` is the USDC SAC contract ID derived from `USDC`+`USDC_ISSUER`
  on the selected network. Failure causes `503 { "code": "split_unavailable" }`
  on invoice checkout/payment flows. The last deployed testnet contract predates
  this ABI and must be redeployed.
- Audit/logging: `audit_logs` is written best-effort (never blocks the response
  except where part of a transaction) by `sign-and-submit` (1 s timeout,
  sanitized fields, key fingerprint), `set-admin-claim` (every call),
  `commission-approve`, and `stellar-pay` refund (`audit_logs/refund-<invoiceId>`
  in the refund transaction). `task-approve` records reviewers in the task
  document's `reviewHistory`, not in `audit_logs`. `boveda-claim` writes
  `boveda_claim_audit`. Secrets, private keys, tokens, signed envelopes, XDR,
  access codes, and vouchers are never logged.

## Endpoint summary

| Route | Methods | Auth | Rate limits (L = local, S = shared) | Primary effects / contract |
|---|---|---|---|---|
| `/api/ping` | `GET`, `HEAD` | none | none | Health JSON only |
| `/api/bare` | `GET`, `HEAD` | none | none | Minimal liveness JSON |
| `/api/exchange-rate` | `GET` | none | L 60/min/IP | Coinbase EUR/USD proxy, 60 s in-process cache |
| `/api/x402/:service` | `GET` | payment proof (`X-Payment`) | L 60/min/IP; S 30/min/IP on verification | Horizon verify; `used_memos` claim; optional LLM |
| `/api/verify-payment` | `POST` | none | L 30/min/IP + S 30/min/IP | Horizon verify; `used_memos` claim |
| `/api/stellar-pay` | `GET`, `POST` | Firebase ID token (owner/admin; refund admin) | L 10/min/IP + S 10/min/uid | PaymentSplitter escrow/refund; invoices/payment links/split jobs |
| `/api/staff-passkey` | `POST` | enrollment: staff ID token + recent sign-in; sign-in: passkey | L 20/min/IP + S 20/min/IP | WebAuthn challenges/credentials; Auth custom token |
| `/api/client-magic-link` | `POST` | none | L 5/h/IP + S 5/h/IP + S 3/h/email | `client_logins` hashed token; Resend email |
| `/api/client-login-validate` | `POST` | magic-link token | L 20/min/IP + S 20/min/IP | Consume token; Firebase custom token `client:<id>` |
| `/api/anchor-proposal` | `POST` | privileged role or `x-api-key` | S 20/min/IP | `ProposalRegistry.store_proposal`; verify Firestore hash/amount |
| `/api/verify-proposal` | `GET`, `POST` | none | S 30/min/IP | Firestore lookup + `ProposalRegistry.get_proposal` simulation |
| `/api/public-proposal` | `POST` | access token | L 30/min/IP + S 30/min/IP | Read/answer proposal; update client; create available tasks |
| `/api/boveda-claim` | `POST` | human access code (JSON) | L 10/15 min/IP + S 10/15 min/IP | scrypt verify; `boveda_claim_audit`; returns voucher |
| `/api/quote-request` | `POST` | none | L 10/h/IP + S 10/h/IP + S 5/24 h/email | Create `requests` + `clients`; optional Resend confirmation |
| `/api/send-email` | `POST` | `x-api-key` or staff (`admin`/`salesRep`) ID token | L 30/min/IP + S 30/min/IP + S 3/24 h/recipient | Resend email from privileged templates |
| `/api/task-approve` | `POST` | admin Firebase ID token | L 30/min/IP + S 30/min/IP | Transactional task review state machine |
| `/api/commission-approve` | `POST` | admin Firebase ID token | L 30/min/IP + S 30/min/IP | Mark commission paid; audit log |
| `/api/pollar-register` | `POST` | Firebase ID token | L 10/min/IP + S 10/min/IP | Pollar `/users/with-wallet`; `collaborators` externalId |
| `/api/pollar-verify` | `POST` | Firebase ID token | L 10/min/IP + S 10/min/IP | Pollar `/tokens/verify` for registered collaborator |
| `/api/reconcile-splits` | `GET`, `POST` | `CRON_SECRET` bearer or `x-api-key` | L 60/min/IP | Retry stale pending/failed split jobs; logs/webhook alerts |
| `/api/set-admin-claim` | `POST` | `x-api-key` + admin ID token | L 3/h/IP + S 3/h/IP | Set Firebase custom claim; audit every call |
| `/api/sign-and-submit` | `POST` | `x-api-key` | L 20/min/IP + S 20/min/IP | Server-built `ProposalRegistry.store_proposal`; audit every outcome |

## Health and configuration

### `/api/ping`

- **Methods:** `GET`, `HEAD` (dispatcher rejects other methods with `405` and
  `Allow: GET, HEAD`).
- **Auth / rate limit:** none / none.
- **Request:** no parameters or body.
- **Success `200`:**
  ```json
  { "ok": true, "runtime": "v22.12.0" }
  ```
  (`runtime` is the deployment's `process.version`.)
- **Errors:** `405 {"error":"Method not allowed"}` for non-`GET`/`HEAD`.
- **Side effects / env:** none; used by deploy smoke tests (`GET /api/ping`).
  Security headers apply; no CORS headers.

### `/api/bare`

- **Methods:** `GET`, `HEAD` (dispatcher rejects others with `405` + `Allow: GET, HEAD`).
- **Auth / rate limit:** none / none.
- **Request:** none.
- **Success `200`:**
  ```json
  { "ok": true, "bare": true }
  ```
- **Errors:** `405 {"error":"Method not allowed"}`.
- **Side effects / env:** none. Minimal liveness/debug route. Security headers
  apply; no CORS headers.

### `/api/exchange-rate`

- **Method:** `GET` (`OPTIONS` preflight `200`; other methods `405 {"error":"Method not allowed"}`).
- **Auth / rate limit:** none / local in-memory 60/min/IP (`exchange-rate`); no
  shared Firestore limiter.
- **Query:**
  - `from` (required, trimmed, case-insensitive): must be `EUR`.
  - `to` (required, trimmed, case-insensitive): must be `USD`.
  - Example: `GET /api/exchange-rate?from=EUR&to=USD`
- **Success `200`:**
  ```json
  {
    "from": "EUR",
    "to": "USD",
    "rate": 1.0912,
    "source": "coinbase",
    "sourceName": "Coinbase spot EUR/USD",
    "sourceUrl": "https://api.coinbase.com/v2/prices/EUR-USD/spot",
    "timestamp": "2026-12-18T10:00:00.000Z",
    "cached": false,
    "cacheAgeMs": 0,
    "cacheTtlMs": 60000
  }
  ```
  Meaning: `1 EUR = <rate> USD`. `timestamp` is when the provider quote was
  fetched; `cached`/`cacheAgeMs` describe the 60-second in-process cache.
- **Errors:**
  - `400 {"error":"Query parameters from and to are required (for example ?from=EUR&to=USD)"}`
  - `400 {"error":"Unsupported currency pair. Only EUR to USD is supported."}`
  - `405 {"error":"Method not allowed"}`
  - `429` rate limit shape with `Retry-After`.
  - `503 {"error":"<message>","code":"exchange_rate_unavailable"}` when the
    Coinbase feed fails/times out/returns invalid data.
- **Side effects / external call / env:** GET
  `https://api.coinbase.com/v2/prices/EUR-USD/spot` (5-second timeout), validates
  base/currency/rate, caches in-process for 60 s; no Firestore/on-chain
  effects; no new env vars.

## Client authentication and staff passkeys

### `/api/client-magic-link`

- **Method:** `POST` JSON object (`OPTIONS` `200`; others `405`).
- **Auth / rate limits:** none / local 5/hour/IP (`magic-link-ip`), shared
  5/hour/IP (`magic-link-ip`), and shared 3/hour per normalized email
  (`magic-link-email`).
- **Request body:**
  ```json
  {
    "email": "client@example.com",
    "returnTo": "/payment/link-doc-id"
  }
  ```
  - `email`: required single email address, normalized (trimmed/lowercased);
    invalid → `400 {"error":"Invalid email"}`.
  - `returnTo`: optional; only used if it matches
    `^/payment/[A-Za-z0-9_-]{1,128}$`. It scopes lookup to the client that owns
    that `payment_links/{id}` document. Otherwise lookup is by normalized email
    across clients with `response == "yes"` (and `canSignInClient`: `response
    === "yes"` and `category` `"client"` or `"active"`, with matching email).
- **Success `200` (always anti-enumerating):**
  ```json
  {
    "success": true,
    "message": "If an active account matches this email, you’ll receive a sign-in link."
  }
  ```
  Same response when no eligible client matches, when email delivery fails, or
  when `returnTo` is invalid/not owned.
- **Errors:** `400` invalid email; `415` wrong content type; `400` non-object
  body; `429` rate limit. Internal errors are swallowed and still return the
  `200` acknowledgement.
- **Side effects / external call:**
  - If a matching eligible client exists, generates 24 random bytes → 48-hex
    lowercase token, TTL 5 minutes, stores **hashed** document
    `client_logins/{sha256(token)}`:
    `{ clientId, email, expiresAt: ISO string, expireAt: Timestamp (TTL field), used: false, createdAt }`.
    (`expireAt` is the TTL field.)
  - Builds `{APP_URL}/client/login` (with `?returnTo=...` if supplied) and places
    the token in the URL **fragment** (`#<token>`), never the query string.
  - Sends email via Resend (`from: "Ai Bora <geral@aibora.pt>"`, subject
    `Your client area access — Ai Bora`) with escaped client name/email and the
    fragment login link. Delivery errors are logged but do not change the
    response.
  - Reads `payment_links`/`clients`; no on-chain calls.
- **Relevant env:** `APP_URL` (default `https://aibora.pt`), `RESEND_API_KEY`,
  Firebase Admin credentials.

### `/api/client-login-validate`

- **Method:** `POST` JSON object (`OPTIONS` `200`; others `405`).
- **Auth / rate limits:** none / local 20/min/IP (`client-login-validate`) +
  shared 20/min/IP.
- **Request body:**
  ```json
  { "token": "<48 lowercase hex characters>" }
  ```
- **Behavior:** token format must match `^[0-9a-f]{48}$`; otherwise
  `401 {"error":"Link invalid"}` before the shared limiter. In a Firestore
  transaction it looks up `client_logins/{sha256(token)}` (with fallback to a
  legacy document whose ID is the raw token):
  - missing/malformed clientId or `used: true` → `401` (`"Link invalid"` /
    `"Link already used"`);
  - missing/invalid/expired `expiresAt` (must parse to a future date) →
    `401 {"error":"Link expired"}`;
  - client record must exist, have normalized email equal to `data.email`, and
    satisfy `canSignInClient` (`response === "yes"` and `category` `"client"` or
    `"active"`) → otherwise `401 {"error":"Link invalid"}`.
  - Marks the login document `used: true`, `usedAt: ISO`.
- **Success `200`:**
  ```json
  {
    "success": true,
    "customToken": "<Firebase custom token>",
    "clientId": "client-doc-id"
  }
  ```
  Ensures a Firebase Auth user with uid `client:<clientId>` exists (creating it
  if absent), then mints a custom token with claims
  `{ "role": "client", "clientId": "<clientId>", "clientEmail": "<email>" }`.
- **Errors:** `400` missing/invalid JSON body, `415` content type, `401` as
  above (`Link invalid`, `Link already used`, `Link expired`), `429` rate limit,
  `500 {"error":"Could not validate login link"}` on unexpected failure.
- **Side effects / env:** reads/updates `client_logins`, reads `clients`, may
  create Auth user `client:<clientId>`. Firebase Admin env. No on-chain calls.

### `/api/staff-passkey`

- **Method:** `POST` JSON object (`OPTIONS` `200`; others `405`).
- **Auth / rate limits:** varies by action (below) / local 20/min/IP
  (`staff-passkey`) + shared 20/min/IP.
- **Configuration:**
  - `WEBAUTHN_ORIGIN` must parse as an origin with no credentials, path `/`, no
    query/fragment, and protocol `https:` (or `http:` only for `localhost`).
    Otherwise `503 {"error":"Passkeys are not configured for this app."}`.
  - Request `Origin` header must equal the configured origin exactly; otherwise
    `403 {"error":"Passkeys are unavailable on this origin."}`.
- **Actions:**
  - `register-options`
    - Auth: `Authorization: Bearer <Firebase ID token>` with revoked-token check
      and recent sign-in (`auth_time` age ≤ 300 seconds). Invalid/revoked/stale
      → `401 {"error":"Sign in again before adding a passkey."}`. Caller must
      have a privileged role claim (`admin`/`salesRep`) and be an active,
      non-disabled Firebase user whose current custom claim is privileged;
      otherwise `403 {"error":"Staff access is required to add a passkey."}`.
    - Body: `{"action":"register-options"}`
    - Success `200`:
      ```json
      {
        "challengeId": "<uuid>",
        "options": { "challenge": "...", "rp": { "id": "...", "name": "AI BORA" }, "...": "..." }
      }
      ```
      Uses `userHandle = sha256("AI BORA staff passkey:<uid>")`, `userName =
      email || uid`, `attestationType: "none"`, authenticator selection
      `residentKey: "required"`, `userVerification: "required"`, and excludes
      already-enrolled credentials for that `rpID`. Stores the single-use
      challenge in `staff_passkey_challenges/{challengeId}` with
      `{ type: "registration", uid, origin, rpID, challenge, expiresAt: Timestamp }`
      (TTL field `expiresAt`, 5 minutes).
  - `register-verify`
    - Auth: same enrollment auth as `register-options`.
    - Body:
      ```json
      {
        "action": "register-verify",
        "challengeId": "<uuid>",
        "response": { "id": "<credential id>", "response": { "...": "..." } }
      }
      ```
      `response.id` must match `^[A-Za-z0-9_-]{1,1024}$`; the challenge is
      consumed atomically (type/uid/origin/rpID must match and be unexpired) and
      verified with `verifyRegistrationResponse` (`requireUserPresence: true`,
      `requireUserVerification: true`). `response.id` must equal the verified
      credential ID.
    - Success `200`: `{"success": true}`
    - Stores `staff_passkeys/{credential.id}`:
      `{ uid, rpID, publicKey: Buffer, counter, credentialBackedUp, credentialDeviceType, createdAt: Timestamp }`.
    - Errors: `400 {"error":"Invalid passkey registration response."}`,
      `400 {"error":"Start passkey registration again."}` (missing/expired/reused
      challenge), `400 {"error":"Passkey registration could not be verified."}`,
      `409 {"error":"This passkey is already registered."}`.
  - `sign-in-options`
    - Auth: none.
    - Body: `{"action":"sign-in-options"}`
    - Success `200`: `{ "challengeId": "<uuid>", "options": { ... } }` with
      `userVerification: "required"`; challenge stored with `type:
      "authentication"`, `uid: null`, TTL 5 minutes.
  - `sign-in-verify`
    - Auth: none (WebAuthn assertion).
    - Body:
      ```json
      {
        "action": "sign-in-verify",
        "challengeId": "<uuid>",
        "response": {
          "id": "<credential id>",
          "response": { "userHandle": "<base64url user handle>" }
        }
      }
      ```
      Requires a matching stored `staff_passkeys/{response.id}` (same rpID,
      public key, integer counter), `userHandle == base64url(sha256("AI BORA
      staff passkey:<uid>"))`, a valid single-use challenge, successful
      `verifyAuthenticationResponse` (`requireUserVerification: true`), and an
      active (non-disabled) staff user with privileged claim. Atomically checks
      the stored counter is unchanged, then updates `counter` and `lastUsedAt`.
    - Success `200`: `{"customToken":"<Firebase custom token>"}` for the staff
      uid.
    - Errors: all invalid assertion/challenge/credential/counter/staff failures
      return `401 {"error":"Passkey sign-in could not be verified. Please try again."}`.
- **Common errors:** invalid `action` → `400 {"error":"Invalid passkey action."}`;
  JSON/content-type errors `400`/`415`; rate limits `429`; unexpected errors
  `503 {"error":"Passkey service unavailable. Please try again."}`.
- **Side effects / env:** `staff_passkey_challenges` (create/consume, TTL
  `expiresAt`), `staff_passkeys` (create/update counter), Firebase Auth user
  lookup/custom token. Env: `WEBAUTHN_ORIGIN`, Firebase Admin. No on-chain calls.

## x402 and agent payments

### `/api/x402/:service`

- **Methods:** `GET` (`OPTIONS` preflight `200`; any other method `405
  {"error":"Method not allowed"}`).
- **Routes / service resolution:**
  - `GET /api/x402/<service>` (Vercel rewrite to
    `/api/x402-provider?service=<service>`, and dispatcher mapping for
    `/api/x402/<service>`);
  - `GET /api/x402-provider?service=<service>`;
  - service is trimmed/lowercased; alias `marketing-brief` → `marketing-plan`.
  - Unknown service → `404 {"error":"Unknown x402 service","services":["marketing-plan","sales-script","contract-draft"]}`.
- **Auth:** none; paid retries are authenticated by on-chain payment proof plus
  the order ID.
- **Rate limits:** local 60/min/IP (`x402-provider`) on all requests; shared
  Firestore 30/min/IP (`x402-provider-verify`) on verification requests (with
  payment proof). `429` shape as common conventions.
- **Configuration:** `VENDOR_PUBLIC` must be a valid Stellar `G...` account or
  requests return `503 {"error":"Server configuration error"}`.
- **Fixed services and prices (no price env overrides):**

  | Service ID (route) | Alias | Price | Deliverable field / deterministic output |
  |---|---|---|---|
  | `marketing-plan` | `marketing-brief` | `0.05 XLM` (`500000` stroops) | `brief` (5-bullet marketing brief, `content.bullets`) |
  | `sales-script` | — | `0.03 XLM` (`300000` stroops) | `script` (10-line sales script, `content.lines`) |
  | `contract-draft` | — | `0.10 XLM` (`1000000` stroops) | `agreement` (9-section service agreement template) |

- **Step 1 — request without payment proof (`X-Payment` absent):** returns
  **`402 Payment Required`** with headers:

  | Header | Value |
  |---|---|
  | `X-Payment-Amount` | fixed XLM price string (e.g. `"0.05"`) |
  | `X-Payment-Asset` | `"XLM"` |
  | `X-Payment-Destination` | `VENDOR_PUBLIC` |
  | `X-Payment-Memo-Hash` | 64-hex SHA-256 of `AI-BORA:<canonical-service>:<orderId>` |
  | `X-Payment-Order-Id` | fresh lowercase UUID v4 |
  | `X-Payment-Network` | configured `NETWORK` (`testnet` or `mainnet`) |

  and JSON body (note canonical `service`/`serviceId` even when the alias was
  requested):

  ```json
  {
    "error": "Payment Required",
    "protocol": "x402",
    "service": "marketing-plan",
    "serviceId": "marketing-plan",
    "amount": "0.05",
    "asset": "XLM",
    "destination": "G...",
    "orderId": "19ea94fa-5e7b-4fc7-9721-168a65b07c35",
    "memoHash": "<64-hex sha256>",
    "memoPreimage": "AI-BORA:marketing-plan:19ea94fa-5e7b-4fc7-9721-168a65b07c35",
    "network": "testnet",
    "paymentHeader": "X-Payment",
    "orderHeader": "X-Payment-Order-Id"
  }
  ```

  Pay the exact XLM amount to `X-Payment-Destination` with a Stellar **hash
  memo** (`Memo.hash`) equal to the 32-byte `X-Payment-Memo-Hash` value.

- **Step 2 — retry with proof:**
  - Headers: `X-Payment: <64-hex transaction hash>` (normalized lowercase) and
    `X-Payment-Order-Id: <lowercase UUID v4>`; alternatively `orderId` or
    `order_id` query parameters are accepted for the order ID.
  - Missing/invalid hash → `400 {"success":false,"error":"A valid X-Payment transaction hash is required"}`.
    Missing/invalid order ID → `400 {"success":false,"error":"A valid X-Payment-Order-Id is required"}`.
  - Horizon verification (`HORIZON_URL`):
    1. transaction exists and `successful === true`;
    2. envelope decodes with the configured network passphrase;
    3. exactly one operation;
    4. memo type is `hash` and equals
       `sha256("AI-BORA:<canonical-service>:<orderId>")`;
    5. operation is a single **native XLM `payment`** to `VENDOR_PUBLIC` with
       exactly the service price in stroops.
  - Verification mismatches return `422 {"success":false,"error":...}` with
    error strings `"Transaction was not successful"`, `"Transaction does not
    match the order"`, or `"Transaction does not match the service payment"`.
    Horizon `NotFoundError` → `404 {"success":false,"error":"Transaction not found on Stellar <network>"}`.
    Unexpected verification failure → `503 {"success":false,"error":"Payment verification unavailable"}`.
  - Replay/conflict: creating the claim doc in `used_memos` fails with
    `already-exists` → `409 {"success":false,"error":"Payment already verified"}`.
- **Success `200` (first successful verification):**

  ```json
  {
    "success": true,
    "protocol": "x402",
    "service": "marketing-plan",
    "serviceId": "marketing-plan",
    "orderId": "19ea94fa-5e7b-4fc7-9721-168a65b07c35",
    "txHash": "<64-hex>",
    "network": "testnet",
    "output": "MARKETING BRIEF\n- ...",
    "brief": "MARKETING BRIEF\n- ...",
    "content": { "brief": "MARKETING BRIEF\n- ...", "bullets": ["..."] },
    "generatedBy": "template",
    "model": null,
    "metadata": { "generatedBy": "template", "model": null }
  }
  ```

  - `output` is the generated text; the service-specific field (`brief`,
    `script`, or `agreement`) mirrors `output`; `content` contains structured
    output (`bullets` for marketing brief, `lines` for sales script,
    `agreement` for contract draft).
  - `generatedBy` is `"template"` (default, free deterministic output, `model:
    null`) or `"llm"` (when optional LLM generation succeeds). `metadata` mirrors
    `generatedBy` and `model`.
  - **Optional LLM generation:** disabled by default (no external request).
    When server-only `LLM_API_KEY` (or fallback `OPENAI_API_KEY`) is set, the
    handler calls an OpenAI-compatible Chat Completions endpoint with static
    service prompts only (no user input/PII/secrets): `LLM_API_URL` default
    `https://api.openai.com/v1/chat/completions` (must be http(s) without
    credentials, else fallback), `LLM_MODEL` default `gpt-4o-mini`,
    `LLM_TIMEOUT_MS` default `15000` ms (positive integer capped at `120000`).
    Requests send `temperature: 0.4`, `max_tokens: 900`; responses are limited
    to 64 KiB and 8,000 output chars and format-validated. Any error/timeout/
    malformed output falls back to the deterministic template with
    sanitized warnings; keys never reach the browser/CLI/logs. See
    [LLM_GENERATION.md](LLM_GENERATION.md).
- **Side effects / contract:** creates permanent
  `used_memos/<sha256(memo)>` document with
  `{ serviceId, orderId, txHash, usedAt: Date }`; no Soroban contract call
  (Horizon read only). No TTL on `used_memos` (replay protection).
- **CORS:** allowlist origin rules apply; adds `X-Payment` and
  `X-Payment-Order-Id` to allowed headers and exposes the `X-Payment-*` response
  headers.
- **Env:** `VENDOR_PUBLIC`, Stellar network/Horizon (`STELLAR_NETWORK` or
  override), Firebase Admin (claims/rate limits), optional LLM variables above.
- **Related:** [X402_PROTOCOL.md](X402_PROTOCOL.md),
  [LLM_GENERATION.md](LLM_GENERATION.md).

### `/api/verify-payment`

- **Method:** `POST` JSON object (`OPTIONS` `200`; others `405`).
- **Auth / rate limits:** none / local 30/min/IP (`verify-payment`) + shared
  30/min/IP.
- **Request body:**
  ```json
  {
    "serviceId": "marketing-plan",
    "orderId": "19ea94fa-5e7b-4fc7-9721-168a65b07c35",
    "txHash": "<64 lowercase hex characters>"
  }
  ```
  - `serviceId` must be one of `marketing-plan` (price `0.0500000`),
    `sales-script` (`0.0300000`), `contract-draft` (`0.1000000`).
  - `orderId` must be a lowercase UUID v4 matching
    `^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$`.
  - `txHash` must be 64 lowercase hex characters. Any invalid/missing field →
    `400 {"error":"A valid serviceId, orderId and txHash are required"}`.
- **Configuration:** `VENDOR_PUBLIC` must be a valid Stellar account; otherwise
  `503 {"error":"Server configuration error"}`.
- **Behavior:** local rate check happens first, then shared limiter, then
  Horizon transaction lookup:
  - transaction must be successful, have exactly one operation, a `hash` memo
    equal to `sha256("AI-BORA:<serviceId>:<orderId>")`, and one native XLM
    payment to `VENDOR_PUBLIC` with amount string exactly equal to the fixed
    price above.
  - writes `used_memos/<sha256(memo)>` with
    `{ serviceId, orderId, txHash, usedAt }` using create semantics.
- **Success `200`:**
  ```json
  { "success": true, "serviceId": "marketing-plan", "orderId": "<uuid>", "txHash": "<64-hex>" }
  ```
- **Errors:**
  - `400` invalid body/fields; `415` content type; `429` rate limit.
  - `422 {"error":"Transaction does not match the order"}` or
    `422 {"error":"Transaction does not match the service payment"}`.
  - `409 {"success":false,"error":"Payment already verified"}` duplicate
    `used_memos` claim.
  - `404 {"success":false,"error":"Transaction not found on Stellar <network>"}`.
  - `503 {"success":false,"error":"Payment verification unavailable"}`.
- **Side effects / contract:** `used_memos` create only; no content delivery
  (use `/api/x402/:service` for delivery) and no Soroban call.
- **Env:** `VENDOR_PUBLIC`, Stellar Horizon/network, Firebase Admin.

## Invoice checkout and split reconciliation

### `/api/stellar-pay`

Direct function (`back/api/stellar-pay.ts`, `maxDuration: 120`).

- **Methods:** `GET`, `POST` (`OPTIONS` `200`; other methods `405 {"error":"Method not allowed"}`).
- **Common request pipeline:**
  1. `validateStellarNetworkConfig(process.env)` on every request → invalid
     config returns `503 {"error":"Server configuration error","message":"<reason>"}`.
  2. Local rate limit: `stellar-pay`, 10/min/IP.
  3. `POST` requires JSON object body.
  4. Auth: `Authorization: Bearer <Firebase ID token>` required → missing/invalid
     `401 {"error":"Authentication required"}`.
  5. Shared rate limit: `stellar-pay`, 10/min keyed by `session.uid` (in
     addition to per-IP local limit).
  6. For invoice endpoints, ownership check passes when session role is `admin`
     or session uid equals `invoice.clientId` or `client:<invoice.clientId>`;
     when a payment link is used, `link.clientId` must match
     `invoice.clientId`. Failure → `403 {"error":"You are not authorized to pay this invoice"}`.
- **Relevant env:** network config (including all mainnet-required contracts
  and keypairs), `VENDOR_PUBLIC`/`VENDOR_SECRET`, `PAYMENT_SPLITTER_CONTRACT`,
  `USDC_CONTRACT_ID`, `USDC_ISSUER`, optional `POLLAR_SECRET_KEY` (Pollar
  destination provisioning), Firebase Admin credentials.
- **Collections touched:** `invoices`, `payment_links`, `used_memos`,
  `used_payment_txs`, `invoice_split_jobs`, `tasks`, `audit_logs` (refund only).

#### `GET /api/stellar-pay`

- **Query:** `paymentLinkId` required (Firestore document ID
  `^[a-zA-Z0-9_-]{1,128}$`).
  - Invalid/missing → `400 {"error":"A valid paymentLinkId is required"}`;
    missing link document → `404 {"error":"Payment link not found"}`; missing
    invoice → `404 {"error":"Invoice not found"}`.
- **Availability and pricing:**
  - Link/invoice is unavailable if invoice is `cancelled`, link status is
    `cancelled`/`expired`, or `link.expiresAt` is past. For an unpaid invoice,
    unavailable → `410 {"error":"This payment link is no longer active"}`.
  - Currency defaults to `USD` when missing; valid values are `USD` or `EUR`,
    otherwise `422 {"error":"Invoice has an unsupported billing currency","code":"invalid_currency"}`.
  - USD/legacy invoices charge `totalAmount` 1:1 as USDC (no FX call). EUR
    invoices require consistent `amountEUR`/`totalAmount`, stored
    `exchangeRate`/`rateTimestamp`/`amountUSDC` matching
    `convertEurToUsdcStroops(amountEUR, rate)` within 1 stroop; invalid data →
    `422` with `code` `invalid_amount` or `invalid_exchange_rate`.
  - Unpaid checkout resolves a **fresh** Coinbase EUR/USD quote; drift > 2%
    (`EXCHANGE_RATE_MAX_DRIFT = 0.02`) from stored rate returns
    `409 {"error":"EUR/USD exchange rate moved ...","code":"exchange_rate_changed"}`;
    feed failure/invalid quote returns
    `503 {"error":"Could not verify the current EUR/USD exchange rate. Try again shortly.","code":"exchange_rate_unavailable"}`.
    Paid/confirming history avoids the live feed and ignores stored-rate
    resolution errors.
  - Invalid non-null `collaboratorAddress` → `422 {"error":"Invoice has an invalid collaborator address"}`.
  - Vendor/config checks: missing/invalid `VENDOR_PUBLIC` or `USDC_ISSUER` →
    `503 {"error":"Server configuration error"}`. Splitter config/ABI check
    (`checkoutSplitConfig` + `verifySplitDeployment`) failures or missing/invalid
    `PAYMENT_SPLITTER_CONTRACT`/`USDC_CONTRACT_ID`/`VENDOR_SECRET` → `503 {"error":"Escrow payments are temporarily unavailable. Try again later.","code":"split_unavailable"}`.
- **Success `200`:**
  ```json
  {
    "status": "unpaid",
    "success": false,
    "txHash": null,
    "splitTxHash": null,
    "splitStatus": null,
    "clientId": "client-doc-id",
    "invoiceId": "invoice-id",
    "number": "INV-001",
    "description": "Design work",
    "dueDate": "2026-12-31",
    "totalAmount": 12.5,
    "amount": "12.5000000",
    "amountEUR": 11.45,
    "amountUSDC": 12.5,
    "currency": "EUR",
    "exchangeRate": 1.0912,
    "rateTimestamp": "2026-12-18T10:00:00.000Z",
    "rateSource": "coinbase",
    "recipient": "C...PaymentSplitterContract",
    "usdcIssuer": "G...USDCISSUER"
  }
  ```
  - `status` is `paid` when `invoice.status === "paid"`, else `confirming` when
    `invoice.paymentAttempt` exists, else `unpaid`; `success` is true only when
    paid. `txHash` is `paymentTxHash` or `paymentAttempt.txHash`; `splitTxHash`
    and `splitStatus` come from the invoice. For paid/confirming states, fields
    derived from stored resolution may be `null`; `recipient` is the splitter
    contract ID; `number` falls back to invoice ID; `dueDate` is `YYYY-MM-DD` or
    `null`.
- **Other errors:** `401`, `403`, `404`, `410`, `422`, `429`, `503` as above;
  any other `InvoicePaymentError` returns its status with `{error, code}`;
  unexpected non-`InvoicePaymentError` failures return `503 {"error":"Payment
  service unavailable. Check the invoice before retrying."}`.

#### `POST /api/stellar-pay`

- **Body identification:** `paymentLinkId` optional; if provided it must be a
  valid document ID (`400 {"error":"A valid paymentLinkId is required"}`),
  must exist (`404 {"error":"Payment link not found"}`), and determines
  `invoiceId` via the link. Otherwise `invoiceId` is required (`400 {"error":"A
  valid invoiceId is required"}`, `404 {"error":"Invoice not found"}`).
  Ownership/link checks apply as above.
- **Action `"check"`** — poll/confirm an in-flight payment or pending split:
  ```json
  { "action": "check", "paymentLinkId": "link-doc-id" }
  ```
  or `{ "action": "check", "invoiceId": "invoice-id" }`.
  - If invoice is `paid` and `splitStatus` is `pending`: runs split
    reconciliation and returns `200` with current `paymentStatus`.
  - If link is `paid`, invoice is `paid`, or there is no `paymentAttempt`:
    returns `200` with payment status fields (`status`, `success`, `txHash`,
    `splitTxHash`, `splitStatus`).
  - Else checks the pending attempt on Horizon:
    - still pending/unconfirmed → `202` with payment status (`status:
      "confirming"`, `success: false`);
    - successful → settles the payment and reconciles the split, returns `200`
      (same shape as successful submission);
    - failed/expired → releases the attempt (`paymentAttempt` deleted, memo
      claim deleted, `used_payment_txs/{txHash}` deleted) and returns `200`
      with updated payment status.
  - `check` does not require the link to be active and does not re-run
    live-rate checks.
- **Action `"refund"` — admin only:**
  ```json
  { "action": "refund", "invoiceId": "invoice-id" }
  ```
  - Requires `session.role === "admin"`; non-admin → `403 {"error":"Admin access
    is required to refund escrowed payments"}`.
  - Invoice ID valid doc ID else `400 {"error":"A valid invoiceId is required"}`;
    missing invoice `404 {"error":"Invoice not found"}`.
  - Idempotent if invoice already `cancelled` + `splitStatus: "refunded"`:
    `200` with `{success:true,status:"cancelled",splitStatus:"refunded",
    invoiceId,refundTxHash,refundedAt,explorerUrl,alreadyRefunded:true}`.
  - Rejects non-paid invoices with `409 {"error":"Only paid escrowed invoices
    can be refunded"}`; succeeded split with `409 {"error":"Split already
    executed; the payment is no longer refundable"}`; non-escrow or invalid
    `payerAddress` with `409 {"error":"Invoice was not paid into escrow and
    cannot be refunded"}`.
  - Validates vendor/USDC issuer/secret/splitter config and
    `verifySplitDeployment`; missing/invalid → `503 {"error":"Server
    configuration error"}` or `503 { "error": "Escrow payments are temporarily
    unavailable. Try again later.", "code": "split_unavailable" }`.
  - On-chain flow (via Soroban RPC):
    - read `get_status(invoiceId)`; `completed` → `409` split already executed;
    - missing record (`null`) → call `record_received_payment(vendor,
      invoiceId, amountStroops, tokenContractId, vendor, collaboratorAddress ||
      vendor, payerAddress)`, re-read status, and reject if `completed`; status
      must become `pending` or `cancelled` (unexpected status → `503` through
      outer catch);
    - `pending` → call `cancel_payment(vendor, invoiceId)`;
    - `cancelled` → skip cancel.
  - Atomic Firestore updates: invoice becomes `status: "cancelled"`,
    `splitStatus: "refunded"`, `refundTxHash` (if any), `refundedAt`; deletes
    `invoice_split_jobs/{invoiceId}` if present; linked payment link becomes
    `status: "cancelled"`, `cancelledAt` (only if its `invoiceId` matches); paid
    task becomes `status: "approved"` and deletes `paymentDate` (only if task
    `clientId` matches invoice); creates `audit_logs/refund-<invoiceId>` with
    `{action:"invoice_refund",invoiceId,adminUid,refundTxHash,amountStroops,
    createdAt}` if not already present.
  - Success `200` example:
    ```json
    {
      "success": true,
      "status": "cancelled",
      "splitStatus": "refunded",
      "invoiceId": "invoice-id",
      "refundTxHash": "<64-hex or null>",
      "refundedAt": "2026-12-18T10:05:00.000Z",
      "explorerUrl": "https://stellar.expert/explorer/testnet/tx/<hash>"
    }
    ```
- **Payment submission (default action; any action other than `check`/`refund`):**
  ```json
  {
    "paymentLinkId": "link-doc-id",
    "txSignedXdr": "<base64 signed Stellar transaction envelope>",
    "clientAddress": "G...CLIENTWALLET"
  }
  ```
  or use `invoiceId` instead of `paymentLinkId`. Field rules:
  - `txSignedXdr`: string ≤ 8,192 chars; `clientAddress`: valid Stellar `G...`
    account; otherwise `400 {"error":"A signed transaction and client wallet are required"}`.
  - Currency/amount resolution (EUR live rate + service/amount validation) runs
    first; errors use the `422`/`409`/`503` codes above.
  - Already paid invoice or paid link → `409` with payment status fields plus
    `{"error":"Invoice already paid"}`. Existing pending `paymentAttempt` →
    `202` with `status: "confirming"` and payment status. Inactive link → `410
    {"error":"This payment link is no longer active"}`.
  - Transaction parsing with `TransactionBuilder.fromXDR(txSignedXdr,
    NETWORK_PASSPHRASE)`: malformed → `400 {"error":"Invalid transaction XDR"}`;
    must be a standard `Transaction` (not fee-bump), `tx.source ===
    clientAddress`, exactly one operation, at least one signature, no
    operation-level source override. Structural mismatch → `422 {"error":"Transaction
    must contain one payment from your wallet"}`.
  - Operation must be a Soroban `invokeHostFunction` → `invokeContract` with
    function `transfer` on `USDC_CONTRACT_ID` (the configured USDC SAC), with
    exactly 3 args `[from=clientAddress, to=splitterContractId,
    amount=BigInt(invoiceStroops)]`. Other errors:
    `422 {"error":"Transaction must transfer USDC to the PaymentSplitter escrow contract"}`,
    `422 {"error":"Transaction has an invalid token contract invocation"}`,
    `422 {"error":"Transaction does not match the invoice escrow transfer"}`.
  - Transaction `maxTime` must be a finite integer > now and ≤ now + 300
    seconds; otherwise `422 {"error":"Transaction must expire within five
    minutes"}`.
  - Claim transaction (Firestore, atomic): verifies invoice unchanged since
    read, memo claim absent, tx claim absent; creates
    `used_memos/{sha256("AI-BORA:invoice:<invoiceId>")}`:
    `{status:"confirming",invoiceId,txHash,usedAt}` and
    `used_payment_txs/{txHash}`: `{invoiceId,txHash,usedAt}`; writes
    `invoice.paymentAttempt`:
    `{txHash,expiresAt,paymentLinkId,amountStroops,payerAddress,splitConfig}`.
    Any race/conflict → `409 {"error":"Invoice changed or a payment is already
    in progress"}`.
  - Submits signed transaction to Horizon:
    - submission throws or returns a different hash → `202 {"status":"confirming","txHash":"<hash>"}`;
    - success → settlement and split, then `200` with
      `paymentStatus` + `network`, `explorerUrl`, `split` (reconciliation result
      or `null`), and `splitError` (`"The collaborator split requires review"`
      when `splitStatus === "failed"`). Example:
      ```json
      {
        "status": "paid",
        "success": true,
        "txHash": "<64-hex payment tx>",
        "splitTxHash": "<64-hex split tx>",
        "splitStatus": "succeeded",
        "network": "testnet",
        "explorerUrl": "https://stellar.expert/explorer/testnet/tx/<payment tx>",
        "split": {
          "txHash": "<64-hex split tx>",
          "explorerUrl": "https://stellar.expert/explorer/testnet/tx/<split tx>",
          "contractId": "C...",
          "adminAmount": "87500000",
          "collaboratorAmount": "37500000",
          "collaboratorAddress": "G...",
          "status": "succeeded"
        },
        "splitError": null
      }
      ```
  - **Settlement side effects (`settlePayment`):** invoice gets `status:
    "paid"`, `paidAt`, `paymentDate`, `paymentMethod: "stellar"`,
    `paymentTxHash`, removes `paymentAttempt`, sets `splitStatus` to `pending`
    (creating `invoice_split_jobs/{invoiceId}` when a valid split config and
    collaborator/escrow path exists), `not_required`, or `failed`, and sets
    `splitContractId` when pending; sets `paymentEscrow: true`,
    `payerAddress`, optional `paymentLinkId` for escrow payments; updates
    `used_memos` claim to `{status:"paid",paidAt}`; marks linked
    `payment_links/{id}` paid; marks linked `tasks/{taskId}` paid with
    `paymentDate` when task client matches.
  - **Split job / Soroban call:** a pending split job is reconciled immediately
    (and later by `check` or `/api/reconcile-splits`). With a stored `payerAddress`,
    backend signs `PaymentSplitter.record_received_and_split(vendor, invoiceId,
    amountStroops, tokenContractId, vendor, destination, payerAddress)` with
    `VENDOR_SECRET` (fee `1000000`, timeout 120 s, ledger bounds
    `[latest, latest+24]`, prepared/signed envelope persisted, 30 s lease, max 3
    attempts, 10 s resubmit interval, persisted-envelope hash check, on-chain
    status polling). Legacy jobs without `payerAddress` call
    `create_and_execute_split(vendor, invoiceId, amountStroops, tokenContractId,
    vendor, destination)`. Destination is the collaborator address or a
    Pollar-provisioned wallet (when `collaboratorExternalId` and
    `POLLAR_SECRET_KEY` are available), otherwise the vendor; invoices without
    a collaborator send both split legs to the vendor (100% to vendor).
    `split` response amounts are informational 70/30 (`adminAmount`,
    `collaboratorAmount`); the contract uses its stored/default split bps
    (default 7000 = 70/30).
  - **Errors summary:** `400` body/fields/XDR; `401` unauthenticated; `403`
    ownership/refund role; `404` link/invoice; `409` already paid/duplicate/
    rate drift/invoice changed; `410` inactive link; `422` invalid
    currency/amount/rate/collaborator/transaction; `429` rate limit; `503`
    config/splitter unavailable/rate limiter/outer unexpected failure.
- **Related:** [ESCROW_REFUND.md](ESCROW_REFUND.md),
  [EXCHANGE_RATE.md](EXCHANGE_RATE.md),
  [SPLIT_RECONCILIATION_RUNBOOK.md](SPLIT_RECONCILIATION_RUNBOOK.md).

### `/api/reconcile-splits`

Scheduled/admin split reconciliation; Vercel Cron in `back/vercel.json` runs
`GET /api/reconcile-splits` every 10 minutes (`*/10 * * * *`).

- **Methods:** `GET`, `POST` (`OPTIONS` `200`; others `405 {"error":"Method not allowed"}`).
- **Auth:** accepts either:
  - `x-api-key: $INTERNAL_API_KEY` (constant-time), or
  - `Authorization: Bearer $CRON_SECRET` (case-insensitive `Bearer`,
    constant-time).
  - If neither `CRON_SECRET` nor `INTERNAL_API_KEY` is configured on the
    server → `503 {"error":"Endpoint disabled","message":"Configure CRON_SECRET
    or INTERNAL_API_KEY to enable split reconciliation."}`. Wrong/missing
    credentials → `401 {"error":"Unauthorized"}`.
  - `x-vercel-cron` / `x-vercel-cron-schedule` headers are logged as metadata
    only and are **never** trusted for authentication.
- **Rate limit:** local in-memory 60/min/IP (`reconcile-splits`); no shared
  limiter.
- **Request:**
  - `GET /api/reconcile-splits` or `POST /api/reconcile-splits` (optional JSON
    body). If `Content-Type` is present on `POST`, it must be
    `application/json` and the body must be an object; otherwise `400
    {"error":"Request body must be a JSON object"}` (or `415` for wrong media
    type).
  - `retryFailed` opt-in: `POST` body `{"retryFailed": true}` or query
    `?retryFailed=true` on `GET`/`POST`. Accepts booleans or strings
    `true|false|1|0|""` (case-insensitive). Invalid values → `400 {"error":"retryFailed
    must be a boolean"}`; conflicting query/body values → `400 {"error":"Conflicting
    retryFailed values"}`. Default is `false`.
- **Configuration:** validates `validateStellarNetworkConfig(process.env)`
  after auth/rate/body; failure → `503 {"success":false,"error":"Server
  configuration error","message":"<reason>"}`. Relevant env:
  - `CRON_SECRET`, `INTERNAL_API_KEY`
  - `STELLAR_NETWORK` + contract/key envs (mainnet strict validation)
  - `SPLIT_STALE_MS` (default `300000` ms; missing invoice `paidAt`/`paymentDate`
    is treated as stale)
  - `SPLIT_PENDING_ALERT_MS` (default `900000` ms)
  - `SPLIT_RECONCILE_LIMIT` (default `25`; below 1 falls back, clamp max 200;
    scan limit is `min(500, max(4 * limit, 100))`)
  - `SPLIT_ALERT_WEBHOOK_URL` (optional HTTP(S) alert webhook)
- **Processing:**
  1. Queries `invoices` where `splitStatus == "pending"` and
     `splitStatus == "failed"` (equality-only; no composite index required),
     limited by the scan limit; sorts in memory oldest first by `paidAt` /
     `paymentDate`, with missing timestamps treated as oldest.
  2. Retries up to `SPLIT_RECONCILE_LIMIT` stale pending invoices (age `>=`
     `SPLIT_STALE_MS` or no timestamp) via `reconcileInvoiceById` (same lease,
     persisted-envelope, and contract-status guards as interactive payments);
     each invoice ID is processed at most once per run.
  3. If `retryFailed: true`, retries up to `SPLIT_RECONCILE_LIMIT` failed
     invoices via `retryFailedSplit`; the helper only resets `failed -> pending`
     when the split job still exists, its `depositHash` equals the invoice
     `paymentTxHash`, stored contract/token/vendor IDs are valid, and no active
     lease exists (attempts reset for the explicit manual retry), then
     reconciles.
  4. Emits structured stdout JSON `event: "split_reconcile"` (actor, cron
     metadata, metrics, alert codes, retried IDs); when alerts exist also logs
     `[ALERT] {...}` to stderr and best-effort POSTs JSON
     `{event:"split_reconcile_alert",timestamp,actor,metrics,alerts}` to
     `SPLIT_ALERT_WEBHOOK_URL` (3 s timeout; failures swallowed with an event
     log and never log the URL). No secrets/tokens/headers/PII are logged.
- **Success `200`:**
  ```json
  {
    "success": true,
    "startedAt": "2026-12-18T10:00:00.000Z",
    "finishedAt": "2026-12-18T10:00:02.000Z",
    "durationMs": 2000,
    "metrics": {
      "pendingCount": 3,
      "stalePendingCount": 1,
      "failedCount": 1,
      "oldestPendingAgeMs": 601000,
      "undatedPendingCount": 0,
      "retriedCount": 1,
      "succeededCount": 1,
      "failedRetryCount": 0,
      "errorCount": 0,
      "durationMs": 2000
    },
    "retryFailedRequested": false,
    "retried": [
      {
        "invoiceId": "inv-1",
        "trigger": "stale_pending",
        "attempted": true,
        "splitStatus": "succeeded",
        "txHash": "<64-hex>",
        "error": null
      }
    ],
    "errors": [],
    "alerts": []
  }
  ```
  - `retried[].trigger` is `stale_pending` or `retry_failed`; `attempted:
    false` means the invoice was already terminal or the guarded retry skipped
    it.
  - Alert codes: `SPLIT_FAILED` (critical, `failedCount > 0`),
    `SPLIT_STALE_PENDING` (warning, stale pending detected),
    `SPLIT_PENDING_AGE` (warning, oldest pending age ≥
    `SPLIT_PENDING_ALERT_MS`), `SPLIT_RECONCILE_FAILURES` (critical, any
    reconciliation/retry error). Individual reconciliation errors are returned
    in `errors` and still yield HTTP `200`; top-level DB/validation failures
    return `503 {"success":false,"error":"Reconciliation failed","message":"<reason>"}`.
- **Side effects / contract:** reads `invoices`; via helpers may update
  `invoices.splitStatus`/split fields, `invoice_split_jobs` attempts/leases, and
  call `PaymentSplitter.get_status`, `record_received_and_split`,
  `create_and_execute_split`, or `cancel_payment` as appropriate for the job;
  optional alert webhook POST. See [SPLIT_RECONCILIATION_RUNBOOK.md](SPLIT_RECONCILIATION_RUNBOOK.md).

## Proposals and Bóveda

### `/api/anchor-proposal`

- **Method:** `POST` JSON object (`OPTIONS` `200`; others `405 {"error":"Method not allowed"}`).
- **Auth / rate limits:** privileged Firebase role (`admin`/`salesRep`) **or**
  `x-api-key: $INTERNAL_API_KEY` (if neither is satisfied: missing API key
  config → `503 {"error":"Endpoint disabled",...}`, wrong/missing key with
  non-privileged session → `401 {"error":"Unauthorized"}`) / shared Firestore
  20/min/IP (`anchor-proposal`); no local limiter.
- **Request body:**
  ```json
  {
    "proposalId": "proposal-doc-id",
    "pdfHash": "<64-hex SHA-256>"
  }
  ```
  - `proposalId` required string (`400 {"error":"proposalId is required"}`);
    `pdfHash` required string (`400 {"error":"pdfHash is required"}`), normalized
    lowercase with optional `0x` stripped and must be 64 hex (`400 {"error":"pdfHash
    must be a 64-hex SHA-256"}`).
- **Server-side verification:**
  - Loads `proposals/{proposalId}`; missing → `404 {"success":false,"error":"Proposal
    not found"}`; Firestore `pdfHash` must match normalized body hash → mismatch
    `403 {"success":false,"error":"pdfHash mismatch","message":"The hash provided
    does not match the proposal stored in Firestore."}`.
  - Amount is read from Firestore `proposal.amount` (never from body), converted
    to stroops `round(amount * 1e7)`; invalid/≤0 → `422 {"success":false,"error":"Proposal
    has no valid amount"}`.
  - Network/registry errors: invalid Stellar config `503 {"success":false,"error":"Server
    configuration error","message":...}`; unavailable registry
    `503 {"success":false,"code":"proposal_registry_unavailable","error":"ProposalRegistry
    is not configured for this network",...}`.
  - Signing key (`VENDOR_SECRET || STELLAR_ADMIN_SECRET`) must start with `S`;
    otherwise `500` with `Signing key not available...`.
- **Contract call / side effects:** builds and signs a single
  `ProposalRegistry.store_proposal` call via `resolveProposalRegistry`:
  - current ABI: `store_proposal(admin, id, clientRef, pdf_hash, amount)` with
    5 args (`clientRef = sha256("aibora/proposal-client-ref/v1:<proposalId>")`);
  - legacy testnet fallback: 4-arg `store_proposal(id, clientRef, pdf_hash,
    amount)` with warning and no admin arg (best-effort/permissionless).
  Submits via Soroban RPC (fee `100000`, timeout 60 s, simulate first) and
  polls up to 20 × 2 s (~40 s) for confirmation. No Firestore writes; the client
  stores the returned `txHash`/`anchorTxHash`. Mainnet never uses the legacy
  fallback.
- **Success `200`:** returns `200` even when confirmation is still pending:
  ```json
  {
    "success": true,
    "txHash": "<64-hex>",
    "explorerUrl": "https://stellar.expert/explorer/testnet/tx/<hash>",
    "status": "SUCCESS",
    "contractId": "C...",
    "registryKind": "current",
    "message": "Proposal anchored on-chain."
  }
  ```
  If not yet confirmed: `success: false`, `status` is the last observed status
  (e.g. `NOT_FOUND`/`PENDING`), and `message` explains confirmation is pending.
- **Errors:** `400` validation/simulation failure
  (`{"error":"Transaction simulation failed","details":...}`); `403` hash
  mismatch; `404` proposal; `422` invalid amount; `500` server key/config or
  unexpected failure; `502` RPC account not found (`publicKey` included) or
  submission failed (`details`); `503` network/registry config; `429` rate limit.
- **Relevant env:** `INTERNAL_API_KEY` (for key auth), `VENDOR_SECRET` /
  `STELLAR_ADMIN_SECRET`, `PROPOSAL_REGISTRY_CONTRACT`, Stellar network config,
  Firebase Admin credentials.

### `/api/verify-proposal`

- **Methods:** `GET` (query `hash`) and `POST` JSON `{ "hash": "..." }`;
  `OPTIONS` `200`; others `405`.
- **Auth / rate limits:** none / shared Firestore 30/min/IP (`verify-proposal`);
  no local limiter.
- **Request:**
  - `GET /api/verify-proposal?hash=<64-hex>` (non-string/array query rejected as
    missing).
  - `POST /api/verify-proposal` with JSON object `{"hash":"<64-hex>"}` (requires
    JSON content-type/object).
  - Missing `hash` → `400 {"error":"hash is required"}`; invalid format (after
    stripping optional `0x`, lowercasing) → `400 {"error":"hash must be a 64-hex
    SHA-256"}`.
- **Configuration / registry checks:** `readableProposalRegistries(env)` must be
  non-empty; invalid config or `validateStellarNetworkConfig` failure → `503
  {"error":"Server configuration error","message":...}`. No registry available
  (e.g. mainnet without configured current registry) → `503 {"error":"ProposalRegistry
  is not configured for this network","code":"proposal_registry_unavailable",...}`.
  Testnet reads configured current registry (if any) plus the legacy registry;
  mainnet reads only a configured current registry.
- **Success `200`:**
  - No Firestore proposal with that `pdfHash`:
    ```json
    {
      "status": "not_found",
      "documentHash": "<64-hex>",
      "message": "No proposal with this hash is registered."
    }
    ```
  - Matched on-chain (simulates `get_proposal(proposalId)` via Soroban RPC and
    compares returned hash):
    ```json
    {
      "status": "verified",
      "documentHash": "<64-hex>",
      "anchorTxHash": "<64-hex or empty string>",
      "anchoredAt": "2026-12-18T10:00:00.000Z or empty string",
      "explorerUrl": "https://stellar.expert/explorer/.../tx/<hash> or empty string",
      "contractId": "C...",
      "contractVerified": true,
      "contractStatus": "pending",
      "message": "Hash matches both the registry record and the on-chain proposal."
    }
    ```
    Decodes both legacy string statuses and current enum statuses to lowercase;
    `contractStatus` may be `null`.
  - Firestore record exists but no chain match: `200` with
    ```json
    {
      "status": "pending",
      "documentHash": "<64-hex>",
      "contractVerified": false,
      "message": "Hash registered in the platform but the on-chain anchor has not been confirmed yet."
    }
    ```
- **Errors:** `400` hash/content type/body; `405` method; `429` rate limit;
  `500 {"error":"Verification failed"}`; `503` config/registry. Reads
  `proposals` by `pdfHash` (limit 5) and simulates `ProposalRegistry.get_proposal`
  (no writes, no signatures, no gas spent).
- **Relevant env:** Stellar network/RPC config, `PROPOSAL_REGISTRY_CONTRACT`,
  Firebase Admin credentials.

### `/api/public-proposal`

- **Method:** `POST` JSON object (`OPTIONS` `200`; others `405`).
- **Auth / rate limits:** proposal access token (body) / local 30/min/IP
  (`public-proposal`) + shared 30/min/IP.
- **Request body:**
  - View: `{"token":"<32-128 chars [A-Za-z0-9_-]>"}`
  - Respond: `{"token":"<token>","response":"yes"|"not"|"reschedule"}`
  - Invalid token format → `404 {"error":"Proposal not found"}` (anti-enumeration);
    invalid response value → `400 {"error":"Invalid proposal response"}`.
- **Behavior:**
  - Finds `proposals` where `accessToken == token` (limit 1); missing → `404
    {"error":"Proposal not found"}`.
  - Expiration: `validUntil` if present, otherwise `createdAt` + 10 days;
    non-finite or ≤ now → `410 {"error":"Proposal expired"}` (checked before
    returning or updating).
  - Without `response`: returns only shared fields:
    ```json
    {
      "proposal": {
        "id": "proposal-id",
        "client": "Client name",
        "company": "Optional Company",
        "amount": 100,
        "total": 100,
        "services": ["Design"],
        "response": "yes",
        "validUntil": "2026-12-28T10:00:00.000Z"
      }
    }
    ```
    `company`/`amount`/`total`/`response` are omitted when unavailable/typed
    differently; `services` accepts strings or `{name}` objects, max 100 names,
    and does not expose email/token.
  - With `response`: transaction revalidates token/expiration; if
    `proposal.response` already exists: same value → `200 {"success":true,"response":"<value>"}`,
    different → `409 {"error":"A response is already recorded"}`. Otherwise
    updates proposal `{response, status: accepted|declined|pending,
    responseDate: now ISO, updatedAt: now ISO}` (mapping `yes → accepted`, `not
    → declined`, `reschedule → pending`). If linked `clients/{clientId}` exists,
    updates `{response, responseDate, updatedAt}` plus for `yes` and non-active
    client `{category:"client",stage:"start"}`, or for `not`
    `{category:"not_interested",notInterested:true}`. If that linked client
    exists and the response is `yes`, creates one `tasks` document per proposal
    service: `{title:name,serviceName:name,description:"",status:"available",
    periodicidade:"one_time",clientId,clientName,clientEmail,proposalId,
    createdAt,updatedAt}`.
- **Success `200`:** `{"success":true,"response":"yes"}` (or view shape above).
- **Errors:** `400` invalid response/body; `404` invalid/missing proposal;
  `409` already answered differently; `410` expired; `415` content type; `429`
  rate limit; `500 {"error":"Could not process proposal"}`.
- **Side effects:** reads `proposals`; writes `proposals`, `clients`, `tasks`.
  No on-chain call. Env: Firebase Admin credentials (and shared limiter uses
  Firestore).

### `/api/boveda-claim`

- **Method:** `POST` JSON object (`OPTIONS` `200`; others `405
  {"error":"Method not allowed"}`).
- **Auth / rate limits:** none (the human access code in the body is verified
  server-side) / local 10/15 min/IP (`boveda-claim`) + shared 10/15 min/IP.
- **Server config (safe-by-default):** reads `BOVEDA_CODE_SALT` (hex, 16–64
  bytes), `BOVEDA_CODE_SCRYPT_HASH` (hex, 32–64 bytes), and
  `BOVEDA_VOUCHER_SECRET` (base64url decoding to ≥32 bytes, or hex ≥64 chars).
  Missing/invalid config → `503 {"error":"Verification service unavailable"}`
  before parsing the body or verifying the code.
- **Request body:**
  ```json
  {
    "code": "human access code from the vault setup",
    "recipient": "G...OPTIONALRECIPIENT"
  }
  ```
  - `code`: required non-empty string, trimmed, length ≤ 256; otherwise `400
    {"error":"A valid access code is required"}`.
  - `recipient`: optional; if present must be a valid Stellar `G...` public key
    (base32 + CRC16 check); otherwise `400 {"error":"Invalid recipient address"}`.
- **Verification:** derives `scrypt(code, salt, keyLength=hash.length, {N: 16384,
  r: 8, p: 1, maxmem: 64 MiB})` and compares with `timingSafeEqual`.
  - Mismatch → writes best-effort `boveda_claim_audit` entry
    `{ipHash: sha256(clientIp), outcome: "invalid_code", recipient?, createdAt}`
    and returns `401 {"error":"Invalid access code"}`.
  - Match → writes `boveda_claim_audit` entry with `outcome: "claimed"` and
    returns `200 {"voucher":"<BOVEDA_VOUCHER_SECRET>"}`.
  - Audit entries never contain the access code or voucher; audit write
    failures are swallowed. Unexpected scrypt/handler failure → `503 {"error":"Verification service unavailable"}`.
- **Errors:** `400` code/recipient, `415` wrong content type, `429` rate limit,
  `503` missing/invalid config or verification failure, `405` method.
- **Side effects / contract:** `boveda_claim_audit` Firestore collection only
  (hashed IP, outcome, optional recipient; no raw code/voucher). This backend
  handler does **not** call the Bóveda contract; the browser then submits
  `claim(recipient, voucher_bytes)` where the hardened contract hashes the
  ≥32-byte voucher preimage with SHA-256 and requires match with `CodeHash`
  (`CodeTooShort` error #6 if <32 bytes). The currently deployed testnet vault
  is legacy and a fresh hardened vault deployment/funding is pending; see
  [BOVEDA_DEPLOYMENT.md](BOVEDA_DEPLOYMENT.md) and
  [BOVEDA_MIGRATION.md](BOVEDA_MIGRATION.md).
- **Relevant env:** `BOVEDA_CODE_SALT`, `BOVEDA_CODE_SCRYPT_HASH`,
  `BOVEDA_VOUCHER_SECRET`, Firebase Admin credentials.

## Sales, email, tasks, and commissions

### `/api/quote-request`

- **Method:** `POST` JSON object (`OPTIONS` `200`; others `405`).
- **Auth / rate limits:** none / local 10/hour/IP (`quote-request-ip`), shared
  10/hour/IP (`quote-request-ip`), shared 5/24 hours per normalized email
  (`quote-request-email`). Confirmation email additionally reserves the shared
  `send-email-recipient` budget (3/24 hours per recipient).
- **Request body schema:**
  ```json
  {
    "submissionId": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "name": "Quote Client",
    "email": "client@example.com",
    "phone": "+351 900 123 456",
    "company": "Example Co",
    "website": "example.com",
    "notes": "Please include accessibility work.",
    "salesRepId": "sales-rep-doc-id",
    "services": ["Web design", "Content creation"],
    "marcas": [{ "name": "Example", "social": ["linkedin", "instagram"] }]
  }
  ```
  Validation (invalid → `400 {"error":"<message>"}`):
  - `submissionId`: exactly 32 alphanumeric characters `[A-Za-z0-9]{32}` →
    `"Invalid quote request reference."`
  - `name`: trimmed string, 1..120 chars; `email`: valid normalized single
    email; `phone`: string ≤ 40 chars matching `^[+()\d.\s-]+$` with ≥5 digits.
    Missing/invalid → `"Enter a name, a phone number, and a valid email address."`
  - `company` ≤ 160, `website` ≤ 300, `notes` ≤ 2,000, `salesRepId` ≤ 120;
    too-long/wrong type → `"Company, website, notes or referral exceeds the
    permitted length."`.
  - `website`: optional; if non-empty, relative URLs get `https://`, must parse
    as http(s) without credentials → otherwise `"Enter a valid website address."`
    Stored as canonical `url.href`.
  - `services`: required array of 1..50 non-empty strings each ≤ 120 chars;
    trimmed and deduplicated (`"Select between 1 and 50 services."` /
    `"Invalid service selection."`).
  - `marcas`: optional array (max 10) of `{ name: 1..120 char string, social:
    array (max 6) of "instagram" | "facebook" | "tiktok" | "linkedin" |
    "youtube" | "whatsapp" }`; social values deduplicated.
- **Behavior / side effects:** in a Firestore transaction creates deterministic
  request ID `sol-<submissionId>` and an auto-ID client document:
  - If `requests/sol-<submissionId>` exists: same `submissionHash`
    (`sha256(JSON.stringify(parsedQuote))`) → idempotent `200 {"success":true,
    "requestId":"sol-..."}` (no new client/email); different hash → `409
    {"error":"This quote reference is already in use."}`.
  - If `salesRepId` matches `^[A-Za-z0-9_-]{1,120}$` and
    `salesReps/{id}.active === true`, stores it as `salesRepId` on the contact/
    request; otherwise only stores `referral` if a non-empty `salesRepId` was
    supplied.
  - Creates `clients/{autoId}`: `{ name, email, source: "Simulador",
    company?, website?, salesRepId?, mobile: phone, requestId, category:
    "potential", stage: "no_stage", totalBilled: 0, quoteCount: 0, quoteIds: [],
    proposalIds: [], invoiceIds: [], serviceIds: [], createdAt, updatedAt }`.
  - Creates `requests/sol-<submissionId>`: contact fields plus `phone,
    clientId, status: "pending", submissionHash, services, marcas, notes,
    referral?`.
- **Success `201` (new):**
  ```json
  { "success": true, "requestId": "sol-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" }
  ```
  Duplicate exact retry returns `200` with the same shape.
- **Confirmation email:** on newly created requests, if `RESEND_API_KEY` is set,
  sends via Resend from `Ai Bora <geral@aibora.pt>` subject
  `We received your quote request` with idempotency key
  `quote-confirmation/<requestId>`, after reserving the shared 3/24 h per-email
  `send-email-recipient` budget. Failures are swallowed and logged without
  changing the response.
- **Errors:** `400` validation, `409` submission ID conflict, `415` content
  type, `429` rate limit, `500 {"error":"Could not save your request. Please try
  again."}`.
- **Relevant env:** `RESEND_API_KEY` (optional for confirmation), Firebase
  Admin credentials. No on-chain calls.

### `/api/send-email`

- **Method:** `POST` JSON object (`OPTIONS` `200`; others `405`).
- **Auth:** `x-api-key: $INTERNAL_API_KEY` **or** a valid Firebase ID token
  (`Authorization: Bearer ...`) whose role claim is `admin` or `salesRep`
  (privileged roles). If neither is valid → `403 {"error":"Forbidden:
  privileged role required"}`. (A wrong/missing internal key alone does not
  cause a separate 503 here; it simply falls through to the ID-token check.)
- **Rate limits:** local 30/min/IP (`send-email`), shared 30/min/IP
  (`send-email`), shared 3/24 hours per normalized recipient email
  (`send-email-recipient`).
- **Request body:**
  ```json
  {
    "to": "client@example.com",
    "templateId": "invoice",
    "templateData": {
      "clientName": "Client Name",
      "amount": "€100.00",
      "dueDate": "2026-12-31",
      "invoiceLink": "https://aibora.pt/payment/link-id"
    }
  }
  ```
  - `to`: single valid email, normalized; invalid → `400 {"error":"A single
    valid recipient email is required"}`.
  - `templateId`: must be one of the 19 privileged templates below; otherwise
    `400 {"error":"Template not found"}`:
    `quote-confirmation`, `message-confirmation`,
    `collaborator-confirmation`, `proposal-link`, `proposal-response`,
    `proposal-rejected`, `client-welcome`, `new-collaborator-offers`,
    `task-assigned`, `delivery-approved`, `invoice`, `executor-settlement`,
    `sales-rep-settlement`, `payment-confirmed`,
    `commission-sent-executor`, `commission-sent-sales-rep`,
    `new-collaborator-admin`, `collaborator-access`, `marketing-campaign`.
  - `templateData`: object of template-specific fields (`clientName`,
    `collaboratorName`, `nameTask`, `nameClient`, `amount`, `link*`,
    `proposalLink`, `recordLink`, `invoiceLink`, etc.). Every string leaf is
    HTML-escaped; keys matching `/link|url|href/i` are blanked unless value
    starts with `http://`, `https://`, or `mailto:`. Non-object data is treated
    as `{}`.
- **Success `200`:** `{"success":true,"id":"<Resend message id>"}`.
- **Errors:** `400` recipient/template, `403` authorization, `415` content type,
  `429` rate limit, `500 {"error":"Failed to send email"}` (Resend error) or
  `500 {"error":"Internal server error"}` (unexpected); missing/invalid
  `RESEND_API_KEY` causes delivery to fail as `500`.
- **Side effects / env:** sends one email via Resend from `Ai Bora
  <geral@aibora.pt>`; no Firestore writes; env `RESEND_API_KEY`,
  `INTERNAL_API_KEY`, Firebase Admin credentials. No on-chain calls.

### `/api/task-approve`

- **Method:** `POST` JSON object (`OPTIONS` `200`; others `405`).
- **Auth / rate limits:** admin Firebase ID token (`role === "admin"`; missing
  → `401 {"error":"Authentication required"}`, non-admin → `403 {"error":"Admin
  role required"}`) / local 30/min/IP (`task-approve`) + shared 30/min/IP.
- **Request body:**
  ```json
  {
    "taskId": "task-doc-id",
    "action": "approve",
    "note": "Looks good"
  }
  ```
  - `taskId`: non-empty string without `/`; otherwise `400 {"error":"taskId
    must be a Firestore document ID"}`.
  - `action`: one of `approve`, `reject`, `request_revision`; otherwise `400
    {"error":"action must be one of: approve, reject, request_revision"}`.
  - `note`: optional string (truncated to 500 chars; empty/absent omitted).
- **State machine / behavior:** transaction on `tasks/{taskId}`:
  - missing → `404 {"error":"Task not found"}`.
  - Reviewable statuses: `in_review`, `in_revision`, `submitted`, `assigned`,
    `pending`. A task is also considered not yet reviewable when it is
    `in_revision` after `request_revision` and `deliveryData` is not newer than
    `reviewedAt`. Otherwise `409 {"error":"Task status cannot be reviewed.
    Expected one of: in_review, in_revision, submitted, assigned, pending",
    "currentStatus":"<status>"}`.
  - Maps `approve → approved`, `reject → rejected`,
    `request_revision → in_revision`. Updates `status`, `lastReviewAction`,
    `reviewedBy`, `reviewedAt`, `updatedAt`; on approval also sets `completedAt`,
    `approvedAt`, `dataApproval`; optional `reviewNote`; appends decision
    `{action,note,by,at}` to `reviewHistory` via `arrayUnion`.
- **Success `200`:**
  ```json
  {
    "success": true,
    "taskId": "task-doc-id",
    "action": "approve",
    "previousStatus": "in_review",
    "newStatus": "approved",
    "task": { "...": "updated task document" }
  }
  ```
- **Errors:** `400` taskId/action/body, `401`, `403`, `404`, `409`, `415`,
  `429`, `500 {"error":"Could not review task"}`.
- **Side effects / env:** updates `tasks/{taskId}` only (review metadata stored
  on the task; no `audit_logs` write). No on-chain or payment action. Env:
  Firebase Admin credentials.

### `/api/commission-approve`

- **Method:** `POST` JSON object (`OPTIONS` `200`; others `405`).
- **Auth / rate limits:** admin Firebase ID token (`checkRevoked: true`,
  `role === "admin"`; missing → `401 {"error":"Authentication required"}`,
  non-admin → `403 {"error":"Admin role required"}`) / local 30/min/IP
  (`commission-approve`) + shared 30/min/IP.
- **Request body:**
  ```json
  { "commissionId": "commission-doc-id" }
  ```
  `commissionId` (or alias `id`) required non-empty string without `/`;
  otherwise `400 {"error":"commissionId must be a Firestore document ID"}`.
- **Behavior:** transaction on `commissions/{commissionId}`:
  - missing → `404 {"error":"Commission not found"}`.
  - If already `status: "paid"`:
    - approved by the same admin → idempotent `200` with `alreadyPaid: true` and
      a new `audit_logs` entry (`alreadyPaid: true`);
    - approved by a different admin → `409 {"error":"Commission is not pending
      approval","kind":"conflict","approvedBy":"..."}`;
  - If status is not `pending` → `409 {"error":"Commission is not pending
    approval","kind":"conflict","status":"..."}`.
  - Pending → updates `{status:"paid", approvedBy: uid, approvedAt: now,
    paidAt: now, updatedAt: now}` and creates an `audit_logs` document with
    `{event:"commission-approve", action:"commission-approve", success:true,
    actorUid, actorRole:"admin", targetUid: salesRepId, commissionId,
    invoiceId, salesRepId, approvedBy: uid, approvedAt, timestamp,
    previousStatus:"pending"}`.
  - Failed calls are logged best-effort to `audit_logs` with sanitized fields
    (`success:false`, `reason`, IP, actor/target info) for unauthenticated,
    forbidden, rate-limited, invalid-ID, not-found, conflict, and internal
    errors.
- **Success `200`:**
  ```json
  {
    "success": true,
    "commissionId": "commission-doc-id",
    "status": "paid",
    "approvedBy": "<admin uid>",
    "alreadyPaid": false,
    "commission": { "...": "commission data with paid metadata" }
  }
  ```
- **Errors:** `400` invalid ID/body, `401`, `403`, `404`, `409`, `415`, `429`,
  `500 {"error":"Could not approve commission"}`.
- **Side effects / env:** updates `commissions/{commissionId}`; writes
  `audit_logs`. No on-chain payment is executed by this endpoint (records
  approval/paid state). Env: Firebase Admin credentials.

## Pollar collaborator payouts

### `/api/pollar-register`

- **Method:** `POST` JSON object (`OPTIONS` `200`; others `405`).
- **Auth / rate limits:** any valid Firebase ID token (missing/invalid → `401
  {"error":"Unauthorized: Firebase session required"}`) / local 10/min/IP
  (`pollar-register`) + shared 10/min/IP.
- **Request body:**
  ```json
  {
    "email": "collaborator@example.com",
    "firstName": "Ada",
    "lastName": "Lovelace"
  }
  ```
  - `email` optional; if provided must match `^[^\s@]+@[^\s@]+\.[^\s@]+$`
    otherwise `400 {"error":"Invalid email"}`.
  - `firstName`/`lastName` optional strings passed to Pollar.
  - `externalId` is **never** read from the body; it is derived server-side:
    reuse `collaborators/{session.uid}.pollarExternalId`, or generate
    `pollar_<uid>_<Date.now()>` and persist it (`pollarRegisteredAt: Date`).
- **Success `201`:**
  ```json
  {
    "success": true,
    "userId": "<Pollar user id>",
    "pollarWallet": "G... or null",
    "funded": false,
    "message": "Pollar user registered with custodial wallet"
  }
  ```
- **Errors:** `400` invalid email/body; `401` unauthenticated; `415` content
  type; `429` rate limit; `503 {"success":false,"error":"Pollar is not
  configured","message":"POLLAR_SECRET_KEY is missing on the server."}` when
  `POLLAR_SECRET_KEY` is missing/not starting with `sec_`; Pollar upstream
  errors use the upstream `status` when numeric (otherwise `502`) with
  `{success:false, error: error.code || "POLLAR_REGISTER_FAILED", message:
  error.message || "Failed to register Pollar user"}`.
- **Side effects / external call / env:** reads/creates/merges
  `collaborators/{session.uid}` with `pollarExternalId`, `pollarRegisteredAt`;
  calls Pollar Server API `POST https://server.api.pollar.xyz/v1/users/with-wallet`
  with `x-pollar-api-key: POLLAR_SECRET_KEY` and body
  `{externalId, email, firstName, lastName}`. Env: `POLLAR_SECRET_KEY`
  (server-only), Firebase Admin. No on-chain call.

### `/api/pollar-verify`

- **Method:** `POST` JSON object (`OPTIONS` `200`; others `405`).
- **Auth / rate limits:** any valid Firebase ID token (missing/invalid → `401
  {"error":"Unauthorized: Firebase session required"}`) / local 10/min/IP
  (`pollar-verify`) + shared 10/min/IP.
- **Request body:**
  ```json
  { "token": "<Pollar SDK access token>" }
  ```
  `token` required non-empty string (trimmed); missing/invalid → `400 {"error":"token
  is required"}`.
- **Behavior:** requires `POLLAR_SECRET_KEY` configured (`503` otherwise) and an
  existing `collaborators/{session.uid}` document with truthy `pollarExternalId`
  (otherwise `422 {"error":"Pollar not configured","message":"Your Pollar
  account is not yet registered. Call /api/pollar-register first."}`). Calls
  Pollar Server API `POST /tokens/verify` with `{token}` to validate the token.
- **Success `200`:**
  ```json
  {
    "success": true,
    "userId": "<Pollar user id>",
    "network": "testnet",
    "wallet": { "...": "Pollar wallet object or null" },
    "profile": { "...": "Pollar profile or null" }
  }
  ```
- **Errors:** `400` missing token/body; `401`; `415`; `422` unregistered
  collaborator; `429`; `503` not configured; Pollar upstream errors use numeric
  upstream status or `502`, `{success:false, error: error.code ||
  "POLLAR_VERIFY_FAILED", message}`.
- **Side effects / env:** reads `collaborators/{session.uid}`; no writes; calls
  Pollar `/tokens/verify`. Env: `POLLAR_SECRET_KEY`, Firebase Admin. No on-chain
  call.

## Privileged server-to-server routes

### `/api/set-admin-claim`

- **Method:** `POST` JSON object (`OPTIONS` `200`; other methods `405
  {"error":"Method not allowed"}`, audited). Security headers only; no CORS
  headers (server-to-server route).
- **Auth:** **both** required:
  1. `x-api-key: $INTERNAL_API_KEY` (missing server key → `503 {"error":"Endpoint
     disabled","message":"INTERNAL_API_KEY is not configured on the server."}`;
     wrong/missing header → `401 {"error":"Unauthorized"}`);
  2. `Authorization: Bearer <Firebase ID token>` with revoked-token check whose
     server-assigned role claim is already `admin` (missing/invalid → `401
     {"error":"Authentication required"}`; non-admin → `403 {"error":"Admin
     role required"}`).
- **Rate limits:** local 3/hour/IP (`set-admin-claim`) + shared 3/hour/IP.
- **Request body:**
  ```json
  {
    "email": "target@example.com",
    "role": "salesRep",
    "force": false
  }
  ```
  - Target: `uid` (non-empty string) or `email` (valid normalized single email);
    if both supplied `uid` takes precedence. Neither → `400 {"error":"uid or
    email is required"}`; invalid `uid` → `400 {"error":"uid must be a
    non-empty string"}`; invalid email → `400 {"error":"Invalid email"}`.
  - `role`: optional; default `admin`; must be `admin`, `salesRep`, or `client`
    (`400 {"error":"role must be one of: admin, salesRep, client"}`).
  - `force`: must be boolean `true` to overwrite a different existing role;
    otherwise `409 {"error":"Role conflict","message":"User already has role
    '<existing>'. Pass force=true to overwrite."}`.
  - Self-demotion guard: target uid equal to caller uid with role not `admin`
    → `400 {"error":"Admins cannot demote their own admin role"}` (cannot be
    bypassed with `force`).
- **Behavior / side effects:** looks up target Firebase Auth user by uid/email
  (`auth/user-not-found` → `404 {"success":false,"error":"User not found"}`);
  preserves existing custom claims and sets `role` via
  `auth.setCustomUserClaims(targetUid, {...existingClaims, role})`. Every POST
  call (including failures) writes an `audit_logs` document through
  `writeAuditLog` with `{event:"set-admin-claim", action:"set-admin-claim",
  success, actorUid, actorRole, targetUid, targetEmail, role, ip, timestamp,
  reason?/extra}`. Target must refresh/re-authenticate for the claim to take
  effect.
- **Success `200`:**
  ```json
  {
    "success": true,
    "uid": "<target uid>",
    "email": "target@example.com",
    "role": "salesRep",
    "previousRole": "client",
    "message": "Custom claim role='salesRep' set. User must re-authenticate (or call getIdToken(true)) for it to take effect."
  }
  ```
  (`previousRole` is `null` when none existed.)
- **Errors:** `400` target/role/self-demotion/body, `401`, `403`, `404`, `405`,
  `409` role conflict, `415`, `429`, `500 {"success":false,"error":"Internal
  server error"}`; `503` when `INTERNAL_API_KEY` is unset.
- **Relevant env:** `INTERNAL_API_KEY`, Firebase Admin credentials. No
  on-chain call. First admin must be bootstrapped out-of-band:
  `node back/scripts/bootstrap-admin.mjs <email|--uid>`; see
  [ADMIN_BOOTSTRAP.md](ADMIN_BOOTSTRAP.md).

### `/api/sign-and-submit`

- **Method:** `POST` JSON object (`OPTIONS` `200`; others `405 {"error":"Method
  not allowed"}`).
- **Auth / rate limits:** `x-api-key: $INTERNAL_API_KEY` (missing server key →
  `503 {"error":"Endpoint disabled","message":"INTERNAL_API_KEY is not configured
  on the server."}`; invalid → `401 {"error":"Unauthorized"}`) / local 20/min/IP
  (`sign-and-submit`) + shared 20/min/IP (checked after config/network
  validation).
- **Request body:**
  ```json
  {
    "operation": "store_proposal",
    "proposalId": "proposal-id",
    "pdfHash": "abababababababababababababababababababababababababababababababab",
    "amount": 12.5,
    "network": "testnet"
  }
  ```
  - `operation`: optional; only `store_proposal` is supported (default
    `store_proposal`); unknown → `400 {"error":"Unknown operation","supported":["store_proposal"]}`.
  - `proposalId`: required non-empty string; `pdfHash`: required string,
    normalized lowercase with optional `0x` stripped to a 64-hex SHA-256;
    `amount`: required positive finite number converted to safe positive
    stroops (`round(amount * 1e7)`). Missing/wrong types → `400 {"error":"Missing
    parameters for store_proposal","required":["proposalId","pdfHash","amount"]}`;
    invalid amount → `400 {"error":"Invalid amount"}`; invalid hash → `400
    {"error":"Invalid pdfHash (expect SHA-256 hex)"}`.
  - `network` (optional): `testnet` or `mainnet` (case-insensitive). Also
    accepts `x-stellar-network` header. Invalid/empty header/body selector →
    `400 {"error":"Invalid x-stellar-network header","supported":["testnet","mainnet"]}`
    or `400 {"error":"Invalid network parameter","supported":["testnet","mainnet"]}`;
    unsupported value → `400 {"error":"Unsupported Stellar network","message":"Supported
    networks are \"testnet\" and \"mainnet\".","supported":["testnet","mainnet"]}`;
    both provided and different → `400 {"error":"Conflicting network selectors"}`;
    supported value not matching configured `STELLAR_NETWORK` → `403
    {"error":"Network mismatch","message":"This endpoint is configured for
    Stellar <configured>; refusing <requested>."}`.
  - Mainnet guard: if configured network is mainnet and
    `ALLOW_MAINNET_SIGNING?.trim().toLowerCase() !== "true"` → `403 {"error":"Mainnet
    signing disabled","message":"Server-side mainnet signing requires explicit
    server opt-in."}` before any RPC call.
- **Validation / config errors:**
  - invalid Stellar network config → `503 {"error":"Server configuration error","message":...}`;
  - unavailable ProposalRegistry → `503 {"error":"ProposalRegistry is not
    configured for this network","code":"proposal_registry_unavailable","message":...}`;
  - missing/invalid signing key (`VENDOR_SECRET || STELLAR_ADMIN_SECRET` must be
    a valid Ed25519 secret seed) → `500 {"error":"Server configuration error","message":"Signing key not available. Please use Freighter wallet for client-side signing."}`;
  - `validateStellarNetworkConfig()` mainnet strict checks happen before signing.
- **Contract call / flow:** never signs arbitrary client XDR. Builds a single
  server-side `ProposalRegistry.store_proposal` invocation:
  - current ABI 5-arg `store_proposal(admin, id, clientRef, pdf_hash, amount)`;
  - legacy testnet fallback 4-arg `store_proposal(id, clientRef, pdf_hash,
    amount)` (hashed client reference, warning logged).
  Calls Soroban RPC: `getAccount(publicKey)` → failure `500 {"error":"Account not
  found","message":"Server account not funded on Stellar <network>...","publicKey":...}`;
  builds transaction fee `100000`, timeout 60 s; simulates (error → `400
  {"error":"Transaction simulation failed","details":...}`); prepares, signs,
  sends (status `ERROR` → `500 {"error":"Transaction submission failed","details":...}`);
  polls `getTransaction` up to 30 × 2 s; non-`SUCCESS` final status → `500
  {"error":"Transaction failed","status":...,"txHash":...}`. Unexpected errors
  → `500 {"error":"Transaction processing failed","message":...}` (secret
  substrings masked).
- **Success `200`:**
  ```json
  {
    "success": true,
    "txHash": "<64-hex>",
    "explorerUrl": "https://stellar.expert/explorer/testnet/tx/<hash>",
    "status": "SUCCESS",
    "signer": "GABCDEFGHI...",
    "method": "server-side"
  }
  ```
- **Audit / side effects:** every POST outcome (including auth failures, bad
  JSON, network/config/mainnet errors, validation failures, rate limits, RPC
  failures, success) writes a best-effort entry to `audit_logs` via
  `writeAuditLog` with a 1-second timeout (audit failure never blocks the
  response). Fields: `event: "sign-and-submit"`, `action: "sign_and_submit"`,
  `actor: "internal-api-key" | "unauthenticated"`, truncated 12-hex SHA-256
  key fingerprint (non-secret), `operation`, `proposalId` truncated, normalized
  `pdfHash`/`hash`, `network`, `requestedNetwork`, `success`, `reason`,
  `statusCode`, `txHash`, sanitized `error` (≤200 chars), `timestamp`, and
  `durationMs`. Secrets, `INTERNAL_API_KEY`, private keys, tokens, signed
  envelopes, and XDR are never logged. No other Firestore writes.
- **Relevant env:** `INTERNAL_API_KEY`, `VENDOR_SECRET` (or fallback
  `STELLAR_ADMIN_SECRET`), `STELLAR_ADMIN_SECRET`, `PROPOSAL_REGISTRY_CONTRACT`,
  `STELLAR_NETWORK`, `ALLOW_MAINNET_SIGNING`, Stellar network/contract envs
  (mainnet strict validation requires `VENDOR_PUBLIC`/`VENDOR_SECRET`,
  `STELLAR_ADMIN_PUBLIC`/`STELLAR_ADMIN_SECRET`, `PROPOSAL_REGISTRY_CONTRACT`,
  `PAYMENT_SPLITTER_CONTRACT`, `USDC_CONTRACT_ID`, `AGENT_REGISTRY_CONTRACT`),
  Firebase Admin credentials.
- **Related:** [SIGNING_ENDPOINT.md](SIGNING_ENDPOINT.md).

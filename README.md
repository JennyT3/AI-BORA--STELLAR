# AI BORA — Agentic Payments on Stellar

[![Live demo](https://img.shields.io/badge/Live%20demo-ai--bora--stellar.vercel.app-ff6f2e?style=for-the-badge)](https://ai-bora-stellar.vercel.app)
[![Stellar testnet](https://img.shields.io/badge/Stellar-testnet%20explorer-08b6e6?style=for-the-badge)](https://stellar.expert/explorer/testnet/contract/CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P)

**AI agents and clients pay service providers on Stellar, automatically.** Autonomous testnet XLM agent payments over the HTTP 402 **x402** protocol, and client invoice payments in testnet USDC escrowed by a Soroban `PaymentSplitter` contract with an on-chain 70/30 split.

> **Network status:** Everything in this repository defaults to **Stellar testnet** (testnet XLM / testnet USDC, Friendbot for demo wallets). Mainnet deployment has **not** been performed and remains blocked on the checklist gates, deployer funds/key custody, production env/secrets verification, and review; see [docs/MAINNET_CHECKLIST.md](docs/MAINNET_CHECKLIST.md), [docs/RELEASE_CHECKLIST.md](docs/RELEASE_CHECKLIST.md), [docs/ROADMAP.md](docs/ROADMAP.md), [docs/NETWORK_CONFIG.md](docs/NETWORK_CONFIG.md), and issues #131 / #125.
>
> **Deployed-ABI warning:** The contract IDs below are the **last deployed testnet IDs** and predate the current merged source ABI. `PaymentSplitter` takes `__constructor(admin, split_bps)`, adds received-payment escrow/refund functions (`record_received_payment`, `record_received_and_split`, and `cancel_payment` refunding the stored payer), stores `status` as the constrained `PaymentStatus` enum (`Pending`/`Completed`/`Cancelled`) with compatibility `get_status -> Option<String>` plus typed `get_payment_status -> Option<PaymentStatus>`, and exposes `contract_version()` / `contract_info()` returning `ContractMetadata { name: "payment_splitter", version: "1.0.0" }`. `ProposalRegistry` stores `Proposal.status` as the constrained `ProposalStatus` enum (`Pending`/`Accepted`/`Rejected`/`Paid`/`Completed`); `update_status` validates the exact lowercase string API, `get_status` returns the lowercase compatibility string while `get_proposal_status` returns the typed enum, the status event struct is renamed `ProposalStatusEvent` with the same wire topics/data, and `contract_version()` / `contract_info()` return `ContractMetadata { name: "proposal_registry", version: "1.0.0" }`. `AgentRegistry` adds id-based `register_agent`/`verify_agent` and renames the legacy API to `register_agent_profile`; `record_payment(admin, agent, amount, reference, tx_hash)` enforces a unique 1–128-byte `reference` and 64-character lowercase hex `tx_hash`, stores `PaymentRecord { agent, amount, tx_hash }` under `PaymentReference(reference)`, exposes `payment_exists`/`get_payment_by_reference`, and emits `AgentPaid { agent, amount, reference, tx_hash }`. `Bóveda` requires a ≥32-byte voucher preimage and verifies human access codes off-chain with scrypt. The enum storage layout change means the affected contracts need a **fresh rebuild/redeploy** (do not reuse old persistent payment/proposal records), and backend/frontend env IDs must be updated before live use. Proposal anchoring on testnet currently works through explicit legacy 4-arg compatibility with the deployed `ProposalRegistry` (hashed client reference, never email) while the current-ABI redeploy remains pending; the legacy contract is permissionless, so those anchors are best-effort and a fresh current-ABI deployment is still required for admin-gated writes and mainnet. `contracts/check-deployment.mjs` optionally verifies Bóveda via `BOVEDA_CONTRACT_ID` (alias `BOVEDA_CONTRACT`) using the actual Wasm output `aibora_boveda.wasm` (also accepts `boveda.wasm` as fallback), and `contracts/verify-expected-interface.mjs` checks the ProposalRegistry/PaymentSplitter manifest. Until compatible contracts are deployed, `/api/stellar-pay` intentionally returns `503 split_unavailable`. The x402 demo/CLI is independent of contract deployment and works against testnet Horizon. See [docs/CONTRACT_INTERFACES.md](docs/CONTRACT_INTERFACES.md), [docs/PROPOSAL_REGISTRY_STATUS.md](docs/PROPOSAL_REGISTRY_STATUS.md), [docs/AGENT_ACCOUNTING.md](docs/AGENT_ACCOUNTING.md), and [docs/BOVEDA_DEPLOYMENT.md](docs/BOVEDA_DEPLOYMENT.md).

**Live app:** https://ai-bora-stellar.vercel.app · **Agent demo:** https://ai-bora-stellar.vercel.app/agent-x402-demo · **Testnet explorer:** [PaymentSplitter contract](https://stellar.expert/explorer/testnet/contract/CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P)

## Screenshots

![AI BORA landing page](docs/screenshots/desktop-home.png)

![Live demo: agent payment confirmed on Stellar testnet](docs/screenshots/demo.gif)

| Live demo, payment confirmed | Landing on mobile |
|---|---|
| ![Live demo with a confirmed payment](docs/screenshots/desktop-demo-confirmed.png) | <img src="docs/screenshots/mobile-home.png" alt="Landing page on mobile" width="300"> |

### Demo video (pending upload)

The 2-minute walkthrough script/storyboard is in [docs/DEMO_VIDEO_SCRIPT.md](docs/DEMO_VIDEO_SCRIPT.md). **No demo video has been recorded or uploaded yet** (issue #130); recording/editing/uploading to YouTube or Loom and replacing this note with the public link are still external manual tasks.

## What it does

- **Agent payments (testnet XLM, real x402 protocol).** An AI agent requests a service at `GET /api/x402/:service`, receives **HTTP 402 Payment Required** with payment headers (`X-Payment-Amount`, `X-Payment-Asset`, `X-Payment-Destination`, `X-Payment-Memo-Hash`, `X-Payment-Order-Id`, `X-Payment-Network`), pays the exact XLM amount to `VENDOR_PUBLIC` with the supplied hash memo, and retries with `X-Payment: <txHash>` plus `X-Payment-Order-Id`. The provider verifies the Horizon transaction (successful, single native XLM payment, exact price, destination, memo hash) and returns **200 OK** with actual service content; replay/conflict returns `409`. Services and fixed prices live in `back/handlers/x402-provider.ts`: `marketing-plan` (alias `marketing-brief`) `0.05 XLM` → 5-bullet marketing brief; `sales-script` `0.03 XLM` → 10-line sales script; `contract-draft` `0.10 XLM` → service agreement template. The browser demo at `/agent-x402-demo` runs the full protocol with a temporary testnet wallet funded by Friendbot and displays the HTTP exchange log and delivered output; it enforces a **30-second timeout per request and overall** via `AbortController`, has a **Cancel** button, shows the dynamic network label (`testnet`/`mainnet`) in copy and progress, and displays the exact messages **`Demo timed out — Stellar testnet may be slow, try again`** / **`Demo cancelled.`** (#181). The CLI (`ai/agent.ts`) runs the same protocol from a terminal. **AI generation:** service content is **deterministic templates by default** (free fallback, exact outputs shown below). When server-only `LLM_API_KEY` (or `OPENAI_API_KEY`) is configured, the provider can generate content with an OpenAI-compatible Chat Completions API (`LLM_API_URL` default `https://api.openai.com/v1/chat/completions`, `LLM_MODEL` default `gpt-4o-mini`, `LLM_TIMEOUT_MS` default `15000` ms, capped at `120000`) and falls back to the templates on missing key/error/timeout/malformed output; responses include `generatedBy: "llm"|"template"`, `model`, and `metadata`. Only static service prompts (no user input, client PII, or secrets) are sent to the configured provider when a key is set; costs vary by provider/model and are billed to the operator key, templates are free, and no key is ever sent to the browser/CLI. See [docs/LLM_GENERATION.md](docs/LLM_GENERATION.md) and [docs/X402_PROTOCOL.md](docs/X402_PROTOCOL.md).
- **Client invoices (testnet USDC, contract escrow + split).** An authenticated client signs in with a magic link and pays an invoice on `/payment/:id`. Freighter signs a **Soroban USDC SAC transfer** (`invokeHostFunction` → `transfer`) sending the invoice amount directly to the `PaymentSplitter` contract — not to the vendor wallet. The backend verifies the signed transfer arguments (source client, USDC SAC contract, `from` client, `to` splitter contract, exact amount), submits it to Horizon, claims replay protection in `used_memos` and `used_payment_txs/{txHash}`, marks the invoice paid with `paymentEscrow: true` / `payerAddress`, and calls `record_received_and_split` with vendor admin auth: 70% company / 30% collaborator (or 100% to the vendor when there is no collaborator, by setting both recipients to the vendor). Allocation is stored per payment in contract escrow using the contract's configured split ratio (default 7000 bps).
  - **Escrow refunds.** Admins see an **Escrow payments & refunds** card on the admin dashboard (`front/src/components/admin/EscrowRefunds.tsx`). **Refund / Cancel** calls `POST /api/stellar-pay` with `{ "action": "refund", "invoiceId": "<id>" }` as an admin; the backend verifies the splitter ABI and contract status and calls `cancel_payment(vendor, invoiceId)`, which refunds the stored on-chain `payer_address` (the client wallet for escrowed payments). Eligibility: completed splits are irreversible (`409`); pending/failed splits and unrecorded escrow deposits can be refunded (an unrecorded deposit is first recorded with `record_received_payment` using the stored payer, then cancelled); invoice becomes `cancelled` / `splitStatus: "refunded"`, payment links are cancelled, paid tasks return to `approved`, and `audit_logs/refund-<invoiceId>` is written. Legacy admin-funded splitter payments refund the stored admin, not a client. See [docs/ESCROW_REFUND.md](docs/ESCROW_REFUND.md).
  - **EUR → USDC conversion.** New invoices default to `currency: "EUR"`. Invoice creation stores `amountEUR`, `amountUSDC`, `exchangeRate`, `rateTimestamp`, and `rateSource` from the backend proxy `GET /api/exchange-rate?from=EUR&to=USD` (Coinbase spot EUR/USD, 60-second cache, 5-second timeout, no new env vars). Checkout (`GET`) and payment submission (`POST`) re-fetch a fresh live rate and reject if it moved more than **2%** from the invoice rate (`409 exchange_rate_changed`, `422 invalid_exchange_rate`, `503 exchange_rate_unavailable`). `/payment/:id` shows both the EUR total and converted USDC amount plus rate source/timestamp. Legacy USD invoices and invoices missing `currency` remain 1:1 USD→USDC with no rate call. See [docs/EXCHANGE_RATE.md](docs/EXCHANGE_RATE.md).
- **Proposals.** The API anchors a proposal PDF SHA-256 hash on `ProposalRegistry` (`store_proposal`); `/verify/:hash` reads it back from both Firestore and the contract to authenticate a document. The on-chain `client_ref` is hashed (no client PII on-chain). On testnet, the backend uses explicit legacy compatibility for the currently deployed 4-arg legacy `ProposalRegistry` (hashed client reference, never client email) when `PROPOSAL_REGISTRY_CONTRACT` is unset/legacy, so testnet anchoring works against the legacy contract and logs a warning; that legacy contract has no admin argument and is permissionless, so entries are best-effort and server-side role/API-key gating plus Firestore hash/amount verification remain the trust boundary. Mainnet never falls back and requires a configured current-ABI registry (`503 proposal_registry_unavailable` otherwise); a fresh current-ABI `ProposalRegistry` deploy is still required for admin-gated, unique on-chain writes and before mainnet. See [docs/PROPOSAL_REGISTRY_STATUS.md](docs/PROPOSAL_REGISTRY_STATUS.md).
- **Bóveda (auxiliary vault).** The `/boveda` page (English UI) posts `{ code, recipient }` to `POST /api/boveda-claim`. The backend verifies the human access code server-side with **scrypt** (`N=16384, r=8, p=1`, timing-safe compare) against `BOVEDA_CODE_SCRYPT_HASH`/`BOVEDA_CODE_SALT`, applies in-memory + Firestore-backed rate limits (10 requests / 15 minutes per IP), writes `boveda_claim_audit` entries (hashed IP, outcome, optional recipient; never the code or voucher), and on success returns the high-entropy CSPRNG voucher from `BOVEDA_VOUCHER_SECRET`. The frontend submits `claim(recipient, voucher_bytes)`; the hardened contract hashes the preimage with SHA-256, **requires at least 32 bytes** (`CodeTooShort`, error #6), releases the full vault balance once, and allows admin `cancel` recovery for unclaimed vaults. If `BOVEDA_CODE_SALT`, `BOVEDA_CODE_SCRYPT_HASH`, or `BOVEDA_VOUCHER_SECRET` is missing/invalid, `/api/boveda-claim` returns `503` and no voucher is released. The page clearly flags the current legacy testnet v1 vault (already claimed, **0 XLM remaining**) and states that a fresh hardened v2 vault deployment and funding are still required before claims work; v2 is not live yet. Generate fresh credentials with `node scripts/boveda-setup.mjs`; existing legacy vaults must be cancelled and migrated to a fresh hardened deployment — see [docs/BOVEDA_MIGRATION.md](docs/BOVEDA_MIGRATION.md) and [docs/BOVEDA_DEPLOYMENT.md](docs/BOVEDA_DEPLOYMENT.md).
- **Pollar collaborator payout.** Provisions a Pollar custodial Stellar wallet for collaborators to receive their 30% USDC share, and opens a Pollar SEP-24 off-ramp flow from `/collaborator/:id` (“Cash out with Pollar”) to convert USDC to local currency.
- **Wallet UX, CSP & schema hardening.** The Freighter hook disconnects by clearing local wallet state without a page reload, re-reads account/network changes on focus/visibility, shows whether Freighter's active network matches the app network (with a mismatch warning), and displays the native XLM balance with loading/refresh/unavailable states. The production **Content Security Policy is defined once** in `front/vercel.json` (no CSP `<meta>` tag in `front/index.html`, no `'unsafe-eval'`/script `'unsafe-inline'`, exact Firebase/Stellar/Pollar origins including `https://sdk.api.pollar.xyz`; see [docs/CSP.md](docs/CSP.md)). Firestore rules validate the `stellar_wallets`, `payments`, and `delegation_requests` schemas (owner binding, immutable fields, status transitions; see [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md)).
- **API security headers (#178).** Every API response — via `back/vercel.json` headers for `/api/:path*` and the shared `applySecurityHeaders`/`applyCors` code in `back/api/_lib/security.ts` (also used by local dev) — receives `Cache-Control: no-store`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Strict-Transport-Security: max-age=31536000; includeSubDomains`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: camera=(), microphone=(), geolocation=()`. The CORS allowlist (`ALLOWED_ORIGINS` + defaults) is preserved. See [docs/CSP.md](docs/CSP.md#api-security-headers-178).
- **Firestore indexes, TTL & config validation (#186).** `back/firestore.indexes.json` defines **14 composite indexes** wired through `firebase.json` (`firestore.rules` → `back/firestore.rules`, `firestore.indexes` → `back/firestore.indexes.json`). `node scripts/validate-firestore-config.mjs` validates JSON shape, config links, and the required index set; CI runs it in the `firestore-rules` job before emulator tests, and backend tests assert the same set. TTL policies are documented for `api_rate_limits.expiresAt`, `client_logins.expireAt`, and `staff_passkey_challenges.expiresAt` (project-level commands in [docs/FIRESTORE_OPERATIONS.md](docs/FIRESTORE_OPERATIONS.md)); TTL deletion is asynchronous (up to 24 h) and never used for authorization. `used_memos` and `used_payment_txs` are deliberately **not** TTL-managed because they are permanent replay-protection claims.
- **Honest landing & UI (#162/#171–#175/#187/#189).** The landing page has at most **2 demo CTAs**; the client USDC invoice card is clearly marked **“Redeploy pending — not yet available on testnet”** with the `/api/stellar-pay` `503 split_unavailable` explanation rather than promising a live flow. A single Horizon scan powers both the live metrics and recent-payments table so numbers cannot diverge, and the distinct-sender metric is labeled **“Unique paying wallets”** (distinct sender addresses including temporary demo wallets — not “agents”). The Freighter wallet CTA is hidden on `/agent-x402-demo`, and Freighter copy is scoped to client USDC invoices (the XLM demo needs no wallet extension). The header network badge is always visible, Bóveda is in English with the legacy v1 claimed notice, and the landing page includes a planned-business-model note linking to [docs/BUSINESS_MODEL.md](docs/BUSINESS_MODEL.md) (pre-revenue; no fee/subscription enabled).
- **Accessibility & responsive admin (#53/#184).** `front/src/components/ModalDialog.tsx` uses a native `<dialog>` with `role="dialog"`, `aria-modal="true"`, initial focus, a Tab focus trap, Escape/backdrop close, and focus restoration to the opener. Modals/Kanban/sidebar use semantic `<button>`/row controls with accessible labels; the admin chat panel is capped at `min(360px, calc(100vw - 32px))`, and the Kanban board sits in a keyboard-focusable horizontal scroll wrapper (`role="region"`, `maxWidth: 100%`). Responsive layout was verified at **375 / 800 / 1280 px** widths; full manual browser smoke ([docs/TEST_CHECKLIST.md](docs/TEST_CHECKLIST.md)) remains pending.

## Business Model & Sustainability

AI BORA is currently a **pre-revenue testnet project**: the demo and repository are free to use, there are no paying customers, and no revenue has been collected to date. The planned revenue model has two concrete parts: a **proposed 1.0% platform fee on successfully settled invoice volume** (only on paid invoices that complete escrow/split; failed, cancelled, or refunded invoices would not be charged), and a **planned SaaS subscription for the agent tier** (proposed at **US$49/month per workspace**) for teams that need higher x402 agent-payment volume, hosted analytics, and priority support. Both mechanisms are **planned and not yet enabled**: no fee logic exists in the Soroban contracts, backend, or billing flows, and enabling either requires pricing/terms review, billing implementation, and a contract/API change review. Key cost drivers to measure before launch are Stellar RPC/Horizon usage, Vercel and Firebase hosting, transactional email (Resend), monitoring/security maintenance, and support. We will validate the model with real metrics — settled invoice volume, number of paying vendors, repeat usage, paid x402 agent requests, free-to-paid conversion, churn, support cost, and infrastructure cost per 1,000 invoices/requests — before making any revenue claims. See [docs/BUSINESS_MODEL.md](docs/BUSINESS_MODEL.md) for the full assumptions, metrics, and gating checklist.

## Architecture

**Money flow (Stellar testnet):**

```text
CLIENT INVOICE FLOW (testnet USDC, contract escrow)
┌──────────────────────┐   GET /api/stellar-pay    ┌──────────────────────────┐
│ Browser /payment/:id │ ─────────────────────────▶ │ back/ Vercel API         │
│ (Firebase client)    │ ◀── EUR→USDC quote +      │ (Firebase ID token;      │
└──────────┬───────────┘     contract recipient     │  Coinbase rate proxy)    │
           │ Freighter signs USDC SAC transfer      └────────────┬─────────────┘
           │ (invokeHostFunction transfer → contract)             │
           ▼                                                      ▼
┌───────────────────────────────┐  POST /api/stellar-pay  ┌──────────────────────────┐
│ Stellar Horizon (testnet)     │ ◀────────────────────── │ Validates transfer args,  │
│ USDC SAC + Soroban            │  (signed XDR)           │ claims used_memos +       │
└──────────────┬────────────────┘                         │ used_payment_txs/{hash},  │
               │                                          │ submits, settles invoice  │
               ▼                                          └────────────┬─────────────┘
┌───────────────────────────────┐   record_received_and_split (VENDOR_SECRET)         │
│ PaymentSplitter (Soroban)     │ ◀─────────────────────────────────────────────────┘
│ holds escrowed client USDC    │  70% USDC → vendor / 30% USDC → collaborator
│ stores payer_address          │      (or 100% vendor when no collaborator)
└──────────────┬────────────────┘
               │ Admin refund: POST /api/stellar-pay {action:"refund", invoiceId}
               ▼ cancel_payment(vendor, invoiceId) → full USDC refund to stored payer_address
        ▲
        └── 30% collaborator share ──▶ Collaborator / Pollar wallet (/collaborator/:id)
                                          └─ "Cash out with Pollar" → SEP-24 fiat off-ramp

AGENT PAYMENT FLOW (testnet XLM, x402)
┌────────────────────────────────┐   GET /api/x402/:service       ┌─────────────────────────┐
│ /agent-x402-demo or ai/agent.ts│ ─────────────────────────────▶ │ back/ x402 provider     │
│ (temporary testnet wallet)     │ ◀── 402 Payment Required +     │ verifies Horizon tx,    │
└──────────┬─────────────────────┘     X-Payment-* headers       │ claims used_memos       │
           │ signs/submits XLM payment + hash memo                 └────────────▲────────────┘
           ▼                                                         retry with   │ 200 OK content
┌───────────────────────────────┐   X-Payment: <txHash>            X-Payment-Order-Id
│ Stellar Horizon (testnet)     │ ────────────────────────────────────────────────┘
│ vendor VENDOR_PUBLIC          │
└───────────────────────────────┘
```

More detailed sequence diagrams, exact contract functions/events/storage, refund/EUR/x402/Bóveda behavior, and deployment topology are in **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

**Monorepo layout:**

```text
front/       React 19 + Vite 6 + TypeScript SPA (Vercel)
back/        Node.js serverless API + Firestore + Firebase Admin (Vercel)
contracts/   Soroban smart contracts (Rust, Soroban SDK v30)
ai/          Autonomous payment agent CLI (Node.js / TypeScript, real x402)
docs/        Architecture, threat model, milestones, checklists, demo script, runbooks, screenshots
```

## Tech stack

| Layer | Stack |
|---|---|
| **Smart contracts** | Rust + Soroban SDK (`contracts/payment_splitter`, `proposal_registry`, `agent_registry`, `boveda`) |
| **Frontend** | React 19 + Vite 6 + TypeScript, Wouter, Framer Motion, Tailwind CSS |
| **Backend** | Node.js serverless functions on Vercel, Firebase Admin SDK |
| **Auth** | Firebase Auth (custom claims) + WebAuthn passkeys (`@simplewebauthn`) + magic-link client login (URL fragment, 5-minute single-use token) |
| **Payments** | USDC on Stellar testnet escrowed by `PaymentSplitter` + Freighter wallet (`@stellar/freighter-api`), Horizon/Soroban RPC; Coinbase EUR/USD rate proxy; `@stellar/stellar-sdk` pinned exact `17.4.0` across front/back/ai |
| **Collaborator payout** | Pollar (`@pollar/core` + Pollar Server API) — SEP-24 fiat off-ramp |
| **Agent payments** | HTTP 402 x402 protocol on Stellar (XLM + hash memo; `/api/x402/:service` implemented) |
| **Database / infra** | Firebase Firestore, Vercel, GitHub Actions CI (pinned Vercel CLI, deploy smoke tests), commit-quality hooks/workflow |

## Quick start (under 10 minutes)

**Prerequisites:** Node.js **24.24.0** (exact CI and [`.nvmrc`](.nvmrc) pin; `back/package.json` engines require `>=22.15.0`), npm, git. `@stellar/stellar-sdk` is pinned exact **17.4.0** across `front`, `back`, and `ai` (no caret). Rust **1.95.0** with the `wasm32v1-none` target (pinned in [`contracts/rust-toolchain.toml`](contracts/rust-toolchain.toml); run Cargo inside `contracts/` so rustup selects it automatically), Stellar CLI **30.0.1** (exact CI pin with SHA-256 verification; v30+ is required to build WASM with `soroban-sdk = "=30.0.0"`), and the pinned SDK are only needed for contract tests/deployments; Java 21 is only needed for Firestore emulator tests. See [docs/RUST_TOOLCHAIN.md](docs/RUST_TOOLCHAIN.md) and [docs/REPO_HYGIENE.md](docs/REPO_HYGIENE.md).

```bash
git clone https://github.com/JennyT3/AI-BORA--STELLAR.git
cd AI-BORA--STELLAR

# Install frontend + backend + optional agent CLI
npm --prefix front install
npm --prefix back install
npm --prefix ai install

# Environment templates (fill in values; never commit .env.local)
cp front/.env.example front/.env.local
cp back/.env.example back/.env.local
cp ai/.env.example ai/.env

# Terminal 1 — frontend at http://localhost:5173
npm --prefix front run dev
# Terminal 2 — backend at http://localhost:3001 (Vite proxies /api there)
npm --prefix back run dev
```

- The landing page is static and needs no Firebase. `/agent-x402-demo` runs against the backend, so it requires the backend with `VENDOR_PUBLIC` and Firebase Admin credentials configured (for `used_memos` replay claims and shared rate limits) plus testnet Horizon/Friendbot access; the page itself does not require frontend Firebase web config.
- `/services`, `/payment/:id`, `/client`, `/collaborator/:id`, `/admin` require Firebase web config in `front/.env.local` (the `VITE_FIREBASE_*` values) and, for API calls, Firebase Admin config in `back/.env.local`. Without Firebase web config those routes show “Firebase not configured”.
- Leave `VITE_API_URL` empty locally to use the Vite `/api` proxy to `http://127.0.0.1:3001`; set it to the backend origin for a separate deployment.
- For staff passkeys locally, set `WEBAUTHN_ORIGIN=http://localhost:5173` in `back/.env.local`. Passkeys are bound to the enrollment hostname and enrollment requires a recent staff sign-in (≤5 minutes).
- `STELLAR_NETWORK`/`VITE_STELLAR_NETWORK` default to `testnet`; see [docs/NETWORK_CONFIG.md](docs/NETWORK_CONFIG.md).

## Deployed contracts (Stellar testnet)

| Contract | Testnet address | Stellar Expert |
|---|---|---|
| **PaymentSplitter** | `CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P` | [View on Stellar Expert](https://stellar.expert/explorer/testnet/contract/CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P) |
| **ProposalRegistry** | `CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5` | [View on Stellar Expert](https://stellar.expert/explorer/testnet/contract/CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5) |
| **AgentRegistry** | `CCXDYLNIWJJB7VNTUWBWJOH26LUZOXKE24JWOPE7Y2E3MOTX2TC66T7M` | [View on Stellar Expert](https://stellar.expert/explorer/testnet/contract/CCXDYLNIWJJB7VNTUWBWJOH26LUZOXKE24JWOPE7Y2E3MOTX2TC66T7M) |

Auxiliary contract — **Bóveda** (last deployed testnet vault, **legacy**; not part of the active hardened deployment): [`CCQPCPWS2QY33QC62XFLIX66ZB24SYG6CQZGDRGDOMNDLRPSBSQOWWKV`](https://stellar.expert/explorer/testnet/contract/CCQPCPWS2QY33QC62XFLIX66ZB24SYG6CQZGDRGDOMNDLRPSBSQOWWKV)

> **Bóveda status and ID locations:** the ID above is the last deployed testnet vault and is **legacy** — it predates the current source ABI (≥32-byte voucher preimage + off-chain scrypt verification via `/api/boveda-claim`). A **fresh hardened Bóveda deployment is required**; mainnet Bóveda is **not deployed**. Frontend contract ID lives in `front/src/config/boveda.ts` (`TESTNET_BOVEDA_CONTRACT` default, overridden by `VITE_BOVEDA_CONTRACT`); backend deployment verification reads optional `BOVEDA_CONTRACT_ID` (alias `BOVEDA_CONTRACT`). If Bóveda is not deployed, leave `BOVEDA_CONTRACT_ID` unset — `check-deployment.mjs` explicitly reports Bóveda verification as skipped. See [docs/BOVEDA_DEPLOYMENT.md](docs/BOVEDA_DEPLOYMENT.md) and [docs/BOVEDA_MIGRATION.md](docs/BOVEDA_MIGRATION.md).

> **Rebuild/redeploy required before live use.** These addresses predate the merged source ABI:
> - `PaymentSplitter` constructor takes `(admin, split_bps)` (deploy with e.g. `--split_bps 7000`) and the current ABI adds `create_payment_with_bps`, `create_and_execute_with_bps`, `record_received_payment`, `record_received_and_split`, `get_payment_history`, `update_split_ratio`, `set_default_split_bps`/`get_default_split_bps`/`get_split_ratio`; `cancel_payment` refunds the stored `payer_address`, and `Payment`/`PaymentRecord` include `split_bps`, `payer_address`, and a constrained `status: PaymentStatus` enum (`Pending`/`Completed`/`Cancelled`). `get_status` remains the lowercase-string compatibility accessor; `get_payment_status` returns the typed enum; `contract_version()`/`contract_info()` expose `ContractMetadata { name: "payment_splitter", version: "1.0.0" }`. `verifySplitDeployment` checks the deployed wasm for `record_received_and_split` and USDC SAC identity/admin; the old testnet PaymentSplitter fails that check, so new invoice checkouts return `503 split_unavailable` until it is redeployed and `PAYMENT_SPLITTER_CONTRACT` (plus deployer-side USDC SAC config) is updated. See [docs/CONTRACT_INTERFACES.md](docs/CONTRACT_INTERFACES.md).
> - `ProposalRegistry` stores `Proposal.status` as the constrained `ProposalStatus` enum (`Pending`/`Accepted`/`Rejected`/`Paid`/`Completed`). `update_status` keeps the string API but accepts only exact lowercase `"pending"`/`"accepted"`/`"rejected"`/`"paid"`/`"completed"` and validates transitions against the enum; `get_status` returns the lowercase compatibility string, `get_proposal_status` returns the typed enum, and the status event struct is renamed `ProposalStatusEvent` (same `["proposal", "status"]` topics/vec data). `contract_version()`/`contract_info()` expose `ContractMetadata { name: "proposal_registry", version: "1.0.0" }`. The changed stored struct encoding requires a fresh ProposalRegistry deployment; see [docs/CONTRACT_INTERFACES.md](docs/CONTRACT_INTERFACES.md). Until redeployed, testnet anchoring uses explicit backend legacy compatibility with the deployed 4-arg legacy contract (hashed client reference, never email; mainnet fallback disabled) — see [docs/PROPOSAL_REGISTRY_STATUS.md](docs/PROPOSAL_REGISTRY_STATUS.md).
> - `AgentRegistry` current ABI uses id-based `register_agent(owner, agent_id, metadata_hash)`, `verify_agent(agent_id)`, `get_agent_by_id`, `deactivate_agent_by_id`; the legacy profile API is renamed `register_agent_profile`. `record_payment` takes `(admin, agent, amount, reference, tx_hash)` with a unique 1–128-byte `reference` and 64-character lowercase hex `tx_hash`, stores `PaymentRecord { agent, amount, tx_hash }` keyed by `PaymentReference(reference)`, exposes `payment_exists(reference)` / `get_payment_by_reference(reference)`, and emits `AgentPaid { agent, amount, reference, tx_hash }`; see [docs/AGENT_ACCOUNTING.md](docs/AGENT_ACCOUNTING.md).
> - `Bóveda` current source requires a ≥32-byte voucher preimage (`MIN_CODE_LEN = 32`, `CodeTooShort` #6) and verifies human access codes off-chain via `POST /api/boveda-claim` (scrypt); the deployed testnet vault is legacy until cancelled/migrated and a fresh vault is initialized with `CODE_HASH = sha256(UTF-8 voucher)`. See [docs/BOVEDA_DEPLOYMENT.md](docs/BOVEDA_DEPLOYMENT.md) and [docs/BOVEDA_MIGRATION.md](docs/BOVEDA_MIGRATION.md).
>
> `contracts/check-deployment.mjs` honors `STELLAR_NETWORK` (`testnet` default or `mainnet`), validates configured contract IDs (`^C[A-Z2-7]{55}$`), and compares local WASM interfaces for the three core contracts plus optional Bóveda via `BOVEDA_CONTRACT_ID` (alias `BOVEDA_CONTRACT`) after building `contracts/target/deploy/*.wasm` (Bóveda's actual output is `aibora_boveda.wasm`, with `boveda.wasm` accepted as fallback; conflicting IDs fail). Invalid IDs, schema mismatches, missing WASM, or network lookup errors exit non-zero; when Bóveda env vars are unset the script explicitly skips Bóveda verification without failing. Run `node contracts/verify-expected-interface.mjs --all --wasm-dir contracts/target/deploy` alongside it to verify the ProposalRegistry/PaymentSplitter manifest (`contracts/expected-interfaces.json`). Update contract IDs in `back` env, `front` env/config, and this table after redeploying.

> **Mainnet:** not deployed yet. No mainnet contract IDs exist; do not use the testnet addresses above in production. Mainnet remains blocked on deployer funds/keys, redeployment of the current ABI, production env verification, CI/Vercel secrets, manual testing, monitoring, demo video, and Jenny’s review/sign-off. See [docs/MAINNET_CHECKLIST.md](docs/MAINNET_CHECKLIST.md), [docs/RELEASE_CHECKLIST.md](docs/RELEASE_CHECKLIST.md), [docs/ROADMAP.md](docs/ROADMAP.md), [docs/NETWORK_CONFIG.md](docs/NETWORK_CONFIG.md), and issues #131/#125.

## Environment variables

### Frontend (`front/.env.local` — `VITE_*` are public build-time values)

| Variable | Purpose |
|---|---|
| `VITE_FIREBASE_API_KEY` … `VITE_FIREBASE_MEASUREMENT_ID` | Firebase web app config (required for authenticated pages) |
| `VITE_API_URL` | Backend origin. Leave empty to use the Vite `/api` proxy locally / same-origin rewrite in production |
| `VITE_POLLAR_PUBLIC_KEY` | Pollar publishable key (`pk_…`) for the collaborator off-ramp modal |
| `VITE_STELLAR_NETWORK` | `testnet` (default) or `mainnet`; invalid values fail fast. Resolves after `import.meta.env.VITE_STELLAR_NETWORK`, then the `STELLAR_NETWORK` build define from `front/vite.config.ts`, then `testnet`. Drives Horizon/Soroban RPC/passphrase/explorer/USDC default. |
| `VITE_USDC_ISSUER` | Optional USDC issuer override. Defaults per network: testnet `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`, mainnet `GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN`. |
| `VITE_VENDOR_PUBLIC` | Vendor/provider address for the browser demo and explorer links. Testnet falls back to the demo vendor; set it explicitly on mainnet (the browser x402 demo itself is testnet-only and throws on mainnet). |
| `VITE_PROPOSAL_REGISTRY_CONTRACT`, `VITE_AGENT_REGISTRY_CONTRACT`, `VITE_PAYMENT_SPLITTER_CONTRACT` | Optional overrides on testnet (built-in testnet defaults; `PAYMENT_SPLITTER_CONTRACT` must be the rebuilt/redeployed ABI for invoice checkout). **Required valid contract IDs when `VITE_STELLAR_NETWORK=mainnet`** — the build fails fast if missing/invalid (no silent testnet fallback). |
| `VITE_BOVEDA_CONTRACT` | Optional testnet override (defaults to the legacy testnet vault in `front/src/config/boveda.ts`). **Required valid contract ID on mainnet**; build fails fast if missing/invalid. Use a fresh hardened vault and update `TESTNET_BOVEDA_CONTRACT`/`VITE_BOVEDA_CONTRACT` per [docs/BOVEDA_DEPLOYMENT.md](docs/BOVEDA_DEPLOYMENT.md) and [docs/BOVEDA_MIGRATION.md](docs/BOVEDA_MIGRATION.md). |

### Backend (`back/.env.local` — secrets, never commit)

| Variable | Purpose |
|---|---|
| `STELLAR_NETWORK` | `testnet` (default) or `mainnet`; invalid values fail fast. Selects Horizon/Soroban RPC/passphrase/explorer/default USDC issuer. Mainnet requires explicit contract/key config; Friendbot helpers throw before any network call. Docs/examples still configure `AGENT_REGISTRY_CONTRACT` as a deployed registry ID (current API routes that need contracts are invoice escrow/split, proposals, and Bóveda). |
| `STELLAR_HORIZON_URL`, `STELLAR_SOROBAN_RPC_URL`, `STELLAR_EXPLORER_BASE` | Optional explicit URL overrides; must be http(s) without embedded credentials and must **not** point at the opposite network's known Stellar host/explorer path. Defaults follow `STELLAR_NETWORK`. |
| `STELLAR_NETWORK_PASSPHRASE` | Optional passphrase override; must exactly match the selected network (`testnet` or `mainnet`), cross-network values are rejected before any RPC call. |
| `VENDOR_SECRET`, `VENDOR_PUBLIC` | Vendor signing key and public address. `VENDOR_PUBLIC` is the x402 XLM destination, the `PaymentSplitter` admin, and the recipient of the company share; `VENDOR_SECRET` signs `record_received_and_split`, recovery `record_received_payment`, and `cancel_payment`. Client escrow funds are held by the contract, not this account. |
| `STELLAR_ADMIN_SECRET`, `STELLAR_ADMIN_PUBLIC` | Proposal anchoring/admin signer (`STELLAR_ADMIN_SECRET` is a fallback for `VENDOR_SECRET` where documented) |
| `USDC_ISSUER`, `USDC_CONTRACT_ID` | USDC asset issuer override (network default if unset; valid `G...` checked) and its canonical Soroban SAC contract ID (required for escrow transfers, splits, and refunds; `verifySplitDeployment` checks `USDC_CONTRACT_ID` equals the SAC derived from `USDC` + `USDC_ISSUER` on the active network) |
| `PAYMENT_SPLITTER_CONTRACT` | Deployed `PaymentSplitter` contract ID with the current received-deposit ABI (`record_received_and_split`, `record_received_payment`, `cancel_payment`; constructor admin = vendor). Missing/stale ABI makes checkout return `503 split_unavailable`. |
| `PROPOSAL_REGISTRY_CONTRACT`, `AGENT_REGISTRY_CONTRACT` | Deployed Soroban contract IDs (mainnet requires explicit configured IDs; the legacy ProposalRegistry fallback is testnet-only). On testnet, unset/legacy `PROPOSAL_REGISTRY_CONTRACT` uses explicit legacy compatibility (hashed client reference, warning logged); mainnet unset/legacy returns `503 proposal_registry_unavailable`. See [docs/PROPOSAL_REGISTRY_STATUS.md](docs/PROPOSAL_REGISTRY_STATUS.md) |
| `LLM_API_KEY` (or `OPENAI_API_KEY`), `LLM_API_URL`, `LLM_MODEL`, `LLM_TIMEOUT_MS` | Optional server-only x402 LLM generation: key enables OpenAI-compatible Chat Completions calls (`LLM_API_URL` default `https://api.openai.com/v1/chat/completions`, must be http(s) with no embedded credentials; `LLM_MODEL` default `gpt-4o-mini`; `LLM_TIMEOUT_MS` default `15000` ms, positive integer capped at `120000`). Unset key = deterministic templates (free fallback; default, no external request). When set, only static service prompts (no user input/PII/secrets) are sent to the configured provider; failures/timeouts/malformed output fall back to templates with `generatedBy: "template"`. Costs vary by provider/model and are billed to the operator key; never expose keys via `VITE_*` or logs. See [docs/LLM_GENERATION.md](docs/LLM_GENERATION.md) |
| `BOVEDA_CONTRACT_ID` (alias `BOVEDA_CONTRACT`) | Optional deployed Bóveda contract ID used by `contracts/check-deployment.mjs` against local `aibora_boveda.wasm` (`boveda.wasm` fallback). Leave both unset when Bóveda is not part of the active deployment — the script prints an explicit skip message and does not fail Bóveda verification; setting both to different IDs fails. Mainnet/frontend contract ID is `VITE_BOVEDA_CONTRACT` in `front/src/config/boveda.ts`; see [docs/BOVEDA_DEPLOYMENT.md](docs/BOVEDA_DEPLOYMENT.md). |
| `INTERNAL_API_KEY` | Shared secret for privileged server-to-server routes (`openssl rand -hex 32`); `/api/set-admin-claim` additionally requires a valid admin Firebase ID token and is rate-limited/audited; `/api/sign-and-submit` uses `x-api-key`; `/api/reconcile-splits` accepts `x-api-key` as alternate auth |
| `ALLOW_MAINNET_SIGNING` | Safe-by-default mainnet guard for `POST /api/sign-and-submit`; mainnet requests return `403 Mainnet signing disabled` unless set to `true`. Ignored on testnet. |
| `CRON_SECRET` | Bearer secret (`Authorization: Bearer $CRON_SECRET`) for Vercel Cron and manual `/api/reconcile-splits` calls; if neither `CRON_SECRET` nor `INTERNAL_API_KEY` is configured the endpoint returns `503` (disabled) |
| `SPLIT_STALE_MS` | `/api/reconcile-splits` stale threshold for paid invoices with `splitStatus: pending` (default `300000` = 5 min; missing timestamps treated as stale) |
| `SPLIT_PENDING_ALERT_MS` | `/api/reconcile-splits` worst-case pending-age alert threshold (default `900000` = 15 min) |
| `SPLIT_RECONCILE_LIMIT` | Max stale pending + failed invoices processed per reconcile run (default `25`; values below 1 fall back to 25 and values above 200 clamp to 200; also caps the Firestore scan at `min(500, max(4*limit, 100))`) |
| `SPLIT_ALERT_WEBHOOK_URL` | Optional HTTP(S) webhook URL receiving JSON `[ALERT]` payloads from `/api/reconcile-splits`; failures/timeouts are swallowed and the URL is never logged |
| `BOVEDA_CODE_SALT` | Hex salt (≥16 bytes) for server-side access-code scrypt verification in `/api/boveda-claim`; generate with `node scripts/boveda-setup.mjs` |
| `BOVEDA_CODE_SCRYPT_HASH` | Hex scrypt digest (32–64 bytes; script emits 64) of the human access code; if any of the three `BOVEDA_*` vars is missing/invalid, `/api/boveda-claim` returns `503` |
| `BOVEDA_VOUCHER_SECRET` | CSPRNG voucher (base64url ≥32 bytes / ≥43 chars or hex ≥64 chars) returned after code verification and used as the on-chain claim preimage (`CodeHash = sha256(UTF-8 voucher)`); must be ≥32 bytes for the hardened contract |
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | Firebase Admin SDK credentials |
| `RESEND_API_KEY` | Transactional email (magic links, confirmations) |
| `POLLAR_SECRET_KEY` | Pollar Server API secret (`sec_…`) for collaborator wallet provisioning and token verification |
| `APP_URL` | Public app origin used to build client magic links (default in code `https://aibora.pt`) |
| `WEBAUTHN_ORIGIN` | Exact staff passkey origin (local: `http://localhost:5173`; production HTTPS origin) |
| `ALLOWED_ORIGINS` | Extra comma-separated CORS origins beyond the built-in allowlist |

**Network & privileged-route validation:** `back/api/_lib/stellarNetwork.ts` derives all endpoints/passphrase/explorer/default issuer from `STELLAR_NETWORK` (invalid values fail fast), rejects cross-network overrides and malformed URLs/contract IDs/issuers with clear errors, and `validateStellarNetworkConfig()` additionally requires `PROPOSAL_REGISTRY_CONTRACT`, `PAYMENT_SPLITTER_CONTRACT`, `USDC_CONTRACT_ID`, `AGENT_REGISTRY_CONTRACT`, and matching `VENDOR_PUBLIC`/`VENDOR_SECRET` + `STELLAR_ADMIN_PUBLIC`/`STELLAR_ADMIN_SECRET` keypairs on mainnet before any RPC/Horizon call; Friendbot helpers throw before any network call on mainnet. `POST /api/sign-and-submit` requires `INTERNAL_API_KEY`, enforces local + shared 20/min rate limits, rejects network mismatches, requires `ALLOW_MAINNET_SIGNING=true` on mainnet, only signs the server-built `store_proposal` transaction, and writes sanitized `audit_logs` entries (no secrets, keys, tokens, signed envelopes, or XDR) — see [docs/SIGNING_ENDPOINT.md](docs/SIGNING_ENDPOINT.md). `GET`/`POST /api/reconcile-splits` is scheduled by `back/vercel.json` every 10 minutes (`*/10 * * * *`), authenticates via `Authorization: Bearer $CRON_SECRET` (Vercel Cron) or `x-api-key: $INTERNAL_API_KEY`, returns `503` when neither secret is configured and `401` otherwise, retries stale pending splits once per run through the lease/persisted-envelope reconciler, emits structured JSON metrics + `[ALERT]` logs/optional webhook, and only retries `failed` splits when explicitly opted in with `retryFailed: true` — see [docs/SPLIT_RECONCILIATION_RUNBOOK.md](docs/SPLIT_RECONCILIATION_RUNBOOK.md). Full network matrix and mainnet requirements: [docs/NETWORK_CONFIG.md](docs/NETWORK_CONFIG.md); all variables with comments: `back/.env.example`.

**Exchange-rate configuration:** `GET /api/exchange-rate?from=EUR&to=USD` proxies the Coinbase spot EUR/USD feed (`https://api.coinbase.com/v2/prices/EUR-USD/spot`) with a 60-second in-process cache, 5-second timeout, and no new env vars. Invoice EUR→USDC conversion and the live 2% drift check are documented in [docs/EXCHANGE_RATE.md](docs/EXCHANGE_RATE.md). The browser never calls Coinbase directly.

**Optional LLM generation (#176):** x402 deliverables default to free deterministic templates with no external call. Setting server-only `LLM_API_KEY` (or `OPENAI_API_KEY`) enables the OpenAI-compatible Chat Completions path; `LLM_API_URL` is validated as http(s) without embedded credentials, responses are bounded/validated against each service format, and every error/timeout/malformed/oversized case falls back to templates with sanitized warnings. The response always reports `generatedBy: "llm"|"template"`, `model`, and matching `metadata`. Prompts are static (no user input, client PII, or secrets) and are sent only to the configured provider when a key is set; the fixed XLM prices are not tied to inference cost, which varies by provider/model and is billed to the operator key. Full env/cost/privacy details: [docs/LLM_GENERATION.md](docs/LLM_GENERATION.md).

**API security headers (#178):** every `/api/*` response gets defense-in-depth headers from both `back/vercel.json` (`headers` for `/api/:path*`) and the shared `applySecurityHeaders`/`applyCors` code in `back/api/_lib/security.ts` (used by Vercel handlers, the local dev server, and error/OPTIONS responses): `Cache-Control: no-store`, `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Strict-Transport-Security: max-age=31536000; includeSubDomains`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Permissions-Policy: camera=(), microphone=(), geolocation=()`. CORS allowlist behavior (`ALLOWED_ORIGINS` + defaults) is preserved. See [docs/CSP.md](docs/CSP.md#api-security-headers-178).

**Firestore operations (#186):** `back/firestore.indexes.json` contains **14 composite indexes** for real queries, wired in `firebase.json` alongside `back/firestore.rules`. `node scripts/validate-firestore-config.mjs` validates JSON shape, config links, and the required index set; CI's `firestore-rules` job runs it before the emulator suite, and backend tests assert the same set. Run `firebase deploy --only firestore:indexes` (or `firebase deploy --only firestore`) from the repo root to deploy. TTL policies cover `api_rate_limits.expiresAt`, `client_logins.expireAt`, and `staff_passkey_challenges.expiresAt`; exact `gcloud firestore fields ttls update ...` commands, retention rationale, and the fact that TTL deletion can lag up to 24 h (never used for authorization) are in [docs/FIRESTORE_OPERATIONS.md](docs/FIRESTORE_OPERATIONS.md). `used_memos` and `used_payment_txs` deliberately have **no TTL** (permanent replay-protection claims).

**Admin bootstrap:** first-admin creation is a one-time server-side CLI procedure (`node back/scripts/bootstrap-admin.mjs admin@aibora.pt` or `--uid <uid>`) using Firebase Admin credentials; see [docs/ADMIN_BOOTSTRAP.md](docs/ADMIN_BOOTSTRAP.md). Never create an unauthenticated endpoint for this.

### AI agent (`ai/.env`)

| Variable | Purpose |
|---|---|
| `STELLAR_NETWORK` | `testnet` (default) or `mainnet`; invalid values fail fast |
| `CLIENT_SECRET` | Stellar secret seed of the paying agent account. Optional on testnet: if empty/placeholder, the CLI generates a temporary keypair and funds it via Friendbot. **Required and funded on mainnet** (Friendbot is disabled/throws and no network call is made). |
| `VENDOR_PUBLIC` | Optional expected provider public key; when set, the CLI verifies it matches the `X-Payment-Destination` from the 402 response |
| `API_URL` | Backend origin for the x402 endpoint (default `http://localhost:3001`) |

## Run the demo

**Browser x402 demo:** open [`/agent-x402-demo`](https://ai-bora-stellar.vercel.app/agent-x402-demo) with the backend running and `VENDOR_PUBLIC` configured. The page requests `GET /api/x402/<service>`, receives 402 with payment headers, creates a temporary testnet wallet, funds it with Friendbot, submits the XLM payment with the required hash memo, confirms it on Horizon, retries with `X-Payment` + `X-Payment-Order-Id`, and renders the delivered service output plus an **HTTP exchange** log. It enforces a **30-second per-request and overall timeout** through `AbortController`, offers a **Cancel** button (and reset), uses the dynamic network label (`testnet`/`mainnet`) in copy, and surfaces exact timeout/cancel messages: **`Demo timed out — Stellar testnet may be slow, try again`** and **`Demo cancelled.`** (#181). Testnet only; no real funds are used; the Freighter wallet CTA is hidden on this page. See [docs/X402_PROTOCOL.md](docs/X402_PROTOCOL.md).

**CLI agent (real x402 protocol):**

```bash
npm --prefix ai install
npm --prefix ai start -- marketing-plan
# or from inside ai/:
npx tsx agent.ts marketing-plan
```

Arguments: service ID `marketing-plan` (alias `marketing-brief`), `sales-script`, or `contract-draft` (defaults to `marketing-plan`); `--help` prints usage. On testnet with no valid `CLIENT_SECRET`, it creates an ephemeral keypair and funds it via Friendbot. On mainnet `CLIENT_SECRET` is required and funded externally. It verifies `X-Payment-Destination` against optional `VENDOR_PUBLIC` and checks `X-Payment-Memo-Hash == SHA-256("AI-BORA:<canonical-service>:<orderId>")`. No secrets are hardcoded.

**Actual CLI behavior / example output** (prices are fixed in `back/handlers/x402-provider.ts`; without `LLM_API_KEY`/`OPENAI_API_KEY` the exact deterministic templates below are returned, otherwise optional server-side LLM output may differ; dynamic values shown truncated):

```text
$ npm --prefix ai start -- marketing-plan

🤖 AI BORA Agent starting...
🌐 Network: Stellar Testnet
→ GET http://localhost:3001/api/x402/marketing-plan
← 402 Payment Required
   X-Payment-Amount: 0.05
   X-Payment-Asset: XLM
   X-Payment-Destination: GDQX... (VENDOR_PUBLIC)
   X-Payment-Memo-Hash: <64 hex chars>
   X-Payment-Order-Id: <uuid>
📝 Service: marketing-plan (0.05 XLM)
🔑 Agent wallet: G... (temporary keypair)
💰 Funding via Friendbot...
💰 Funded via Friendbot
📤 Sending payment...
   TX: <64 hex chars>
   Confirmed in ledger <ledger>
→ GET http://localhost:3001/api/x402/marketing-plan
   X-Payment: <64 hex chars>
   X-Payment-Order-Id: <uuid>
← 200 OK

✅ Service delivered:

MARKETING BRIEF
- Target: SMB companies in LatAm that invoice clients and pay collaborators.
- Key message: Instant, transparent payments on Stellar, settled in seconds.
- Channels: LinkedIn, Instagram, and WhatsApp communities.
- Proof point: On-chain 70/30 splits with verifiable transaction hashes.
- CTA: "Try the live demo →"
```

Service outputs (deterministic templates by default; optional LLM generation when configured): `marketing-plan` → 5-bullet marketing brief; `sales-script` → 10-line sales script; `contract-draft` → 9-section service agreement template. Response metadata includes `generatedBy: "llm"|"template"`, `model`, and `metadata`. Full protocol status codes, response shape, LLM env/cost/privacy notes, and UI exchange format: [docs/X402_PROTOCOL.md](docs/X402_PROTOCOL.md) and [docs/LLM_GENERATION.md](docs/LLM_GENERATION.md).

## x402 protocol

**x402** is an HTTP payment protocol: a client requests a resource, the provider responds with **HTTP 402 Payment Required** plus payment details, the client pays on-chain (Stellar XLM here), then retries with proof of payment and receives the resource. This cycle is implemented end-to-end in the current tree:

```text
1. GET /api/x402/marketing-plan
   ← 402 Payment Required
     X-Payment-Amount: 0.05
     X-Payment-Asset: XLM
     X-Payment-Destination: <VENDOR_PUBLIC>
     X-Payment-Memo-Hash: <64-hex sha256("AI-BORA:marketing-plan:<orderId>")>
     X-Payment-Order-Id: <uuid>
     X-Payment-Network: testnet | mainnet

2. Agent signs and submits a single native XLM payment of 0.05 to the destination
   with memo hash = X-Payment-Memo-Hash; Horizon confirms the transaction.

3. GET /api/x402/marketing-plan
   X-Payment: <txHash>
   X-Payment-Order-Id: <orderId>        (also accepted as ?orderId= or ?order_id=)
   ← 200 OK { success:true, protocol:"x402", service:"marketing-plan", output:"MARKETING BRIEF...", content:{ brief, bullets } }
```

The provider (`back/handlers/x402-provider.ts`, route `/api/x402/:service` plus `/api/x402-provider`) validates a successful Horizon transaction, exactly one native XLM payment operation, destination `VENDOR_PUBLIC`, exact service price in stroops, and hash memo matching `AI-BORA:<canonical-service>:<orderId>`, then atomically creates `used_memos/<sha256(memo)>`; a second claim/replay returns `409`. Delivered content is the deterministic template by default (free fallback) or server-side optional LLM output when `LLM_API_KEY`/`OPENAI_API_KEY` is configured; responses include `generatedBy`, `model`, and `metadata` ([docs/LLM_GENERATION.md](docs/LLM_GENERATION.md)). Errors: `400` malformed header/order ID, `404` unknown service/transaction not found, `405` non-GET, `409` replay, `422` mismatched proof/failed tx, `503` missing/invalid `VENDOR_PUBLIC` or verification unavailable. `GET /api/x402/marketing-brief` is an alias for `marketing-plan`. The UI and CLI enforce the same checks and display the delivered content. `POST /api/verify-payment` remains available for direct agent-payment verification and shares the `used_memos` replay protection.

## Contract addresses & API routes

Contract IDs and explorer links are in [Deployed contracts](#deployed-contracts-stellar-testnet) above. Full function/event/storage reference for `PaymentSplitter`, `ProposalRegistry`, `AgentRegistry`, and `Bóveda` is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#2-smart-contract-interactions); exact typed signatures, status enums, metadata, migration notes, and expected-interface verification are in [docs/CONTRACT_INTERFACES.md](docs/CONTRACT_INTERFACES.md). Per-endpoint request/response schemas, auth, rate limits, error codes, side effects, Soroban calls, and env vars are in **[docs/API.md](docs/API.md)**. All `/api/*` routes below receive the shared API security headers (#178), and Firestore index/TTL operations are documented in [docs/FIRESTORE_OPERATIONS.md](docs/FIRESTORE_OPERATIONS.md).

| API route | Purpose |
|---|---|
| `GET /api/ping` | Health check |
| `POST /api/client-magic-link`, `POST /api/client-login-validate` | Client magic-link sign-in (token in URL fragment, 5-minute TTL, single-use, rate-limited; legacy path route removed) |
| `POST /api/staff-passkey` | Staff WebAuthn passkey enrollment/authentication |
| `GET`/`POST /api/stellar-pay` | Authenticated USDC invoice checkout (EUR→USDC conversion + live 2% drift check), escrow SAC transfer validation, Horizon submission, split job reconciliation (`action:"check"`), and admin refund (`action:"refund"` → `cancel_payment` to stored payer) |
| `POST /api/verify-payment` | Direct agent XLM payment verification on Horizon + `used_memos` replay protection |
| `GET /api/x402/:service` (alias `marketing-brief`) | Full HTTP 402 x402 provider: 402 with `X-Payment-*` headers, proof retry via `X-Payment` + `X-Payment-Order-Id`, replay-safe 200 service content (non-GET returns `405`) |
| `GET /api/exchange-rate` | Public proxy for auditable EUR→USD quote (`?from=EUR&to=USD`; Coinbase spot, cached 60 s, no browser-to-Coinbase call) |
| `POST /api/boveda-claim` | Off-chain human access-code verification (scrypt, timing-safe compare, rate limits, `boveda_claim_audit`) returning the high-entropy voucher; `503` safe-by-default if `BOVEDA_*` env missing/invalid |
| `POST /api/anchor-proposal`, `GET`/`POST /api/verify-proposal` | Anchor proposal hash on ProposalRegistry; verify against Firestore + chain |
| `POST /api/public-proposal` | Token-based public proposal retrieval/response |
| `POST /api/quote-request` | Create quote request + client record (rate-limited per IP/email) |
| `POST /api/pollar-register`, `POST /api/pollar-verify` | Authenticated Pollar wallet provisioning and token verification |
| `POST /api/send-email`, `POST /api/task-approve` | Notifications and admin task review |
| `POST /api/commission-approve` | Admin commission approval with audit logging |
| `GET`/`POST /api/reconcile-splits` | Scheduled/admin split reconciliation (`back/vercel.json` cron every 10 min): auth via `Authorization: Bearer $CRON_SECRET` or `x-api-key: $INTERNAL_API_KEY` (`503` when neither configured, `401` otherwise); retries stale pending splits once per invoice, reports metrics/`[ALERT]` logs + optional webhook, opt-in `retryFailed: true` for failed splits; guarded by leases/persisted envelopes/on-chain status checks against double payout (see [docs/SPLIT_RECONCILIATION_RUNBOOK.md](docs/SPLIT_RECONCILIATION_RUNBOOK.md)) |
| `POST /api/sign-and-submit` | Privileged server-to-server route (`x-api-key: INTERNAL_API_KEY`); builds and signs only the server-side `store_proposal` transaction (never arbitrary client XDR), validates network selectors/config before RPC, checks local + shared `20/min` rate limits, requires `ALLOW_MAINNET_SIGNING=true` on mainnet (`403` by default), and writes best-effort sanitized `audit_logs` entries with no secrets/envelopes (see [docs/SIGNING_ENDPOINT.md](docs/SIGNING_ENDPOINT.md)) |
| `POST /api/set-admin-claim` | Privileged server-to-server route (`x-api-key: INTERNAL_API_KEY`) that also requires an admin Firebase ID token, is limited to 3/hour/IP (local + shared), records `audit_logs`, blocks self-demotion, and honors role-conflict `force:true`. First admin: `back/scripts/bootstrap-admin.mjs` ([docs/ADMIN_BOOTSTRAP.md](docs/ADMIN_BOOTSTRAP.md)). |

## How to run tests

```bash
# Soroban contracts (workspace: payment_splitter, proposal_registry, agent_registry, boveda)
# Run from contracts/ so rustup selects the pinned Rust 1.95.0 toolchain
# (contracts/rust-toolchain.toml) and installs the wasm32v1-none target.
cd contracts && cargo test --locked --workspace
# or a single contract, e.g.:
# cd contracts/payment_splitter && cargo test --locked

# Backend: typecheck + unit/stellar/local test suites
npm --prefix back run lint
npm --prefix back test

# Firestore config validation (indexes + firebase.json wiring)
node scripts/validate-firestore-config.mjs

# Firestore security rules against the Firebase emulator (needs Java 21 + npm install at repo root)
npm ci
npx firebase emulators:exec --only firestore --project demo-ai-bora \
  "npm --prefix back run test:rules"

# Frontend typecheck + production build
npm --prefix front run lint
npm --prefix front run build

# AI agent typecheck
npm --prefix ai run lint

# Everything typechecked at once
npm run lint
```

**Current test inventory (verified local matrix):** Rust workspace **65 tests** — 29 `payment_splitter` + 18 `agent_registry` + 9 `boveda` + 9 `proposal_registry`; backend `npm --prefix back test` **53 unit + 74 stellar + 6 local = 133 passed**; **59** Firestore emulator/rules tests across **5 suites** via `test:rules`; `node scripts/validate-firestore-config.mjs` reports `firebase.json -> 14 composite indexes, 0 field overrides`; frontend `npm --prefix front run lint` + `npm --prefix front run build` pass; AI `npm --prefix ai run lint` passes. Exact pins: Node **24.24.0**, Stellar CLI **30.0.1**, `@stellar/stellar-sdk` **17.4.0**, Rust **1.95.0** / `wasm32v1-none`, `soroban-sdk = "=30.0.0"`. Coverage includes:
- Rust integration/lifecycle: `full_lifecycle_create_split_verify`, `concurrent_payments_do_not_interfere`, `split_ratio_update_affects_next_payment_only`, received-deposit escrow/solvency/refund-to-payer tests, audit H1 create-only guard, status-enum transition/validation and `contract_version`/`contract_info` metadata tests (#152), AgentRegistry id-based registration/verification/owner-only deactivation tests plus payment reference uniqueness/validation/authorization/event/overflow tests and the typed `record_payment(admin, agent, amount, reference, tx_hash)`/`AgentPaid` accounting coverage (#153), Bóveda ≥32-byte claim/cancel/error tests.
- Backend unit/stellar/local API: x402 402 headers/retries/replay/outputs plus optional LLM success/fallback/validation/env tests (#176), EUR exchange-rate fetch/caching/rounding/drift, `/api/stellar-pay` GET/POST auth and escrow flow, admin refund eligibility/idempotency/unrecorded-deposit recovery, `set-admin-claim` two-factor/rate-limit/audit/self-demotion, Bóveda claim validation/rate-limit/audit-safe, quote-request success/validation/rate limit, local API dispatch, API security headers/CORS/HSTS/nosniff/cache tests (#178), Firestore config/index validation (#186), ProposalRegistry legacy testnet fallback/current-ABI/mainnet-no-fallback handler and contract tests (#170); network config defaults/overrides/cross-network rejection/mainnet strict requirements (#148), `/api/sign-and-submit` network/mainnet opt-in/rate-limit/audit secret hygiene (#150), `/api/reconcile-splits` auth/metrics/alerts/webhook/guarded retry (#150).
- Firestore emulator: cross-rep client/invoice isolation, server-only invoice fields, commissions admin-only/paid approval metadata, payment `payerId == auth.uid`, magic-link 5-minute fragment token single-use/401, proposal/task/passkey/audit collection restrictions, and schema hardening for `stellar_wallets`, `payments`, and `delegation_requests` (#147: unknown keys, field types, owner binding, immutable fields, allowed status transitions).

GitHub Actions (`.github/workflows/ci.yml`) runs on pinned Node `24.24.0` and runs gitleaks secret scanning, front lint/build, back lint + tests, Firestore config validation (`node scripts/validate-firestore-config.mjs`) + Firestore emulator rules tests, AI lint, and contract workspace tests with the pinned Rust 1.95.0 / `wasm32v1-none` toolchain plus a checksum-verified Stellar CLI v30.0.1 release WASM build and `node contracts/verify-expected-interface.mjs --all --wasm-dir contracts/target/deploy` on pushes/PRs; the final `summary` job links [docs/RELEASE_CHECKLIST.md](docs/RELEASE_CHECKLIST.md) and prints each job result. The deploy job runs after CI passes when manually dispatched on `main` with `deploy_production` enabled. It uses the pinned Vercel CLI `69.5.0` (root devDependency, `npx --no-install`), validates `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_FRONT_PROJECT_ID`, `VERCEL_BACK_PROJECT_ID`, deploys front/back, and runs HTTP 200 smoke tests (`/` and `/api/ping`); see [docs/CI_DEPLOY.md](docs/CI_DEPLOY.md). Commit quality is enforced by `.githooks/` + `scripts/commit-quality.sh` and `.github/workflows/commit-quality.yml`; the daily 5-quality-commit goal is a manual process with no automation creating commits — see [docs/COMMIT_QUALITY.md](docs/COMMIT_QUALITY.md).

Manual frontend smoke checks are in [docs/TEST_CHECKLIST.md](docs/TEST_CHECKLIST.md). **They have not been manually verified in a browser yet.** The current frontend source still renders `/services` cards without USDC prices, a detail modal without a price, a sidebar count (“Total: N”) rather than a USDC total, and the single “Request sent!” quote success view rather than a 3-step timeline, so items 1–3 and 5 remain blocked. Landing honesty/metrics, cancelable x402 demo timeout/cancel, header network badge, Bóveda English/legacy notice, modal accessibility, and admin responsive layout (#53/#162/#171–#175/#181/#184/#187/#189) are implemented in source (responsive layout verified at 375/800/1280 px), but the x402 exchange log, magic-link fragment flow, and the full manual browser checklist still require manual verification; proposal anchoring uses testnet legacy compatibility until the current-ABI registry is redeployed.

## Deploy contracts (testnet)

```bash
# Rust 1.95.0 + wasm32v1-none are pinned in contracts/rust-toolchain.toml.
# Run Cargo/Stellar from contracts/ so rustup selects the pinned toolchain;
# rustup installs the toolchain and target automatically on first use. Manual
# equivalent: rustup toolchain install 1.95.0 --profile minimal --target wasm32v1-none
cd contracts
cargo test --locked --workspace
# Stellar CLI 30.0.1 (exact CI pin; v30+ required for soroban-sdk v30) builds WASM (raw Cargo builds
# fail the SDK CLI-version check; see docs/RUST_TOOLCHAIN.md).
stellar contract build --locked --out-dir target/deploy
cd ..
# Verify compiled Wasm against expected typed signatures/enums/events:
node contracts/verify-expected-interface.mjs --all --wasm-dir contracts/target/deploy

# Testnet (export STELLAR_NETWORK=testnet for check-deployment; default is testnet)
PROPOSAL_REGISTRY_CONTRACT=$(stellar contract deploy --network testnet \
  --source "$DEPLOYER" --wasm contracts/target/deploy/proposal_registry.wasm \
  -- --admin "$PROPOSAL_ADMIN_PUBLIC")

# PaymentSplitter constructor is (admin, split_bps); 7000 = 70/30 default.
PAYMENT_SPLITTER_CONTRACT=$(stellar contract deploy --network testnet \
  --source "$DEPLOYER" --wasm contracts/target/deploy/payment_splitter.wasm \
  -- --admin "$VENDOR_PUBLIC" --split_bps 7000)

AGENT_REGISTRY_CONTRACT=$(stellar contract deploy --network testnet \
  --source "$DEPLOYER" --wasm contracts/target/deploy/agent_registry.wasm \
  -- --admin "$AGENT_ADMIN_PUBLIC")

STELLAR_NETWORK=testnet \
PROPOSAL_REGISTRY_CONTRACT="$PROPOSAL_REGISTRY_CONTRACT" \
PAYMENT_SPLITTER_CONTRACT="$PAYMENT_SPLITTER_CONTRACT" \
AGENT_REGISTRY_CONTRACT="$AGENT_REGISTRY_CONTRACT" \
node contracts/check-deployment.mjs
# If Bóveda is part of this deployment, also pass BOVEDA_CONTRACT_ID="$BOVEDA_CONTRACT_ID"
# (alias BOVEDA_CONTRACT). If unset, the script prints an explicit Bóveda skip message.
# Bóveda's actual build output is contracts/target/deploy/aibora_boveda.wasm
# (boveda.wasm is accepted as fallback).
```

`contracts/verify-expected-interface.mjs --all --wasm-dir contracts/target/deploy` verifies the compiled ProposalRegistry and PaymentSplitter Wasm specs against `contracts/expected-interfaces.json` (functions, input/output types, status enums, stored structs, events); CI runs the same command after the release WASM build, and it also supports `--contract <name> --network <net> --contract-id <ID>` for deployed checks. `contracts/check-deployment.mjs` validates the configured contract IDs (`^C[A-Z2-7]{55}$`) and compares the local `contracts/target/deploy/*.wasm` interfaces to the deployed contract interfaces for the three core contracts plus optional Bóveda via `BOVEDA_CONTRACT_ID` (alias `BOVEDA_CONTRACT`), honoring `STELLAR_NETWORK` (`testnet`/`mainnet`); invalid IDs, conflicting Bóveda aliases, schema mismatches, missing WASM, or network lookup errors exit non-zero. Bóveda env unset skips Bóveda explicitly without failing core checks. Try `stellar contract invoke --id "$PAYMENT_SPLITTER_CONTRACT" --network testnet -- get_default_split_bps` to confirm `7000`, `stellar contract invoke --id "$PAYMENT_SPLITTER_CONTRACT" --network testnet -- contract_info` to confirm `{ name: "payment_splitter", version: "1.0.0" }`, and `stellar contract info interface --network testnet --contract-id "$PAYMENT_SPLITTER_CONTRACT"` to confirm `record_received_and_split` / `record_received_payment` / `cancel_payment` and the status/metadata accessors are present. Toolchain requirements: pinned Rust **1.95.0** + `wasm32v1-none` in `contracts/rust-toolchain.toml`, Stellar CLI **30.0.1** (exact CI pin with SHA-256 checksum; v30+ required), and `soroban-sdk = "=30.0.0"` in `contracts/Cargo.toml`; see [docs/RUST_TOOLCHAIN.md](docs/RUST_TOOLCHAIN.md).

**Bóveda setup/migration (optional auxiliary vault):** the last deployed testnet Bóveda (`CCQPCPWS2QY33QC62XFLIX66ZB24SYG6CQZGDRGDOMNDLRPSBSQOWWKV`) is legacy against the current source (32-byte voucher + off-chain scrypt); a new hardened deployment requires explicit deploy/init. Run `node scripts/boveda-setup.mjs` to generate a fresh human code, scrypt salt/hash, voucher secret, and `CODE_HASH`; set `BOVEDA_CODE_SALT`, `BOVEDA_CODE_SCRYPT_HASH`, `BOVEDA_VOUCHER_SECRET` in backend env, `BOVEDA_CONTRACT_ID` (or alias `BOVEDA_CONTRACT`) in backend env for deployment verification, and `VITE_BOVEDA_CONTRACT` in frontend env; deploy `contracts/target/deploy/aibora_boveda.wasm` and init a fresh hardened Bóveda with `CODE_HASH`, recovering any legacy vault with admin `cancel` first. Frontend contract ID lives in `front/src/config/boveda.ts` (`TESTNET_BOVEDA_CONTRACT` default overridden by `VITE_BOVEDA_CONTRACT`). If Bóveda is not deployed, leave `BOVEDA_CONTRACT_ID` unset and the script explicitly skips Bóveda verification. See [docs/BOVEDA_DEPLOYMENT.md](docs/BOVEDA_DEPLOYMENT.md) and [docs/BOVEDA_MIGRATION.md](docs/BOVEDA_MIGRATION.md).

Update contract IDs in `back` Vercel/env (`back/.env.local`), frontend config/env (`VITE_*_CONTRACT` or the testnet defaults in `front/src/config/contracts.ts` / `boveda.ts`), and README after any redeployment; update `BOVEDA_CONTRACT_ID` alongside `VITE_BOVEDA_CONTRACT` when Bóveda is redeployed. Also update `USDC_CONTRACT_ID` for the active network and keep `VENDOR_PUBLIC` equal to the deployed splitter admin.

### Mainnet deployment checklist (summary)

**Not yet deployed to mainnet — blocked.** Before deploying, complete the gates in [docs/MAINNET_CHECKLIST.md](docs/MAINNET_CHECKLIST.md):

1. Verify the merged hardening/config changes in the release branch (all code changes are present locally, but deployment verification is still required): configurable split ratio (#120, constructor `(admin, split_bps)` and default bps), admin-claim two-factor/rate-limit/audit/bootstrap CLI (#121), Firestore salesRep/commission rules (#122/#126), contract escrow/refund flow (#123), EUR conversion + 2% drift check (#124), single network switch + env validation/overrides (`STELLAR_NETWORK` / `VITE_STELLAR_NETWORK`, Friendbot mainnet guard, required mainnet IDs #125/#148), magic-link fragment 5-minute single-use (#127/#182 verified), Bóveda off-chain scrypt + 32-byte voucher (#128), CI Vercel pinning/credential preflight/smoke tests + pinned Rust toolchain/expected-interface verification (#129/#149/#151), x402 provider/UI/CLI (#139/#143), unified CSP + wallet UX (#145/#146), Firestore schema hardening (#147), hardened `/api/sign-and-submit` + scheduled `/api/reconcile-splits` (#150), constrained contract status enums/metadata (#152), and AgentRegistry payment reference/tx-hash accounting (#153). Technical compliance/UX batch #166–#189 is also merged in source: exact toolchain/dependency pins (`Node 24.24.0`, Stellar CLI `30.0.1`, `@stellar/stellar-sdk 17.4.0`, Rust `1.95.0`/`wasm32v1-none`, `soroban-sdk = "=30.0.0"`; #166–#169/#188), duplicate lockfile/junk-file hygiene (#179/#180/#185), secret-history audit (#177), API security headers (#178), Firestore indexes/TTL/validation (#186), cancelable agent demo with 30 s timeout (#181), honest landing/unified metrics/header badge/English Bóveda legacy notice (#162/#171–#175/#187/#189), modal accessibility/responsive admin (#53/#184), optional x402 LLM path (#176), and testnet legacy ProposalRegistry compatibility (#170). Roadmap/release gates: [docs/ROADMAP.md](docs/ROADMAP.md), [docs/RELEASE_CHECKLIST.md](docs/RELEASE_CHECKLIST.md), [docs/FIRESTORE_OPERATIONS.md](docs/FIRESTORE_OPERATIONS.md), [docs/BUSINESS_MODEL.md](docs/BUSINESS_MODEL.md), [docs/SECRET_HISTORY_AUDIT.md](docs/SECRET_HISTORY_AUDIT.md).
2. Fund a mainnet deployer wallet and provision dedicated mainnet vendor/admin keypairs (hardware wallet/multisig recommended; never in frontend/repo). Confirm Circle’s official mainnet USDC issuer and SAC contract ID.
3. Build and deploy the current source `PaymentSplitter` with `-- --admin "$VENDOR_PUBLIC" --split_bps 7000` (or approved bps), `ProposalRegistry` with `--admin "$PROPOSAL_ADMIN_PUBLIC"`, and `AgentRegistry` with `--admin "$AGENT_ADMIN_PUBLIC"` on mainnet; if using Bóveda, deploy/init a fresh hardened vault from `aibora_boveda.wasm` with `scripts/boveda-setup.mjs` output and migrate/cancel legacy vaults. Verify compiled Wasm with `node contracts/verify-expected-interface.mjs --all --wasm-dir contracts/target/deploy` and deployed interfaces/storage on mainnet: `record_received_and_split` (7 typed inputs, `(i128, i128)` output), `record_received_payment`, `cancel_payment`, status enums + `get_payment_status`/`get_proposal_status`, `contract_version`/`contract_info`, AgentRegistry `record_payment(admin, agent, amount, reference, tx_hash)` + views/events, stored admin, and `get_default_split_bps` (`node contracts/check-deployment.mjs` with `BOVEDA_CONTRACT_ID` set when Bóveda is deployed; unset explicitly skips Bóveda).
4. Configure production backend env: `STELLAR_NETWORK=mainnet`, mainnet contract IDs (`PAYMENT_SPLITTER_CONTRACT`, `PROPOSAL_REGISTRY_CONTRACT`, `AGENT_REGISTRY_CONTRACT`), `USDC_ISSUER`/`USDC_CONTRACT_ID`, `VENDOR_PUBLIC`/`VENDOR_SECRET`, `STELLAR_ADMIN_*` (matching keypairs required by `validateStellarNetworkConfig`), `INTERNAL_API_KEY`, `CRON_SECRET` (or reconcile endpoint is disabled/503), optional `ALLOW_MAINNET_SIGNING=true` only if `/api/sign-and-submit` must sign on mainnet, optional `SPLIT_*` thresholds/webhook, optional consistent `STELLAR_*_URL`/`STELLAR_EXPLORER_BASE`/`STELLAR_NETWORK_PASSPHRASE` overrides, `BOVEDA_*` and `BOVEDA_CONTRACT_ID` if Bóveda is used, Firebase/Pollar/Resend, `APP_URL`, `WEBAUTHN_ORIGIN`, `ALLOWED_ORIGINS`. Configure production frontend build env: `VITE_STELLAR_NETWORK=mainnet`, all four required contract IDs (`VITE_PROPOSAL_REGISTRY_CONTRACT`, `VITE_AGENT_REGISTRY_CONTRACT`, `VITE_PAYMENT_SPLITTER_CONTRACT`, `VITE_BOVEDA_CONTRACT`), `VITE_USDC_ISSUER`, `VITE_VENDOR_PUBLIC`, API origin, Firebase, Pollar. Frontend build fails fast if required mainnet IDs are missing. See [docs/NETWORK_CONFIG.md](docs/NETWORK_CONFIG.md), [docs/SIGNING_ENDPOINT.md](docs/SIGNING_ENDPOINT.md), [docs/SPLIT_RECONCILIATION_RUNBOOK.md](docs/SPLIT_RECONCILIATION_RUNBOOK.md), and [docs/BOVEDA_DEPLOYMENT.md](docs/BOVEDA_DEPLOYMENT.md).
5. Verify contracts on [Stellar Expert mainnet](https://stellar.expert/explorer/public/), execute at least one real mainnet USDC invoice payment through contract escrow + split (and optionally a refund/recovery flow on a controlled tiny payment), reconcile Firestore and on-chain balances, and record evidence in issue #131. Configure monitoring/alerts (including split reconciliation alerts and signing audit review) and complete Jenny’s review. See also [docs/ESCROW_REFUND.md](docs/ESCROW_REFUND.md), [docs/EXCHANGE_RATE.md](docs/EXCHANGE_RATE.md), [docs/CONTRACT_INTERFACES.md](docs/CONTRACT_INTERFACES.md), and [docs/BOVEDA_MIGRATION.md](docs/BOVEDA_MIGRATION.md).

**Honest release/mainnet blockers (do not treat as done):** GitHub Vercel deploy secrets are missing so no deployed preview `/api/ping` smoke run exists (#167/#129); the current testnet contract IDs were **not redeployed** with the current ABI (PaymentSplitter/ProposalRegistry/AgentRegistry and hardened Bóveda v2; Bóveda v2 deploy/fund also pending #171/#172); mainnet is **not deployed** (#131); manual browser smoke checks (`docs/TEST_CHECKLIST.md`, #137) are pending; no demo video is recorded/uploaded (#130); external user testing (#183), social submissions (#155–#159), and Stellar Passport integration (#165) remain open; and **Jenny’s review/sign-off is pending**. Local automated counts (re-run on the release commit): Rust 65 (29 `payment_splitter`, 18 `agent_registry`, 9 `boveda`, 9 `proposal_registry`), backend 53 unit + 74 stellar + 6 local = 133, Firestore emulator 59 tests / 5 suites, Firestore config validation passed; CI also runs Firestore config validation and expected-interface verification after the release Wasm build. See [docs/RELEASE_CHECKLIST.md](docs/RELEASE_CHECKLIST.md), [docs/ROADMAP.md](docs/ROADMAP.md), and [docs/MAINNET_CHECKLIST.md](docs/MAINNET_CHECKLIST.md).

## Security & admin bootstrap

Security documentation: **[docs/THREAT_MODEL.md](docs/THREAT_MODEL.md)** (assets, threat actors, threat matrix covering #120–#154 and #166–#189 technical fixes T1–T44, monitoring rules, incident response/key rotation) and **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#5-security-model)**. Review by Jenny is **pending**; monitoring rules are documented but alerting infrastructure is not yet configured/verified.

- **Secrets never in the frontend.** Only `VITE_*` values are exposed to the browser; `VENDOR_SECRET`, `STELLAR_ADMIN_SECRET`, `INTERNAL_API_KEY`, `CRON_SECRET`, Firebase service account keys, `POLLAR_SECRET_KEY`, `RESEND_API_KEY`, `BOVEDA_CODE_SALT`/`BOVEDA_CODE_SCRYPT_HASH`/`BOVEDA_VOUCHER_SECRET`, and optional `LLM_API_KEY`/`OPENAI_API_KEY` belong in Vercel server env only. CI runs `gitleaks`; the historical commit `f8674ef` test placeholder was audited and classified as a non-credential test fixture with an exact `.gitleaksignore` fingerprint — **no history rewrite or rotation is required** unless a future review finds a real credential ([docs/SECRET_HISTORY_AUDIT.md](docs/SECRET_HISTORY_AUDIT.md), #177). Never commit `.env.local` or setup-script output.
- **API response headers (#178).** Every `/api/*` response sets `Cache-Control: no-store`, API CSP `default-src 'none'; frame-ancestors 'none'; base-uri 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, HSTS (`max-age=31536000; includeSubDomains`), `Referrer-Policy: strict-origin-when-cross-origin`, and a restrictive `Permissions-Policy`, from both `back/vercel.json` and shared `back/api/_lib/security.ts` code; CORS allowlist behavior is unchanged. Unit/local tests cover headers on success, error, health, and preflight/unknown paths; live Vercel header verification remains part of #167/#137.
- **Firestore indexes, TTL & validation (#186).** 14 composite indexes in `back/firestore.indexes.json` are wired through `firebase.json` and validated by `node scripts/validate-firestore-config.mjs` (run in CI `firestore-rules` before emulator tests). TTL fields/collections (`api_rate_limits.expiresAt`, `client_logins.expireAt`, `staff_passkey_challenges.expiresAt`) are documented with deploy/enable commands in [docs/FIRESTORE_OPERATIONS.md](docs/FIRESTORE_OPERATIONS.md); TTL deletes are asynchronous and never used for authorization. `used_memos`/`used_payment_txs` have no TTL (permanent replay claims). Project-level TTL policy configuration remains an external ops step.
- **ProposalRegistry legacy fallback (#170).** On testnet, unset/legacy `PROPOSAL_REGISTRY_CONTRACT` uses the deployed 4-arg `store_proposal(id, hashed_client_ref, pdf_hash, amount)` with a SHA-256 client reference (never email) and logs a warning. The legacy contract has no admin auth and is permissionless, so testnet legacy anchors are best-effort; server-side role/API-key gating and Firestore hash/amount verification remain the trust boundary. Mainnet never falls back (`503 proposal_registry_unavailable`); a fresh admin-gated current-ABI registry deployment is still required.
- **Optional LLM data flow (#176).** Off by default (deterministic free templates, no external request). Only when server-only `LLM_API_KEY`/`OPENAI_API_KEY` is configured are static service prompts (no user input, client PII, or secrets) sent to the configured `LLM_API_URL`; response size/format/timeout are bounded and failures fall back to templates with sanitized warnings. Keys never reach the browser/CLI/logs; provider costs are billed to the operator key. See [docs/LLM_GENERATION.md](docs/LLM_GENERATION.md).
- **Contract escrow & atomic splits.** The merged source `PaymentSplitter` holds escrowed client USDC in contract storage until split or refund. `record_received_and_split` validates that the contract balance minus recorded pending liabilities (`PendingTotal`) covers the new deposit, stores the client `payer_address`, and atomically distributes the default split; `record_received_payment` supports recovering an unrecorded deposit; `cancel_payment` refunds the stored `payer_address` (client for escrow, admin for legacy admin-funded payments). `Payment`/`PaymentRecord` now store a constrained `PaymentStatus` enum and both core contracts expose `contract_version`/`contract_info` (`ContractMetadata`); `ProposalRegistry.update_status` accepts only validated lowercase status strings backed by `ProposalStatus` enum transitions. Remaining trust: the contract admin (vendor) key attests the off-chain Horizon-verified deposit mapping and must sign splits/refunds; compromised admin key can mis-record unencumbered deposits, and there is no `set_admin` or global pause, so containment requires redeploying with a new admin. **All contract IDs in this README predate this ABI; fresh redeploy is required before live use** (see [docs/CONTRACT_INTERFACES.md](docs/CONTRACT_INTERFACES.md)).
- **Auth & Firestore rules.** Firebase ID tokens with server-assigned custom claims (`admin`, `salesRep`, `client`); clients use `uid=client:<id>`; staff use WebAuthn passkeys bound to `WEBAUTHN_ORIGIN` with 5-minute single-use challenges and a recent-sign-in requirement for enrollment. Firestore rules are default-deny and hardened: `clients` read restricted to admin/owning client/assigned staff and writes admin-only; invoice updates require admin or creator, server-owned fields (`paymentEscrow`, `payerAddress`, `paymentLinkId`, `refundTxHash`, `refundedAt`, split fields, etc.) cannot be written by browsers; commissions admin-write only with `paid` requiring admin `approvedBy`/`approvedAt`; `payments.create` requires `payerId == request.auth.uid`; `stellar_wallets` docs are owner/admin-only with bounded `address`/`network`/timestamps, immutable `address`/`createdAt`; `payments` enforce allowed keys/types and only pending→pending/paid/failed/cancelled transitions with immutable payer/payee/amount/asset/reference fields; `delegation_requests` bind `salesRepRequesterId` to the creator, validate bounded client lists, and let only admins review pending requests with `adminId == auth.uid`; backend-only collections (`invoice_split_jobs`, `staff_passkeys`, `audit_logs`, `used_memos`, `used_payment_txs`, `boveda_claim_audit`, etc.) deny browser writes. See [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) T4/T5/T14/T28.
- **CSP & wallet boundary.** `front/vercel.json` is the single production CSP source (the CSP `<meta>` tag was removed from `front/index.html`); `script-src 'self'` excludes `'unsafe-eval'` and inline scripts, `connect-src` is narrowed to exact Stellar/Firebase/Pollar (`https://sdk.api.pollar.xyz`)/API origins, and clickjacking/object/base/form restrictions are set; see [docs/CSP.md](docs/CSP.md). The API adds its own restrictive response headers (#178, see above). The Freighter hook (`front/src/hooks/useFreighter.ts`) only reads the public address/network/balance and requests signatures — never secret keys; disconnect clears local state/session counters/aborts balance requests without reloading, focus/visibility re-reads account/network, network mismatch shows a warning, and balance failures show an explicit unavailable state. The header network badge is always visible; the Freighter CTA is hidden on `/agent-x402-demo`, and Freighter copy is scoped to client USDC invoices (#162/#189).
- **Magic-link tokens (URL fragment, 5-minute TTL).** Client sign-in links place the token in the **URL fragment** (`/client/login?returnTo=...#<token>`), so it is not sent to servers/logs; tokens are stored hashed, expire in **5 minutes**, are consumed atomically, and reused/expired/invalid tokens return `401`. The legacy path route was removed. See [docs/MAGIC_LINK_AUDIT.md](docs/MAGIC_LINK_AUDIT.md). Historical logs should still be audited and analytics verified manually.
- **Admin bootstrap (two-factor endpoint + one-time CLI).** `POST /api/set-admin-claim` requires **both** `x-api-key: $INTERNAL_API_KEY` and a valid Firebase ID token whose server-assigned role is already `admin`; it is rate-limited to 3 requests/hour/IP (in-memory + Firestore shared), writes every call (success/failure) to `audit_logs`, blocks self-demotion, and requires `force:true` to overwrite an existing different role. The first admin must be bootstrapped out-of-band with Firebase Admin credentials using `node back/scripts/bootstrap-admin.mjs <email>` or `--uid <uid>`; see [docs/ADMIN_BOOTSTRAP.md](docs/ADMIN_BOOTSTRAP.md). Additional role changes use:

  ```bash
  curl -X POST https://aibora-api.vercel.app/api/set-admin-claim \
    -H "Content-Type: application/json" \
    -H "x-api-key: $INTERNAL_API_KEY" \
    -H "Authorization: Bearer <admin-firebase-id-token>" \
    -d '{"email":"another-admin@aibora.pt","role":"admin"}'
  ```

  The target user must sign out/in (or refresh their ID token) for the claim to take effect. There is no public browser admin-registration flow; never expose `INTERNAL_API_KEY` in frontend code.
- **Incident response / key rotation:** see [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md#5-incident-response) (project/security contact: `geral@aibora.pt`). `PaymentSplitter` has no global pause; the admin can cancel a specific `pending` payment via `cancel_payment(admin, id)`, which refunds the on-chain stored `payer_address` (client for received escrow, admin for legacy admin-funded payments). The admin refund API/UI records `audit_logs`. Contract admin is immutable (no `set_admin`); compromised admin keys require deploying a new contract with a new admin, updating env/config/README, and announcing new addresses. Rotate `CRON_SECRET`/`ALLOW_MAINNET_SIGNING` and review reconcile/signing audit logs if privileged routes are abused; see [docs/SPLIT_RECONCILIATION_RUNBOOK.md](docs/SPLIT_RECONCILIATION_RUNBOOK.md) and [docs/SIGNING_ENDPOINT.md](docs/SIGNING_ENDPOINT.md).

## Documentation

| Document | What it covers |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System overview, exact contract ABIs/events/storage (status enums + metadata), money flows (escrow/split/refund, x402, Pollar), Why Stellar, security model, deployment topology (incl. reconcile cron), API routes |
| [docs/API.md](docs/API.md) | Per-endpoint backend API reference (#163): methods, auth (Firebase custom-claim roles, `x-api-key`, `CRON_SECRET`, magic-link tokens, staff passkeys), rate limits, request/response schemas, errors/codes, Firestore side effects, Soroban calls, and env vars |
| [docs/CONTRACT_INTERFACES.md](docs/CONTRACT_INTERFACES.md) | Authoritative typed ABI reference for ProposalRegistry/PaymentSplitter (#152): status enums, `contract_version`/`contract_info`, storage/event shapes, migration notes, `verify-expected-interface.mjs` usage |
| [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) | Assets, threat actors, threat matrix covering #120–#154 and #166–#189 technical fixes (T1–T44), implemented mitigations vs remaining deployment/manual verification, monitoring rules (MON-01–MON-10), incident response & key rotation (incl. `CRON_SECRET`) |
| [docs/SIGNING_ENDPOINT.md](docs/SIGNING_ENDPOINT.md) | Hardened `/api/sign-and-submit`: network/mainnet opt-in (`ALLOW_MAINNET_SIGNING`), local+shared rate limits, sanitized `audit_logs` fields, no arbitrary XDR or secret logging |
| [docs/SPLIT_RECONCILIATION_RUNBOOK.md](docs/SPLIT_RECONCILIATION_RUNBOOK.md) | Vercel Cron `/api/reconcile-splits` (every 10 min) auth, `SPLIT_*` env thresholds, metrics/alerts/webhook, manual recovery, guarantees against double payout, `CRON_SECRET` rotation |
| [docs/MILESTONES.md](docs/MILESTONES.md) | Internal planning: 3 tranches, measurable deliverables, budget allocation, team, acceptance criteria (not public submission; Jenny review pending) |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Public three-phase release roadmap (Core, Testnet hardening, Mainnet launch): measurable deliverables, verification commands, honest status, issue links (#144; Jenny review pending) |
| [docs/RELEASE_CHECKLIST.md](docs/RELEASE_CHECKLIST.md) | Final pre-release verification checklist: required checks, commands, evidence fields, verified vs blocked items, blockers/owners (#154; linked from CI summary) |
| [docs/RUST_TOOLCHAIN.md](docs/RUST_TOOLCHAIN.md) | Pinned Rust 1.95.0 toolchain + `wasm32v1-none` target in `contracts/rust-toolchain.toml`, exact Stellar CLI 30.0.1 release asset/SHA-256 pin, `soroban-sdk = "=30.0.0"`, reproducible build commands, upgrade procedure (#149/#166/#188); exact Node 24.24.0 and `@stellar/stellar-sdk` 17.4.0 pins verified in [docs/REPO_HYGIENE.md](docs/REPO_HYGIENE.md) |
| [docs/BUSINESS_MODEL.md](docs/BUSINESS_MODEL.md) | Honest pre-revenue sustainability plan: proposed 1.0% settled-invoice platform fee (not enabled), proposed US$49/month agent-tier SaaS subscription (not enabled), cost drivers, validation metrics, gating checklist (#187) |
| [docs/REPO_HYGIENE.md](docs/REPO_HYGIENE.md) | Tracked-file hygiene evidence (#180/#185), duplicate member `Cargo.lock` removal (#179), toolchain pin verification (`Node 24.24.0`, Stellar CLI 30.0.1, JS SDK 17.4.0, `soroban-sdk =30.0.0`), re-check commands |
| [docs/SECRET_HISTORY_AUDIT.md](docs/SECRET_HISTORY_AUDIT.md) | Non-sensitive audit of historical test placeholder in commit `f8674ef` (`back/tests/security.test.ts:12`), Gitleaks classification/fingerprint, current CI scope, remediation/allowlist recommendation (#177) |
| [docs/TEST_CHECKLIST.md](docs/TEST_CHECKLIST.md) | Manual frontend smoke checklist for `/services`, quote flow, `/agent-x402-demo` (incl. timeout/cancel), Stellar Expert, magic links, wallet/API headers, accessibility/responsive checks (automated counts summarized; **not yet manually verified**; some `/services` UI items still not implemented) |
| [docs/MAINNET_CHECKLIST.md](docs/MAINNET_CHECKLIST.md) | Mainnet prerequisites, exact deploy commands for new ABI, verification, post-deploy env (incl. Bóveda), real payment steps (**not performed/blocked**) |
| [docs/NETWORK_CONFIG.md](docs/NETWORK_CONFIG.md) | `STELLAR_NETWORK` / `VITE_STELLAR_NETWORK` resolution, per-network values, mainnet requirements, Friendbot mainnet guard |
| [docs/CSP.md](docs/CSP.md) | Single production CSP source (`front/vercel.json`), origin inventory/rationale, removed legacy origins/meta tag, API security response headers (#178) preserved with CORS, deployed-preview verification (incl. wallet/network checks) |
| [docs/ESCROW_REFUND.md](docs/ESCROW_REFUND.md) | Escrow checkout flow, `record_received_and_split`/`cancel_payment` ABI, refund eligibility, admin UI/API, deployment notes |
| [docs/EXCHANGE_RATE.md](docs/EXCHANGE_RATE.md) | EUR→USDC rate source (Coinbase proxy), stored invoice fields, rounding, 2% drift checks, UI display, error codes |
| [docs/X402_PROTOCOL.md](docs/X402_PROTOCOL.md) | Implemented x402 endpoints, headers, verification, replay protection, browser/CLI flow and outputs |
| [docs/LLM_GENERATION.md](docs/LLM_GENERATION.md) | Optional server-side OpenAI-compatible LLM generation for x402 services: exact env vars, defaults, validation/fallback, response metadata, cost/privacy notes, free deterministic template default |
| [docs/PROPOSAL_REGISTRY_STATUS.md](docs/PROPOSAL_REGISTRY_STATUS.md) | ProposalRegistry deployed legacy testnet ABI investigation, explicit hashed-ref legacy compatibility, mainnet no-fallback 503, verify decoding, security limitations/redeploy caveat |
| [docs/AGENT_ACCOUNTING.md](docs/AGENT_ACCOUNTING.md) | AgentRegistry `record_payment(admin, agent, amount, reference, tx_hash)` ABI, unique reference storage, `PaymentRecord`/views, `AgentPaid` event fields, Horizon tx verification, trust limitations (#153) |
| [docs/BOVEDA_DEPLOYMENT.md](docs/BOVEDA_DEPLOYMENT.md) | Bóveda deployment status (legacy testnet ID, hardened redeploy required), contract ID locations (`front/src/config/boveda.ts`, `VITE_BOVEDA_CONTRACT`, `BOVEDA_CONTRACT_ID`/`BOVEDA_CONTRACT`), `check-deployment.mjs` behavior/expected output with `aibora_boveda.wasm` |
| [docs/BOVEDA_MIGRATION.md](docs/BOVEDA_MIGRATION.md) | Off-chain scrypt access-code verification, voucher/`CodeHash` setup, legacy vault cancellation/redeployment migration |
| [docs/ADMIN_BOOTSTRAP.md](docs/ADMIN_BOOTSTRAP.md) | One-time first-admin CLI bootstrap and two-factor `set-admin-claim` procedure |
| [docs/MAGIC_LINK_AUDIT.md](docs/MAGIC_LINK_AUDIT.md) | Magic-link URL fragment format, 5-minute single-use TTL, logging/analytics audit notes |
| [docs/CI_DEPLOY.md](docs/CI_DEPLOY.md) | Pinned Vercel CLI `69.5.0`, required GitHub secrets, credential preflight, post-deploy smoke tests |
| [docs/FIRESTORE_OPERATIONS.md](docs/FIRESTORE_OPERATIONS.md) | Firestore composite indexes (14) and rationale, index deployment, TTL policies (`api_rate_limits.expiresAt`, `client_logins.expireAt`, `staff_passkey_challenges.expiresAt`), intentionally non-TTL collections (`used_memos`/`used_payment_txs`), retention rules, validation command/CI (#178/#186) |
| [docs/COMMIT_QUALITY.md](docs/COMMIT_QUALITY.md) | Git hooks, commit-quality workflow/CI validation, daily quality-commit process (manual; no fake commits) |
| [docs/DEMO_VIDEO_SCRIPT.md](docs/DEMO_VIDEO_SCRIPT.md) | 90–120s shot-by-shot demo video script/storyboard; recording/upload pending (#130) |
| [docs/screenshots/](docs/screenshots/) | Existing app screenshots/GIF used above |

## Contributing

1. Create a branch from `main` named for the change, e.g., `fix/invoice-checkout`.
2. Run the checks for the areas you changed (see [How to run tests](#how-to-run-tests)).
3. Install local commit-quality hooks once with `npm run hooks:install`; use descriptive commit messages and never create empty/fake/merge commits. The daily 5-commit process goal is manual and reported by `node scripts/daily-commit-report.mjs` — see [docs/COMMIT_QUALITY.md](docs/COMMIT_QUALITY.md).
4. Open a pull request and link the related issue.
5. Keep docs in sync when changing contract ABI, API routes, env vars, or security behavior (especially `docs/ARCHITECTURE.md`, `docs/CONTRACT_INTERFACES.md`, `docs/THREAT_MODEL.md`, `docs/MAINNET_CHECKLIST.md`, `docs/NETWORK_CONFIG.md`, `docs/ESCROW_REFUND.md`, `docs/EXCHANGE_RATE.md`, `docs/X402_PROTOCOL.md`, `docs/LLM_GENERATION.md`, `docs/PROPOSAL_REGISTRY_STATUS.md`, `docs/AGENT_ACCOUNTING.md`, `docs/SIGNING_ENDPOINT.md`, `docs/SPLIT_RECONCILIATION_RUNBOOK.md`, `docs/CSP.md`, `docs/FIRESTORE_OPERATIONS.md`, `docs/BUSINESS_MODEL.md`, `docs/REPO_HYGIENE.md`, `docs/SECRET_HISTORY_AUDIT.md`, `docs/BOVEDA_MIGRATION.md`, `docs/BOVEDA_DEPLOYMENT.md`, `docs/ROADMAP.md`, `docs/RELEASE_CHECKLIST.md`, `docs/RUST_TOOLCHAIN.md`).

Staff passkeys: set `WEBAUTHN_ORIGIN=http://localhost:5173` in `back/.env.local`. Sign in with a staff account and start passkey setup within five minutes. Passkeys are bound to the enrollment hostname.

The root `.firebaserc` defaults to `stellar-7ce04`. Run Firebase CLI commands from the repository root. See [LICENSE](LICENSE) (MIT).

# AI BORA — Agentic Payments on Stellar

[![Live demo](https://img.shields.io/badge/Live%20demo-ai--bora--stellar.vercel.app-ff6f2e?style=for-the-badge)](https://ai-bora-stellar.vercel.app)
[![Stellar testnet](https://img.shields.io/badge/Stellar-testnet%20explorer-08b6e6?style=for-the-badge)](https://stellar.expert/explorer/testnet/contract/CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P)

**AI agents and clients pay service providers on Stellar, automatically.** Autonomous testnet XLM agent payments (full HTTP 402 x402 flow tracked in #139/#143) and client invoice payments in testnet USDC with an on-chain 70/30 split through Soroban.

> **Network status:** Everything in this repository currently runs on **Stellar testnet** (testnet XLM / testnet USDC, Friendbot for demo wallets). Mainnet deployment has **not** been performed; see [docs/MAINNET_CHECKLIST.md](docs/MAINNET_CHECKLIST.md) and issues #131/#125.

**Live app:** https://ai-bora-stellar.vercel.app · **Agent demo:** https://ai-bora-stellar.vercel.app/agent-x402-demo · **Testnet explorer:** [PaymentSplitter contract](https://stellar.expert/explorer/testnet/contract/CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P)

## Screenshots

![AI BORA landing page](docs/screenshots/desktop-home.png)

![Live demo: agent payment confirmed on Stellar testnet](docs/screenshots/demo.gif)

| Live demo, payment confirmed | Landing on mobile |
|---|---|
| ![Live demo with a confirmed payment](docs/screenshots/desktop-demo-confirmed.png) | <img src="docs/screenshots/mobile-home.png" alt="Landing page on mobile" width="300"> |

### Demo video (pending upload)

The 2-minute walkthrough script/storyboard is in [docs/DEMO_VIDEO_SCRIPT.md](docs/DEMO_VIDEO_SCRIPT.md). **No demo video has been recorded or uploaded yet** (tracked in issue **#130**); add the YouTube/Loom link here once it is published publicly/unlisted.

## What it does

- **Agent payments (testnet XLM).** An AI agent pays a provider a fixed price per service: marketing plan 0.05 XLM, sales script 0.03 XLM, contract draft 0.10 XLM. Each purchase gets a unique order ID; the agent CLI calls `POST /api/verify-payment`, which verifies the confirmed on-chain XLM payment (destination, amount, hash memo) against Horizon and records the memo in `used_memos` to prevent replay. The browser demo at `/agent-x402-demo` creates a temporary testnet wallet, funds it with Friendbot, and completes the payment.
  - The full **HTTP 402 x402 protocol** handshake (`GET /api/x402/:service` → `402 Payment Required` with payment headers → pay → retry with `X-Payment: <txHash>` → `200 OK` service content) and real CLI service output are tracked in **#139/#143**; see [x402 protocol](#x402-protocol) below for the target flow and expected CLI output. Current `main` demonstrates the direct testnet XLM payment + Horizon verification loop.
- **Client invoices (testnet USDC).** An authenticated client signs in with a magic link and pays an invoice on `/payment/:id` using testnet USDC (Circle testnet issuer) from the Freighter wallet. The backend verifies the signed XDR, submits it to Horizon, records the payment, and calls `PaymentSplitter` for invoices with a collaborator: 70% to the company, 30% to the collaborator. **Current integration note:** the client's USDC settles to the vendor account first and is then split atomically via `PaymentSplitter.create_and_execute_split`; the contract also supports escrowed `create_payment` → `execute_split`/`cancel_payment`. Moving initial client funds into contract escrow and wiring an admin refund UI is tracked in **#123**.
- **Proposals.** The API anchors a proposal PDF SHA-256 hash on `ProposalRegistry` (`store_proposal`); `/verify/:hash` reads it back from both Firestore and the contract to authenticate a document. The on-chain `client_ref` is hashed (no client PII on-chain).
- **Bóveda (auxiliary vault).** A code-secured Soroban vault that locks tokens and releases them once to whoever presents the code matching the stored SHA-256 hash (`claim(recipient, code)`), with admin `cancel` recovery for unclaimed vaults. Security hardening of code entropy/KDF is tracked in **#128**.
- **Pollar collaborator payout.** Provisions a Pollar custodial Stellar wallet for collaborators to receive their 30% USDC share, and opens a Pollar SEP-24 off-ramp flow from `/collaborator/:id` (“Cash out with Pollar”) to convert USDC to local currency.

## Architecture

**Money flow (current `main`, Stellar testnet):**

```text
CLIENT INVOICE FLOW (testnet USDC)
┌──────────────────────┐   sign USDC payment   ┌──────────────────────┐
│ Browser /payment/:id │ ────────────────────▶ │ Freighter wallet     │
│ (Firebase client)    │ ◀──── signed XDR ──── │ (testnet USDC)       │
└──────────┬───────────┘                       └──────────────────────┘
           │ POST /api/stellar-pay  (Bearer Firebase ID token + signed XDR)
           ▼
┌───────────────────────────────┐  submit/verify  ┌─────────────────────────────┐
│ back/ · Vercel serverless API │ ──────────────▶ │ Stellar Horizon testnet     │
│ stellar-pay.ts · Firestore    │ ◀── tx result ─ │ USDC issuer (testnet)       │
└──────────────┬────────────────┘                 └─────────────────────────────┘
               │ VENDOR_SECRET signs create_and_execute_split (admin = vendor)
               ▼
┌───────────────────────────────┐   70% USDC   ──▶ Company / vendor wallet
│ PaymentSplitter (Soroban)     │
│ contract escrow + 70/30 split │   30% USDC   ──▶ Collaborator / Pollar wallet
└───────────────────────────────┘                 └─ /collaborator/:id
                                                      └─ "Cash out with Pollar" → SEP-24 fiat off-ramp

AGENT PAYMENT FLOW (testnet XLM)
┌───────────────────────────────┐   XLM + hash memo   ┌─────────────────────────┐
│ /agent-x402-demo (temp key)   │ ──────────────────▶ │ Stellar Horizon testnet │
│ or ai/agent.ts CLI            │                     │ vendor wallet           │
└──────────────┬────────────────┘                     └───────────┬─────────────┘
               │ Friendbot funds demo wallet (testnet)            │
               │ CLI POST /api/verify-payment → Horizon check     ▼
               └──────────────────────────────────────▶ Confirmed tx (Stellar Expert)
```

More detailed sequence diagrams, contract functions/events/storage, and deployment topology are in **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

**Monorepo layout:**

```text
front/       React 19 + Vite 6 + TypeScript SPA (Vercel)
back/        Node.js 22 serverless API + Firestore + Firebase Admin (Vercel)
contracts/   Soroban smart contracts (Rust, Soroban SDK v30)
ai/          Autonomous payment agent CLI (Node.js / TypeScript)
docs/        Architecture, threat model, milestones, checklists, demo script, screenshots
```

## Tech stack

| Layer | Stack |
|---|---|
| **Smart contracts** | Rust + Soroban SDK (`contracts/payment_splitter`, `proposal_registry`, `agent_registry`, `boveda`) |
| **Frontend** | React 19 + Vite 6 + TypeScript, Wouter, Framer Motion, Tailwind CSS |
| **Backend** | Node.js 22 serverless functions on Vercel, Firebase Admin SDK |
| **Auth** | Firebase Auth (custom claims) + WebAuthn passkeys (`@simplewebauthn`) + magic-link client login |
| **Payments** | USDC on Stellar (testnet) + Freighter wallet (`@stellar/freighter-api`), Horizon/Soroban RPC |
| **Collaborator payout** | Pollar (`@pollar/core` + Pollar Server API) — SEP-24 fiat off-ramp |
| **Agent payments** | x402 protocol on Stellar (HTTP 402 flow tracked in #139/#143; current demo uses Stellar XLM payments + hash memos) |
| **Database / infra** | Firebase Firestore, Vercel, GitHub Actions CI |

## Quick start (under 10 minutes)

**Prerequisites:** Node.js **22.12+** (Node 22+), npm, git. Rust stable + `wasm32v1-none` target and the Stellar CLI are only needed for contract tests/deployments; Java 21 is only needed for Firestore emulator tests.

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

- The landing page and `/agent-x402-demo` work **without Firebase** (the browser demo only needs testnet Horizon/Friendbot access).
- `/services`, `/payment/:id`, `/client`, `/collaborator/:id`, `/admin` require Firebase web config in `front/.env.local` (the `VITE_FIREBASE_*` values) and, for API calls, Firebase Admin config in `back/.env.local`. Without Firebase config those routes show “Firebase not configured”.
- Leave `VITE_API_URL` empty locally to use the Vite `/api` proxy to `http://127.0.0.1:3001`; set it to the backend origin for a separate deployment.
- For staff passkeys locally, set `WEBAUTHN_ORIGIN=http://localhost:5173` in `back/.env.local`. Passkeys are bound to the enrollment hostname and enrollment requires a recent staff sign-in (≤5 minutes).

## Deployed contracts (Stellar testnet)

| Contract | Testnet address | Stellar Expert |
|---|---|---|
| **PaymentSplitter** | `CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P` | [View on Stellar Expert](https://stellar.expert/explorer/testnet/contract/CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P) |
| **ProposalRegistry** | `CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5` | [View on Stellar Expert](https://stellar.expert/explorer/testnet/contract/CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5) |
| **AgentRegistry** | `CCXDYLNIWJJB7VNTUWBWJOH26LUZOXKE24JWOPE7Y2E3MOTX2TC66T7M` | [View on Stellar Expert](https://stellar.expert/explorer/testnet/contract/CCXDYLNIWJJB7VNTUWBWJOH26LUZOXKE24JWOPE7Y2E3MOTX2TC66T7M) |

Auxiliary contract — **Bóveda** (5,555 XLM testnet vault): [`CCQPCPWS2QY33QC62XFLIX66ZB24SYG6CQZGDRGDOMNDLRPSBSQOWWKV`](https://stellar.expert/explorer/testnet/contract/CCQPCPWS2QY33QC62XFLIX66ZB24SYG6CQZGDRGDOMNDLRPSBSQOWWKV)

> **Mainnet:** not deployed yet. No mainnet contract IDs exist; do not use the testnet addresses above in production. See [docs/MAINNET_CHECKLIST.md](docs/MAINNET_CHECKLIST.md) and issues #131/#125. Testnet defaults live in `front/src/config/contracts.ts` / `front/src/config/boveda.ts` and can be overridden with `VITE_*` env vars; backend IDs are in Vercel env / `back/.env.example`.

## Environment variables

### Frontend (`front/.env.local` — `VITE_*` are public)

| Variable | Purpose |
|---|---|
| `VITE_FIREBASE_API_KEY` … `VITE_FIREBASE_MEASUREMENT_ID` | Firebase web app config (required for authenticated pages) |
| `VITE_API_URL` | Backend origin. Leave empty to use the Vite `/api` proxy locally / same-origin rewrite in production |
| `VITE_POLLAR_PUBLIC_KEY` | Pollar publishable key (`pk_…`) for the collaborator off-ramp modal |
| `VITE_USDC_ISSUER` | Testnet USDC issuer override (default `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`) |
| `VITE_VENDOR_PUBLIC` | Vendor/provider address override for the browser agent demo |
| `VITE_PROPOSAL_REGISTRY_CONTRACT`, `VITE_AGENT_REGISTRY_CONTRACT`, `VITE_PAYMENT_SPLITTER_CONTRACT` | Optional contract-ID overrides (required when pointing to another deployment/mainnet) |
| `VITE_STELLAR_NETWORK` / **`STELLAR_NETWORK`** | `testnet` today (currently set in `front/vercel.json` as `VITE_STELLAR_NETWORK=testnet`). **#125 (open)** introduces a single `STELLAR_NETWORK` switch (`testnet` or `mainnet`) across front/back/ai and requires explicit mainnet IDs when `mainnet`; exact Vite wiring/build var is finalized in #125. Do not deploy mainnet until merged and verified. |

### Backend (`back/.env.local` — secrets, never commit)

| Variable | Purpose |
|---|---|
| `STELLAR_NETWORK` | **Planned/required for mainnet (#125, open):** single switch `testnet` (default) or `mainnet` controlling Horizon/Soroban RPC/passphrase and mainnet contract requirements. Current `main` hardcodes testnet endpoints; verify after #125 merges before any mainnet use. |
| `VENDOR_SECRET`, `VENDOR_PUBLIC` | Vendor signing key and public address; also the PaymentSplitter admin key/address and agent XLM recipient |
| `STELLAR_ADMIN_SECRET`, `STELLAR_ADMIN_PUBLIC` | Proposal anchoring/admin signer (`STELLAR_ADMIN_SECRET` is a fallback for `VENDOR_SECRET`) |
| `USDC_ISSUER`, `USDC_CONTRACT_ID` | Testnet USDC asset issuer (`GBBD47IF…`) and its Soroban SAC contract ID (required for splits) |
| `PROPOSAL_REGISTRY_CONTRACT`, `PAYMENT_SPLITTER_CONTRACT`, `AGENT_REGISTRY_CONTRACT` | Deployed Soroban contract IDs |
| `INTERNAL_API_KEY` | Shared secret for privileged server-to-server routes (`openssl rand -hex 32`) |
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | Firebase Admin SDK credentials |
| `RESEND_API_KEY` | Transactional email (magic links, confirmations) |
| `POLLAR_SECRET_KEY` | Pollar Server API secret (`sec_…`) for collaborator wallet provisioning and token verification |
| `APP_URL` | Public app origin used to build client magic links (default in code `https://aibora.pt`) |
| `WEBAUTHN_ORIGIN` | Exact staff passkey origin (local: `http://localhost:5173`; production HTTPS origin) |
| `ALLOWED_ORIGINS` | Extra comma-separated CORS origins beyond the built-in allowlist |

**Exchange-rate fields (planned, #124 — open):** current `main` charges EUR invoices at the same numeric USDC amount without conversion. The #124 fix will fetch an auditable EUR/USD rate server-side and store `amountEUR`, `amountUSDC`, `exchangeRate`, and `rateTimestamp` on the invoice record (plus a >2% slippage/tolerance check and both amounts in the invoice UI). Exact rate-source env/config keys will be finalized in #124; verify after merge.

### AI agent (`ai/.env`)

| Variable | Purpose |
|---|---|
| `CLIENT_SECRET` | Stellar secret of the paying agent account (funded testnet account) |
| `VENDOR_PUBLIC` | Provider/vendor public key that receives the XLM payment |
| `API_URL` | Backend origin used for payment verification (`POST /api/verify-payment`; x402 endpoint after #139/#143) |
| `STELLAR_NETWORK` | Planned (#125, open): `testnet` default / `mainnet`; current `ai/agent.ts` hardcodes testnet Horizon/passphrase. |

## Run the demo

**Browser (current `main`):** open [`/agent-x402-demo`](https://ai-bora-stellar.vercel.app/agent-x402-demo). The page creates a temporary testnet wallet, funds it with Friendbot, pays the provider in testnet XLM with a hash memo (`sha256("AI-BORA:<service>")`), confirms the transaction on Horizon, and links to Stellar Expert. No real funds are used. Once **#139** merges, the page will also show the HTTP 402 x402 exchange log and delivered service content.

**CLI agent (current `main`):** set `CLIENT_SECRET`, `VENDOR_PUBLIC`, and `API_URL` in `ai/.env`, then:

```bash
npm --prefix ai start
```

Current `main` pays all three services (`marketing-plan` 0.05, `sales-script` 0.03, `contract-draft` 0.10 XLM) from the configured account, submits each transaction to Horizon, and asks `POST /api/verify-payment` to verify the hash-memo payment. Issue **#143** upgrades this to a service-ID argument and prints the delivered service output; issue **#139** adds the full HTTP 402 provider exchange.

## x402 protocol

**x402** is an HTTP payment protocol: a client requests a resource, the provider responds with **HTTP 402 Payment Required** plus payment details, the client pays on-chain (here, a Stellar XLM transaction), then retries the request with proof of payment and receives the resource.

Target flow tracked in **#139/#143** (`/api/x402/:service` is **not yet in current `main`**):

```text
1. GET /api/x402/marketing-plan
   ← 402 Payment Required
     X-Payment-Amount: <price>
     X-Payment-Asset: XLM
     X-Payment-Destination: <vendor public key>
     X-Payment-Memo-Hash: <hash>

2. Agent signs and submits Stellar payment to destination with the memo
   → tx hash confirmed on Horizon

3. GET /api/x402/marketing-plan
   X-Payment: <txHash>
   ← 200 OK `{ "brief": "..." }` (actual service output)
```

The provider validates destination, asset/amount, memo, and replay protection (same Horizon verification principles as `back/handlers/verify-payment.ts`) before returning the service result. Until #139/#143 merge, `/agent-x402-demo` demonstrates the payment/verification primitives directly.

**Expected CLI example output** (spec in **#143**; not yet verified in `main` — the price/asset in this example reflects the issue spec, while current `main` charges 0.05 XLM for `marketing-plan`):

```bash
$ npx tsx ai/agent.ts marketing-plan

🤖 AI BORA Agent starting...
📝 Service: marketing-plan (1.00 USDC)
🔑 Agent wallet: GDQX...
💰 Funded via Friendbot
📤 Sending payment...
   TX: abc123def456...
   Confirmed in ledger 54321
✅ Service delivered:

--- MARKETING BRIEF ---
Target: SMB companies in LatAm
Key message: Instant, transparent payments for your team
Channels: LinkedIn, Instagram, WhatsApp
CTA: "Try the live demo →"
-----------------------
```

*(Expected service templates in #143: `marketing-plan` → 5-bullet marketing brief; `sales-script` → 10-line sales script; `contract-draft` → simple service agreement template.)*

## Contract addresses & API routes

Contract IDs and explorer links are in [Deployed contracts](#deployed-contracts-stellar-testnet) above. Full function/event/storage reference for `PaymentSplitter`, `ProposalRegistry`, `AgentRegistry`, and `Bóveda` is in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#2-smart-contract-interactions).

| API route | Purpose |
|---|---|
| `GET /api/ping` | Health check |
| `POST /api/client-magic-link`, `POST /api/client-login-validate` | Client magic-link sign-in (single-use, rate-limited) |
| `POST /api/staff-passkey` | Staff WebAuthn passkey enrollment/authentication |
| `GET /api/stellar-pay`, `POST /api/stellar-pay` | Authenticated USDC invoice checkout, payment confirmation, split status/polling |
| `POST /api/verify-payment` | Validate agent testnet XLM payment on Horizon + replay protection |
| `POST /api/anchor-proposal`, `GET`/`POST /api/verify-proposal` | Anchor proposal hash on ProposalRegistry; verify against Firestore + chain |
| `POST /api/public-proposal` | Token-based public proposal retrieval/response |
| `POST /api/quote-request` | Create quote request + client record (rate-limited) |
| `POST /api/pollar-register`, `POST /api/pollar-verify` | Authenticated Pollar wallet provisioning and token verification |
| `POST /api/send-email`, `POST /api/task-approve` | Notifications and admin task review |
| `POST /api/sign-and-submit`, `POST /api/set-admin-claim` | Privileged server-to-server routes (`x-api-key: INTERNAL_API_KEY`) |
| `GET/POST /api/x402/:service` | **Planned (#139/#143)** — real HTTP 402 provider flow, not in current `main` |

## How to run tests

```bash
# Soroban contracts (workspace: payment_splitter, proposal_registry, agent_registry, boveda)
cargo test --workspace --manifest-path contracts/Cargo.toml
# or a single contract, e.g.:
# cd contracts/payment_splitter && cargo test

# Backend: typecheck + unit/stellar/local test suites
npm --prefix back run lint
npm --prefix back test

# Firestore security rules against the Firebase emulator (needs Java 21 + npm install at repo root)
npm ci
npx firebase emulators:exec --only firestore --project demo-ai-bora \
  "npm --prefix back run test:rules"

# Frontend typecheck + production build
npm --prefix front run lint
npm --prefix front run build

# Everything typechecked at once
npm run lint
```

GitHub Actions (`.github/workflows/ci.yml`) runs gitleaks secret scanning, front lint/build, back lint + tests, Firestore emulator rules tests, AI lint, and contract workspace tests on pushes/PRs. The deploy job runs on pushes to `main`; note **#129** (open) tracks pinning `vercel@latest` and ensuring deploy credentials fail closed.

Manual frontend smoke checks are in [docs/TEST_CHECKLIST.md](docs/TEST_CHECKLIST.md) (not yet manually verified against the planned UI changes).

## Deploy contracts (testnet)

```bash
rustup target add wasm32v1-none
cargo test --locked --workspace --manifest-path contracts/Cargo.toml
stellar contract build --locked --manifest-path contracts/Cargo.toml --out-dir contracts/target/deploy

PROPOSAL_REGISTRY_CONTRACT=$(stellar contract deploy --network testnet \
  --source "$DEPLOYER" --wasm contracts/target/deploy/proposal_registry.wasm \
  -- --admin "$PROPOSAL_ADMIN_PUBLIC")

PAYMENT_SPLITTER_CONTRACT=$(stellar contract deploy --network testnet \
  --source "$DEPLOYER" --wasm contracts/target/deploy/payment_splitter.wasm \
  -- --admin "$VENDOR_PUBLIC")

AGENT_REGISTRY_CONTRACT=$(stellar contract deploy --network testnet \
  --source "$DEPLOYER" --wasm contracts/target/deploy/agent_registry.wasm \
  -- --admin "$AGENT_ADMIN_PUBLIC")

PROPOSAL_REGISTRY_CONTRACT="$PROPOSAL_REGISTRY_CONTRACT" \
PAYMENT_SPLITTER_CONTRACT="$PAYMENT_SPLITTER_CONTRACT" \
AGENT_REGISTRY_CONTRACT="$AGENT_REGISTRY_CONTRACT" \
node contracts/check-deployment.mjs
```

Update the three contract IDs in `back` Vercel/env (`back/.env.local`), frontend config/env (`VITE_*_CONTRACT` or defaults in `front/src/config/contracts.ts`), and README after any redeployment. `contracts/check-deployment.mjs` currently checks against `--network testnet`.

### Mainnet deployment checklist (summary)

**Not yet deployed to mainnet — blocked.** Before deploying, complete the gates in [docs/MAINNET_CHECKLIST.md](docs/MAINNET_CHECKLIST.md):

1. Merge and verify **#125** (`STELLAR_NETWORK` single switch; testnet URLs/Friendbot disabled on mainnet; mainnet contract IDs required), **#121** (admin-claim second factor/rate limit/audit logs), **#120** (configurable split ratio), and close/risk-accept remaining audit items **#122–#129**.
2. Produce a tested contract release build and fund a mainnet deployer wallet + dedicated mainnet vendor/admin keys (hardware wallet/multisig recommended; never in frontend/repo).
3. Deploy `PaymentSplitter`, `ProposalRegistry`, `AgentRegistry` to mainnet with the current constructor arguments (updated for #120 if it changes the ABI), record deploy tx hashes and verify interfaces on mainnet.
4. Update backend/frontend production env with mainnet `STELLAR_NETWORK`, contract IDs, official Circle mainnet USDC issuer/SAC, keys, and production Firebase/Pollar config; remove testnet defaults.
5. Verify all three contracts on [Stellar Expert mainnet](https://stellar.expert/explorer/public/) and execute at least one real mainnet USDC end-to-end payment + split, reconciled in Firestore and recorded in issue #131.

## Security & admin bootstrap

Security documentation: **[docs/THREAT_MODEL.md](docs/THREAT_MODEL.md)** (assets, threat actors, threat matrix for audit items **#120–#129** including **#128 Bóveda**, monitoring rules, incident response/key rotation) and **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#5-security-model)**. Review by Jenny is pending.

- **Secrets never in the frontend.** Only `VITE_*` values are exposed to the browser; `VENDOR_SECRET`, `STELLAR_ADMIN_SECRET`, `INTERNAL_API_KEY`, Firebase service account keys, `POLLAR_SECRET_KEY`, and `RESEND_API_KEY` belong in Vercel server env only. CI runs `gitleaks`.
- **Contract escrow & atomic splits.** `PaymentSplitter` stores escrowed funds in contract storage (`create_payment` → `execute_split`/`cancel_payment`) and supports atomic `create_and_execute_split` with create-only payment IDs and status guards. **#123 (open)** tracks routing the initial client payment into contract escrow and adding the admin refund/cancel UI; current checkout first settles USDC to the vendor account then splits atomically.
- **Auth.** Firebase ID tokens with server-assigned custom claims (`admin`, `salesRep`, `client`); clients use `uid=client:<id>`; staff use WebAuthn passkeys bound to `WEBAUTHN_ORIGIN` with 5-minute single-use challenges and a recent-sign-in requirement for enrollment; Firestore rules default-deny. Firestore rules/hardening for salesRep scoping (#122/#126), E2E coverage (#137), and other audit findings are tracked and listed with status in the threat model.
- **Magic-link tokens (fragment, 5-minute TTL).** Client sign-in links are single-use and stored hashed. The **#127** hardening (open; verify after merge) moves the token from the URL path into the **URL fragment** (`https://<app>/client/login#<token>`) with a **≤5-minute TTL**, so the token is never sent to servers or captured by Vercel Analytics/request logs; current `main` still uses a path token with 24-hour expiry. Do not treat the fragment/5-minute behavior as live until #127 is merged and verified.
- **Admin bootstrap (one-time CLI, not an open endpoint).** Promote the first admin server-side with `INTERNAL_API_KEY`; there is no public browser admin-registration flow. Never expose this key in frontend code. The route is disabled (`503`) if `INTERNAL_API_KEY` is unset and rejects missing/wrong keys; it also has a role-conflict guard (`force=true` to overwrite). Example one-time call (run from a secure server/terminal; replace the placeholder email; rotate the key afterwards):

  ```bash
  curl -X POST https://aibora-api.vercel.app/api/set-admin-claim \
    -H "Content-Type: application/json" \
    -H "x-api-key: $INTERNAL_API_KEY" \
    -d '{"email":"admin@your-domain.example","role":"admin"}'
  ```

  The user must sign out/in (or refresh their ID token) for the claim to take effect. **#121 (open)** hardens this flow with an admin-ID-token second factor, rate limit, and Firestore `audit_logs`; the one-time first-admin bootstrap exception should be documented in `docs/ADMIN_BOOTSTRAP.md` when that guide is available in your branch — otherwise use this section as the reference and verify the final bootstrap procedure after #121 merges.
- **Incident response / key rotation:** see [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md#5-incident-response) (project/security contact: `geral@aibora.pt`). `PaymentSplitter` has no global pause; the admin can cancel a specific `pending` payment via `cancel_payment(admin, id)` (refund goes to the admin argument), and compromised contract admin keys require deploying a new contract/admin because no `set_admin` exists.

## Documentation

| Document | What it covers |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System overview, all contract functions/events/storage, step-by-step flow diagrams, Why Stellar, security model, deployment topology |
| [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) | Assets, threat actors, threat matrix (#120–#129 incl. #128), monitoring/alerting rules, incident response & key rotation |
| [docs/MILESTONES.md](docs/MILESTONES.md) | Internal planning: 3 tranches, measurable deliverables, budget allocation, team, acceptance criteria (not public submission) |
| [docs/TEST_CHECKLIST.md](docs/TEST_CHECKLIST.md) | Manual frontend smoke checklist for `/services`, quote flow, `/agent-x402-demo`, Stellar Expert (not yet manually verified) |
| [docs/MAINNET_CHECKLIST.md](docs/MAINNET_CHECKLIST.md) | Mainnet prerequisites (#120/#121/#125), deployment commands for 3 contracts, post-deploy env, verification, real payment (blocked/not performed) |
| [docs/DEMO_VIDEO_SCRIPT.md](docs/DEMO_VIDEO_SCRIPT.md) | 90–120s shot-by-shot demo video script/storyboard; recording/upload pending (#130) |
| [docs/screenshots/](docs/screenshots/) | Existing app screenshots/GIF used above |

> **Admin bootstrap docs:** the one-time bootstrap procedure is summarized in [Security & admin bootstrap](#security--admin-bootstrap) above. A separate `docs/ADMIN_BOOTSTRAP.md` guide may be added by another branch; it is not present in this branch, so no link is provided here until that file exists.

## Contributing

1. Create a branch from `main` named for the change, e.g., `fix/invoice-checkout`.
2. Run the checks for the areas you changed (see [How to run tests](#how-to-run-tests)).
3. Open a pull request and link the related issue.
4. Keep docs in sync when changing contract ABI, API routes, env vars, or security behavior (especially `docs/ARCHITECTURE.md`, `docs/THREAT_MODEL.md`, `docs/MAINNET_CHECKLIST.md`).

Staff passkeys: set `WEBAUTHN_ORIGIN=http://localhost:5173` in `back/.env.local`. Sign in with a staff account and start passkey setup within five minutes. Passkeys are bound to the enrollment hostname.

The root `.firebaserc` defaults to `stellar-7ce04`. Run Firebase CLI commands from the repository root. See [LICENSE](LICENSE) (MIT).

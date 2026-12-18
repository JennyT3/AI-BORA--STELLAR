# AI BORA — Technical Architecture

> **Status:** Baseline architecture for the current `main` branch and the open hardening work tracked in issues **#120–#129** and **#139/#142/#143**. Items that are not merged yet are explicitly marked as planned/open. Review by Jenny is **pending**.
>
> Related documents: [Threat model](THREAT_MODEL.md) · [Mainnet checklist](MAINNET_CHECKLIST.md) · [Milestones](MILESTONES.md) · [Test checklist](TEST_CHECKLIST.md)

## 1. System overview

AI BORA is a monorepo for autonomous agent payments and client invoice payments on Stellar:

| Component | Location | Responsibility |
|---|---|---|
| Frontend | `front/` | React 19 + Vite 6 + TypeScript SPA. Landing page, `/services` service simulator and quote request, `/agent-x402-demo`, client invoice checkout (`/payment/:id`), admin/collaborator portals, proposal verification, Bóveda page. |
| Backend | `back/` | Vercel serverless Node.js API. Firebase Admin auth/Firestore, Stellar Horizon/Soroban transaction construction and verification, email (Resend), Pollar server API. |
| Smart contracts | `contracts/` | Rust + Soroban SDK v30 workspace: `payment_splitter`, `proposal_registry`, `agent_registry`, plus auxiliary `boveda`. |
| Agent CLI | `ai/` | Node/TypeScript agent (`ai/agent.ts`) that signs testnet XLM payments and asks the backend to verify them. |
| Data/auth | Firebase | Firestore database + Firebase Auth (custom claims, client magic-link custom tokens, staff WebAuthn passkeys). |
| External services | — | Freighter wallet, Stellar Horizon/Soroban RPC, Friendbot (testnet only), Pollar (`@pollar/core` + Pollar Server API), Resend, Vercel. |

### Three user flows

1. **Client invoice payment (USDC, via Freighter → PaymentSplitter split).**
   A signed-in client opens `/payment/:id`. Freighter signs a testnet USDC payment from the client wallet to the configured vendor account (`VENDOR_PUBLIC`) with a hash memo binding the invoice. The backend (`POST /api/stellar-pay`) verifies the signed envelope, submits it to Horizon, records the payment in Firestore, and — when the invoice has a collaborator — invokes `PaymentSplitter.create_and_execute_split` with the vendor key so the USDC is split **70% company / 30% collaborator** on-chain.
   *Current-integration note:* **#123** tracks moving the client's USDC into the contract escrow before settlement and exposing an admin refund/cancel action. In current `main`, `PaymentSplitter` supports escrowed `create_payment` → `execute_split`/`cancel_payment`, while `/api/stellar-pay` uses the atomic `create_and_execute_split` path after the client payment reaches the vendor account. This distinction is important when reviewing the threat model.

2. **AI agent pays a provider (testnet XLM, x402).**
   The browser demo at `/agent-x402-demo` creates a temporary testnet keypair, funds it with Friendbot, and sends a testnet XLM payment to the provider (`VENDOR_PUBLIC`) with a hash memo identifying the service. The CLI (`ai/agent.ts`) does the same from a funded testnet account and calls `POST /api/verify-payment`, which checks the Horizon transaction (destination, exact native XLM amount, hash memo, success) and records the memo in `used_memos` to prevent replay. **#139/#143** track the full HTTP 402 x402 protocol exchange (`GET /api/x402/:service` → `402 Payment Required` with payment headers → pay → retry with `X-Payment: <txHash>` → `200` service content) and real CLI output; it is not yet merged in current `main`.

3. **Collaborator receives 30% split and cashes out via Pollar (SEP-24).**
   When an invoice has a collaborator, `PaymentSplitter` sends the collaborator's 30% USDC share to the collaborator's Stellar address (or a Pollar-provisioned custodial wallet). The collaborator opens `/collaborator/:id` and chooses **Cash out with Pollar**, which opens the `@pollar/core` email-OTP flow, quotes a local-currency off-ramp (`getRampsQuote` with `direction: 'offramp'`), creates the off-ramp (`createOffRamp`), handles KYC when required, and polls the transaction status. Server-side, `/api/pollar-register` and `/api/pollar-verify` require a valid Firebase session and use `POLLAR_SECRET_KEY`; the secret never reaches the browser.

---

## 2. Smart contract interactions

### Deployed testnet contracts

| Contract | Testnet contract ID | Explorer |
|---|---|---|
| PaymentSplitter | `CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P) |
| ProposalRegistry | `CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5) |
| AgentRegistry | `CCXDYLNIWJJB7VNTUWBWJOH26LUZOXKE24JWOPE7Y2E3MOTX2TC66T7M` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CCXDYLNIWJJB7VNTUWBWJOH26LUZOXKE24JWOPE7Y2E3MOTX2TC66T7M) |
| Bóveda (auxiliary vault) | `CCQPCPWS2QY33QC62XFLIX66ZB24SYG6CQZGDRGDOMNDLRPSBSQOWWKV` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CCQPCPWS2QY33QC62XFLIX66ZB24SYG6CQZGDRGDOMNDLRPSBSQOWWKV) |

Network constants in current `main`: Stellar **testnet** passphrase `Test SDF Network ; September 2015`, Horizon `https://horizon-testnet.stellar.org`, Soroban RPC `https://soroban-testnet.stellar.org`, testnet USDC issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`. These are hardcoded/prefixed to testnet in several places; **#125** tracks a single `STELLAR_NETWORK` switch for mainnet.

Contract source: `contracts/*/src/lib.rs`. Contract interfaces are deployed from the WASMs built by `stellar contract build`; `contracts/check-deployment.mjs` compares the local WASM interface to the deployed interface (currently testnet-only).

### 2.1 PaymentSplitter (`contracts/payment_splitter/src/lib.rs`)

**Purpose.** Escrows a payment token (testnet USDC SAC in production flows) and distributes it using the fixed 70% company / 30% collaborator split. The admin is an `Address` set once in the constructor (deployed with the vendor account as admin); all state-changing admin functions require `require_auth()` on that admin. The contract currently has **no** `set_admin`, no global pause, and a hardcoded 70/30 ratio (#120 tracks configurability).

**Storage schema**

| Storage | Key | Value type | Notes |
|---|---|---|---|
| Instance | `DataKey::Admin` | `Address` | Splitter admin; set by `__constructor`, required for every admin mutation. |
| Persistent | `DataKey::Payment(String)` | `Payment` | One record per payment ID; TTL extended on create/mutate (`TTL_THRESHOLD = 50_000`, `TTL_EXTEND = 100_000`, completed/cancelled TTL `200_000`). |

`Payment` (`#[contracttype]`):
```text
total_amount: i128
admin_amount: i128          # 70% by default
collaborator_amount: i128   # 30% by default
status: String              # "pending" | "completed" | "cancelled"
token_contract: Address     # token SAC contract address
admin_address: Address      # recipient of admin amount (and refund destination on cancel)
collaborator_address: Address
created_at: u64             # ledger timestamp
```

Split calculation: `admin_amount = total / 100 * 70 + total % 100 * 70 / 100`, `collaborator_amount = total - admin_amount`. The contract rejects amounts that produce zero for either side (`"Payment amount too small for split"`).

**Public functions**

| Function | Arguments | Returns | Auth / behavior |
|---|---|---|---|
| `__constructor` | `env`, `admin: Address` | — | Stores `DataKey::Admin` in instance storage. |
| `create_payment` | `env`, `admin: Address`, `id: String`, `total_amount: i128`, `token_contract: Address`, `admin_address: Address`, `collaborator_address: Address` | `String` (`id`) | Admin auth; rejects duplicate `id` (`"Payment id already exists"`); transfers `total_amount` from `admin` into the contract (escrow); stores a `pending` payment; emits `PaymentCreated`. |
| `execute_split` | `env`, `admin: Address`, `id: String` | `(i128, i128)` (`admin_amount`, `collaborator_amount`) | Admin auth; rejects missing, already completed, or cancelled payments; sets status `completed`; transfers `admin_amount` to `admin_address` and `collaborator_amount` to `collaborator_address` from contract balance; emits `PaymentSplit`. |
| `cancel_payment` | `env`, `admin: Address`, `id: String` | — | Admin auth; rejects missing/completed/already-cancelled payments; sets status `cancelled`; refunds full `total_amount` from contract to `admin`; emits `PaymentCancelled`. |
| `create_and_execute_split` | `env`, `admin: Address`, `id: String`, `total_amount: i128`, `token_contract: Address`, `admin_address: Address`, `collaborator_address: Address` | `(i128, i128)` | Admin auth; atomic create+escrow+split in one invocation; emits `PaymentCreated` then `PaymentSplit`; used by `/api/stellar-pay` in current `main` (with `admin` = `admin_address` = vendor). |
| `get_payment` | `env`, `id: String` | `Option<Payment>` | Read-only persistent lookup. |
| `get_status` | `env`, `id: String` | `Option<String>` | Returns stored status or `None`. |
| `extend_payment_ttl` | `env`, `admin: Address`, `id: String` | — | Admin auth; extends one payment's persistent TTL and the instance TTL. |
| `payment_exists` | `env`, `id: String` | `bool` | Persistent key existence check. |
| `calculate_split` | `total_amount: i128` | `(i128, i128)` | Pure helper for the current 70/30 split. |

**Events emitted** (`#[contractevent]`)

| Topics | Data format | Struct fields |
|---|---|---|
| `["payment", "created"]` | `vec` | `PaymentCreated { id: String, total_amount: i128 }` |
| `["payment", "split"]` | `vec` | `PaymentSplit { id: String, admin_amount: i128, collaborator_amount: i128 }` |
| `["payment", "cancelled"]` | `vec` | `PaymentCancelled { id: String, refund_amount: i128 }` |

**Planned interface changes (not in current `main`).** Issue **#120** adds a configurable `split_bps: u32` (basis points) to the constructor/payment record, `set_default_split_bps(admin, bps)` for future invoices, and updates tests/frontend/backend to pass the rate. **#123** tracks direct escrow of client payments and an admin refund/cancel UI. **#137** references a split-ratio update test (`split_ratio_update_affects_next_payment_only`). Verify exact signatures after those PRs merge; `docs/ARCHITECTURE.md` will need a follow-up update if the ABI changes.

### 2.2 ProposalRegistry (`contracts/proposal_registry/src/lib.rs`)

**Purpose.** Anchors a proposal's SHA-256 PDF hash and opaque client reference on-chain, tracks a proposal lifecycle status, and lets anyone verify a hash against a stored proposal ID.

**Storage schema**

| Storage | Key | Value type | Notes |
|---|---|---|---|
| Instance | `DataKey::Admin` | `Address` | Registry admin; only admin can store/update; no `set_admin`. |
| Persistent | `DataKey::Proposal(String)` | `Proposal` | One record per proposal ID; TTL thresholds 50 000 / 100 000; paid/completed extended to 200 000. |

`Proposal` (`#[contracttype]`):
```text
client_ref: String      # opaque reference; backend derives sha256("aibora/proposal-client-ref/v1:<proposalId>") to avoid PII on-chain
pdf_hash: Bytes         # SHA-256 PDF hash
amount: i128            # base units (amount * 10^7)
status: String          # "pending" | "accepted" | "rejected" | "paid" | "completed"
created_at: u64
```

**Public functions**

| Function | Arguments | Returns | Auth / behavior |
|---|---|---|---|
| `__constructor` | `env`, `admin: Address` | — | Stores `DataKey::Admin`. |
| `store_proposal` | `env`, `admin: Address`, `id: String`, `client_ref: String`, `pdf_hash: Bytes`, `amount: i128` | — | Admin auth; unique `id` (`"Proposal id already exists"`); stores `pending`; emits `ProposalStored`. |
| `get_proposal` | `env`, `id: String` | `Option<Proposal>` | Read-only lookup. |
| `update_status` | `env`, `admin: Address`, `id: String`, `new_status: String` | — | Admin auth; missing ID returns without error; allows only `pending → accepted/rejected`, `accepted → paid/rejected`, `paid → completed`; stores and extends TTL (longer for paid/completed); emits `ProposalStatus`. |
| `verify_hash` | `env`, `id: String`, `expected_hash: Bytes` | `bool` | Returns true iff a proposal with `id` exists and `pdf_hash == expected_hash`. |
| `extend_proposal_ttl` | `env`, `admin: Address`, `id: String` | — | Admin auth; extends one proposal and instance TTL. |
| `get_status` | `env`, `id: String` | `Option<String>` | Returns stored status or `None`. |
| `get_created_at` | `env`, `id: String` | `Option<u64>` | Returns `created_at` or `None`. |
| `proposal_exists` | `env`, `id: String` | `bool` | Persistent key existence check. |

**Events emitted**

| Topics | Data format | Struct fields |
|---|---|---|
| `["proposal", "stored"]` | `vec` | `ProposalStored { id: String, pdf_hash: Bytes }` |
| `["proposal", "status"]` | `vec` | `ProposalStatus { id: String, status: String }` |

Backend usage: `back/handlers/anchor-proposal.ts` verifies `proposalId`/`pdfHash` against Firestore, requires an admin/salesRep ID token or `INTERNAL_API_KEY`, signs `store_proposal` with `VENDOR_SECRET || STELLAR_ADMIN_SECRET`, and returns the tx hash. `back/handlers/verify-proposal.ts` reads Firestore by `pdfHash` and simulates `get_proposal` on the configured registry (and legacy registry) to confirm the on-chain hash.

### 2.3 AgentRegistry (`contracts/agent_registry/src/lib.rs`)

**Purpose.** On-chain registry of AI agent service providers, their per-service prices, active status, and cumulative recorded earnings.

**Storage schema**

| Storage | Key | Value type | Notes |
|---|---|---|---|
| Instance | `DataKey::Admin` | `Address` | Registry admin (can record payments); set in constructor; no `set_admin`. |
| Persistent | `DataKey::Agent(Address)` | `Agent` | One record per agent address; TTL thresholds 50 000 / 100 000. |

`Agent` (`#[contracttype]`):
```text
address: Address
name: String
services: Map<AgentService, i128>   # price in Stellar base units
total_earned: i128
active: bool
```

`AgentService` (`#[contracttype]` enum): `MarketingAnalysis`, `SalesScript`, `ContractDraft`, `Custom`.

**Public functions**

| Function | Arguments | Returns | Auth / behavior |
|---|---|---|---|
| `__constructor` | `env`, `admin: Address` | — | Stores `DataKey::Admin`. |
| `register_agent` | `env`, `agent: Address`, `name: String`, `services: Map<AgentService, i128>` | — | `agent.require_auth()`; duplicate registration panics (`"Agent already registered"`); sets `total_earned = 0`, `active = true`; emits `AgentRegistered`. |
| `get_agent` | `env`, `agent: Address` | `Option<Agent>` | Read-only lookup. |
| `update_rates` | `env`, `agent: Address`, `services: Map<AgentService, i128>` | — | `agent.require_auth()`; updates if record exists; emits `AgentRatesUpdated`. |
| `record_payment` | `env`, `admin: Address`, `agent: Address`, `amount: i128` | — | Admin auth (`owner == admin` + `require_auth`); requires existing agent and `amount > 0`; checked-add into `total_earned`; emits `AgentPaid`. |
| `deactivate_agent` | `env`, `agent: Address` | — | `agent.require_auth()`; sets `active = false` if exists; emits `AgentDeactivated`. |
| `get_service_price` | `env`, `agent: Address`, `service: AgentService` | `i128` | Returns price or `0` when agent/service is missing. |
| `get_total_earned` | `env`, `agent: Address` | `i128` | Returns cumulative earnings or `0` if missing. |

**Events emitted**

| Topics | Data format | Struct fields |
|---|---|---|
| `["agent", "registered"]` | `single-value` | `AgentRegistered { agent: Address }` |
| `["agent", "rates"]` | `single-value` | `AgentRatesUpdated { agent: Address }` |
| `["agent", "paid"]` | `vec` | `AgentPaid { agent: Address, amount: i128 }` |
| `["agent", "disabled"]` | `single-value` | `AgentDeactivated { agent: Address }` |

### 2.4 Bóveda (`contracts/boveda/src/lib.rs`) — auxiliary vault

**Purpose.** Locks a token amount (the testnet deployment is documented as 5,555 XLM native SAC) and releases the full amount once to the recipient who presents a code whose SHA-256 hash matches the stored hash. Admin can cancel an unclaimed vault.

**Storage schema** (all instance storage)

| Key | Value type |
|---|---|
| `DataKey::Admin` | `Address` |
| `DataKey::Token` | `Address` |
| `DataKey::CodeHash` | `BytesN<32>` |
| `DataKey::Amount` | `i128` |
| `DataKey::Claimed` | `bool` |

TTL: `TTL_THRESHOLD = 100_000`, `TTL_EXTEND = 500_000`; `MIN_CODE_LEN = 16` bytes.

**Public functions**

| Function | Arguments | Returns | Auth / behavior |
|---|---|---|---|
| `init` | `env`, `admin: Address`, `token: Address`, `code_hash: BytesN<32>`, `amount: i128` | — | `admin.require_auth()`; one-time (`AlreadyInitialized`); `amount > 0`; transfers `amount` from admin into vault; stores config; `Claimed = false`. |
| `claim` | `env`, `recipient: Address`, `code: Bytes` | `i128` | `recipient.require_auth()`; rejects code shorter than 16 bytes (`CodeTooShort`), already claimed (`AlreadyClaimed`), or SHA-256 mismatch (`WrongCode`); marks claimed before transfer; sends entire balance to `recipient`; returns amount. |
| `cancel` | `env`, `admin: Address` | `i128` | Admin auth; rejects if claimed; marks claimed; refunds full amount to admin; returns amount. |
| `extend_ttl_vault` | `env`, `admin: Address` | — | Admin auth; extends instance TTL. |
| `balance` | `env` | `i128` | Token balance of the contract. |
| `is_claimed` | `env` | `bool` | Whether the vault is claimed/cancelled. |
| `vault_amount` | `env` | `i128` | Stored locked amount (or `0`). |

**Events emitted.** None in current source. **Errors:** `VaultError` = `AlreadyInitialized(1)`, `NotInitialized(2)`, `InvalidAmount(3)`, `AlreadyClaimed(4)`, `WrongCode(5)`, `CodeTooShort(6)`. Security limitation #128: the code's plain SHA-256 hash is stored on-chain; the contract enforces a 16-byte minimum, but offline brute-force resistance and stronger KDF/off-chain verification remain open in **#128**.

---

## 3. Data flow diagrams

### Flow 1 — Client invoice payment (USDC) → PaymentSplitter split

```mermaid
sequenceDiagram
    actor Client
    participant UI as Frontend /payment/:id
    participant FW as Freighter wallet
    participant API as back /api/stellar-pay
    participant H as Horizon testnet
    participant DB as Firestore
    participant RPC as Soroban RPC
    participant PS as PaymentSplitter

    Client->>UI: Open invoice payment link (signed in via magic-link session)
    UI->>API: GET /api/stellar-pay?paymentLinkId=... (Bearer Firebase ID token)
    API->>DB: Load payment_links, invoice, ownership check
    API-->>UI: amount, recipient (VENDOR_PUBLIC), usdcIssuer, status
    UI->>FW: Connect wallet
    UI->>H: Load client account balances (USDC trustline check)
    UI->>UI: Build USDC payment tx: destination = VENDOR_PUBLIC, hash memo = sha256("AI-BORA:invoice:INVOICE_ID")
    UI->>FW: signTransaction(tx, TESTNET passphrase)
    FW-->>UI: signed XDR
    UI->>API: POST /api/stellar-pay { paymentLinkId, txSignedXdr, clientAddress }
    API->>API: Validate token, ownership, single USDC payment, exact amount, issuer, memo, <=5 min expiry
    API->>DB: Transaction: create used_memos doc + set invoice.paymentAttempt
    API->>H: submitTransaction(signed XDR)
    H-->>API: tx hash / ledger
    API->>H: Confirm transaction
    API->>DB: Mark invoice paid, link/task updates; create invoice_split_jobs if collaborator present
    alt Invoice has collaborator
        API->>RPC: verifySplitDeployment (WASM spec, admin == vendor, USDC SAC)
        API->>RPC: prepare & sign create_and_execute_split(VENDOR_PUBLIC, invoiceId, amountStroops, USDC SAC, vendor, collaborator/Pollar address)
        RPC-->>PS: execute contract call
        PS->>PS: create_record: transfer USDC vendor → contract; split_record: 70% → vendor, 30% → collaborator
        PS-->>RPC: PaymentCreated + PaymentSplit events / tx result
        API->>DB: splitStatus succeeded + splitTxHash (+ Pollar wallet fields when applicable)
    else No collaborator
        API->>DB: splitStatus not_required (vendor retains payment)
    end
    API-->>UI: status paid + txHash + splitTxHash/splitStatus
    UI->>UI: Poll action:"check" while confirming/split pending; show Stellar Expert links
```

Step-by-step:

1. **Authentication.** Client signs in via magic link (`POST /api/client-magic-link` → email link → `POST /api/client-login-validate` validates single-use token and mints a Firebase custom token with `uid = client:<clientId>`, claim `role: client`, `clientId`). The frontend exchanges it with `signInWithCustomToken`.
2. **Checkout read.** `GET /api/stellar-pay?paymentLinkId=...` requires a valid Firebase ID token (`Authorization: Bearer …`), checks the session owns the invoice or is admin, validates the invoice has itemized services/positive amount, and returns `amount` (USDC decimal string), `recipient` (`VENDOR_PUBLIC`), `usdcIssuer`, status, `splitStatus`, and transaction hashes. If a collaborator is configured it also checks `verifySplitDeployment` and returns `503 split_unavailable` when the splitter/USDC setup is incompatible.
3. **Client signs.** `/payment/:id` loads the client's Stellar account via Horizon and checks the USDC trustline. It builds a single `Operation.payment` of USDC (asset `USDC`, `USDC_ISSUER`) to `VENDOR_PUBLIC`, amount equal to invoice total, with hash memo `sha256("AI-BORA:invoice:<invoiceId>")`, and asks Freighter (`@stellar/freighter-api`) to sign; the browser never sees server secrets.
4. **Backend validation.** `POST /api/stellar-pay` verifies the Firebase session, invoice ownership, one payment operation from `clientAddress` to the vendor with the exact USDC asset/amount/memo, non-empty signature, and transaction expiry within 5 minutes. It atomically checks/updates `invoices` (`paymentAttempt`) and creates a `used_memos` document to block replay before submitting to Horizon.
5. **Settlement.** On Horizon success, `settlePayment` sets invoice `status: paid`, `paymentTxHash`, `paidAt`, updates payment links/tasks, and if `collaboratorExternalId` or `collaboratorAddress` exists creates an `invoice_split_jobs/{invoiceId}` job with `splitStatus: pending`. Otherwise `splitStatus: not_required` and the vendor retains the payment.
6. **On-chain split.** `stellar-pay.ts` provisions a Pollar wallet if needed (`registerPollarUser`) or uses the recorded collaborator address, verifies the deployed PaymentSplitter interface/admin and USDC SAC (`back/api/_lib/splitDeployment.ts`), prepares and signs `create_and_execute_split` with `VENDOR_SECRET`, and submits via Soroban RPC. The contract transfers the USDC from the vendor (admin) into the contract, then transfers 70% to `admin_address` (vendor) and 30% to the collaborator address in the same invocation. The signed envelope is persisted in `invoice_split_jobs` before first submission for safe retries (max 3 attempts, 24-ledger bounds, 120 s timeout, 30 s lease); reconciliation updates `splitStatus: succeeded`, `splitTxHash`, and for Pollar wallets `pollarWalletAddress`, `pollarSplitTxHash`, `pollarSplitExecutedAt`.
7. **Client polling.** The payment page polls `POST /api/stellar-pay` with `{ action: "check" }` (10 s interval, up to 12 checks) while payment is `confirming` or split is `pending`; confirmed views link both the client payment tx and split tx on Stellar Expert.
8. **Escrow alternative / issue #123.** The contract's escrow path (`create_payment` → `execute_split` or `cancel_payment`) is available but not yet used by the web checkout. Fully routing the client payment into contract escrow before release, and exposing an admin cancel/refund UI, is tracked in **#123**. A separate server-side admin action could invoke `cancel_payment` for a pending escrow payment.

### Flow 2 — AI agent payment (XLM) via x402 → vendor wallet

**Current `main` behavior (browser demo and CLI):**

```mermaid
sequenceDiagram
    actor User
    participant UI as Frontend /agent-x402-demo
    participant H as Horizon testnet
    participant FB as Friendbot (testnet)
    participant API as back /api/verify-payment
    participant DB as Firestore

    User->>UI: Pick service (marketing-plan 0.05, sales-script 0.03, contract-draft 0.10 XLM) and Run
    UI->>UI: Generate temporary Keypair in browser
    UI->>FB: GET ?addr=<agent public key>
    FB-->>H: Fund testnet account
    UI->>H: Load account, build XLM payment to VENDOR_PUBLIC + hash memo sha256("AI-BORA:SERVICE")
    UI->>H: submitTransaction(signed by agent key)
    H-->>UI: tx hash + ledger
    UI->>H: GET transaction to confirm memo/ledger
    UI-->>User: Confirmed card, tx hash, Stellar Expert link, recent vendor payments
```

Current CLI (`ai/agent.ts`) requires `CLIENT_SECRET` (funded testnet account), `VENDOR_PUBLIC`, and `API_URL`. For each service it creates a UUID order ID, signs an XLM payment to `VENDOR_PUBLIC` with hash memo `sha256("AI-BORA:<service>:<orderId>")`, submits to Horizon, then calls `POST /api/verify-payment { serviceId, orderId, txHash }`. `verify-payment.ts` fetches the transaction from Horizon, checks it is successful, has exactly one native XLM payment whose destination is `VENDOR_PUBLIC`, amount matches the fixed service price (`0.0500000`, `0.0300000`, `0.1000000`), memo is a hash matching the expected preimage, and atomically creates a `used_memos` document (duplicate returns `409`).

**Target x402 protocol flow (tracked in #139/#143; not yet in current `main`):**

```text
Agent/CLI ── GET /api/x402/:service ──────────────────────────────▶ Provider API
          ◀── 402 Payment Required ────────────────────────────────
              X-Payment-Amount: <price>
              X-Payment-Asset: XLM
              X-Payment-Destination: <vendor public key>
              X-Payment-Memo-Hash: <hash>
Agent     ── Stellar XLM payment + hash memo ─────────────────────▶ Horizon / vendor wallet
Agent     ── GET /api/x402/:service  X-Payment: <txHash> ─────────▶ Provider API
          ◀── 200 OK + service content (marketing brief / sales script / contract draft)
```

Planned implementation points (issues **#139/#143**):
- `back/api/x402-provider.ts` (or equivalent route in the API router) returns real `402 Payment Required` with the payment headers; with a valid `X-Payment` tx hash it verifies the payment (destination, asset/amount, memo, replay) and returns the service output.
- `front/src/lib/agentPayments.ts` `runAgentPayment` performs request → 402 → pay → retry → 200, and `/agent-x402-demo` displays the HTTP exchange log.
- `ai/agent.ts` accepts a service ID CLI argument, runs the x402 flow, prints the delivered output, and avoids hardcoded secrets (ephemeral testnet key funded via Friendbot for testnet, or configured key).
- Until merged, README and demo UI labels should distinguish the current direct-payment demo from the full x402 handshake. The exact route names/headers should be re-verified after #139 merges.

### Flow 3 — Collaborator 30% split → Pollar SEP-24 off-ramp

```mermaid
sequenceDiagram
    actor Collaborator
    participant UI as Frontend /collaborator/:id
    participant API as back /api/pollar-*
    participant P as Pollar Server API
    participant SDK as @pollar/core (browser)
    participant PS as PaymentSplitter
    participant DB as Firestore

    Note over PS,DB: Earlier: 30% USDC of an invoice split is sent to collaborator/Pollar Stellar address
    Collaborator->>UI: Open collaborator page (Firebase session / collaborator record)
    UI->>API: POST /api/pollar-register (Firebase ID token; server derives externalId)
    API->>DB: Read/create collaborators/{uid} with pollarExternalId
    API->>P: POST /users/with-wallet (POLLAR_SECRET_KEY)
    P-->>API: userId + custodial walletAddress
    API-->>UI: pollarWallet
    Collaborator->>UI: Click "Cash out with Pollar"
    UI->>SDK: PollarClient with VITE_POLLAR_PUBLIC_KEY
    SDK->>P: Email login / OTP verification (browser)
    UI->>SDK: refreshBalance / getWallet (USDC balance)
    UI->>SDK: getRampsQuote({ country, amount, currency, direction: "offramp" })
    SDK->>P: Ramp quote
    P-->>UI: quotes (recommended quote)
    UI->>SDK: createOffRamp({ quoteId, amount, currency, country, fields, email })
    SDK->>P: Create SEP-24 off-ramp; may return kycUrl / txId
    UI->>UI: Open KYC URL if required; pollRampTransaction(txId) to completion
    Note over API: /api/pollar-verify verifies SDK access token server-side and requires a registered collaborator
```

Step-by-step:
1. **Collaborator setup.** Collaborator records live in Firestore (`collaborators/{id}`, write admin-only per rules; backend admin SDK writes Pollar IDs). If an invoice carries `collaboratorExternalId` (and `collaboratorEmail`), `settlePayment` / `splitDestination` in `stellar-pay.ts` calls `registerPollarUser` (`/users/with-wallet`) to obtain a custodial Stellar wallet address for receiving the 30% share. Alternatively an explicitly recorded `collaboratorAddress` is used.
2. **Split arrival.** `PaymentSplitter` sends the 30% USDC to that address in the same split transaction as the company 70%. The backend stores `pollarWalletAddress`, `pollarSplitTxHash`, and `pollarSplitExecutedAt` on the invoice when the destination is a Pollar wallet (invoice UI and collaborator page can show the payout).
3. **Collaborator UI.** `/collaborator/:id` (or `/collaborator/demo`) loads collaborator tasks/earnings and displays the **Made money? Turn your 30% USDC into local currency** card with a **Cash out with Pollar** button. Opening it renders `PollarPayoutModal`.
4. **Pollar auth and balance.** The modal uses `VITE_POLLAR_PUBLIC_KEY` and `@pollar/core` (`PollarClient`) in the browser. The collaborator signs in with email + 6-digit code; `refreshBalance` reads the wallet's USDC balance. If `VITE_POLLAR_PUBLIC_KEY` is missing, the modal explains Pollar is not configured on the frontend.
5. **Quote and off-ramp.** The modal supports 12 payout regions/currencies (Kenya/KES, Nigeria/NGN, Ghana/GHS, South Africa/ZAR, Uganda/UGX, Tanzania/TZS, Brazil/BRL, Mexico/MXN, Colombia/COP, Argentina/ARS, Peru/PEN, Chile/CLP). It calls `getRampsQuote` with `direction: 'offramp'`, then `createOffRamp`; if Pollar requires KYC it opens `kycUrl` in a new tab; if a `txId` is returned it polls `pollRampTransaction` (6 attempts, 4 s apart) and displays status (`submitted`, `completed`, `failed`, etc.). Pollar handles the SEP-24 interactive anchor/fiat payout and compliance.
6. **Server-side authorization.** `/api/pollar-register` and `/api/pollar-verify` require a valid Firebase ID token (`verifyFirebaseIdToken`), per-IP rate limiting and shared Firestore rate limiting; `externalId` is derived server-side from the collaborator document rather than trusting a request body; `POLLAR_SECRET_KEY` (`sec_…`) stays server-side only. `pollar-verify` requires the collaborator to already have a `pollarExternalId` and verifies the SDK token via Pollar's `/tokens/verify`.

---

## 4. Why is Stellar the right blockchain for this?

AI BORA is built around payments that must be fast, cheap, transparent, and programmable by software agents. Stellar provides:

- **Sub-second finality (3–5 s).** Stellar ledgers close roughly every 5 seconds and a successful transaction is final at that point rather than probabilistically pending. That makes a quote-to-payment flow and an agent's pay-per-service loop practical without waiting minutes.
- **Near-zero fees.** The base fee is ~0.00001 XLM per operation (with small additional Soroban resource fees for contract calls). Micro-payments such as a 0.05 XLM agent service or a 30% collaborator share remain economically viable.
- **Native USDC via Circle (no wrapped tokens).** Circle's official USDC is issued natively on Stellar, so invoice settlement uses the real asset rather than a bridge/wrapped token. The repo uses the testnet USDC issuer (`GBBD47IF…`) today; the mainnet build must use Circle's official mainnet USDC issuer and SAC (see [MAINNET_CHECKLIST.md](MAINNET_CHECKLIST.md)).
- **SEP-24 fiat off-ramps (Pollar).** Collaborators receive USDC on Stellar and can convert to local currency through Pollar's SEP-24 off-ramp flow (`createOffRamp`, KYC where required, local payout rails such as Mobile Money, PIX, SPEI, PSE, ACH, or bank transfer) without AI BORA operating its own fiat rails.
- **Soroban programmable escrow and atomic splits.** `PaymentSplitter` holds tokens in contract storage between `create_payment` and `execute_split`/`cancel_payment`, can split and route funds atomically with `create_and_execute_split`, and enforces admin authorization and replay-safe payment IDs on-chain. `ProposalRegistry` anchors PDF hashes and `AgentRegistry` records agent prices/earnings.
- **x402 protocol support for agents.** Stellar's low fees, fast finality, and hash-memo / transaction-hash verification fit HTTP 402 "Payment Required" flows where an AI agent requests a resource, receives payment instructions, pays with a Stellar transaction, and retries with proof. The full HTTP 402 provider handshake is being implemented in **#139/#143**; current `main` demonstrates the underlying testnet XLM payment + Horizon verification loop.
- **Why AI agents specifically need this.** Agents can hold Stellar keypairs, sign transactions programmatically, and verify payment without a human opening a bank account or waiting days for a wire. Hash memos bind a payment to a service/order, while the open ledger lets clients, providers, and auditors verify every payment and split.

---

## 5. Security model

The detailed threat matrix, monitoring rules, and incident-response runbook are in **[THREAT_MODEL.md](THREAT_MODEL.md)**. Security-audit tracking issues are **#120–#129**, including **#128** (Bóveda access-code entropy/public hash), **#121** (admin claim via `INTERNAL_API_KEY`), **#123** (single-key vendor / escrow refund path), **#125** (mainnet mode), **#127** (magic-link token in URL), and **#129** (CI Vercel CLI pinning/credentials). Review by Jenny is pending.

### How funds are protected

- **Contract-held escrow, not an admin wallet (at rest).** `PaymentSplitter.create_payment` transfers tokens from the admin into the contract; funds remain in contract storage until `execute_split` pays the two recipients or `cancel_payment` refunds the admin. Amounts, status, token contract, and recipients are stored on-chain per payment ID, and the ID can only be created once. `require_admin` enforces stored-admin equality and `require_auth()` on mutations; state guards reject executing a completed/cancelled payment or cancelling a completed payment.
- **Atomic split path.** The production checkout uses `create_and_execute_split`: the contract pulls USDC from the vendor, splits it, and transfers both shares in one atomic Soroban invocation, so a failed deposit/transfer cannot leave a partial payout (verified by tests).
- **Current limitation (#123).** The client's initial USDC payment goes to the vendor account (`VENDOR_PUBLIC`) before the backend calls `create_and_execute_split`; the vendor secret is still a single key that can authorize the split and hold the received funds. Full client-to-contract escrow, admin refund UI, and removal of single-key custody are tracked in #123 and are a mainnet gate in [MAINNET_CHECKLIST.md](MAINNET_CHECKLIST.md).
- **No global pause function.** The contract exposes no `pause()`. Pending escrow payments can be individually cancelled/refunded by the admin via `cancel_payment`. The contract admin is set only in `__constructor` (no `set_admin`), so admin key compromise requires deploying a new contract with a new admin after containment/rotation.
- **Replay and double-execution protection.** Payment IDs are create-only (duplicate create panics); `execute_split`/`cancel_payment` reject completed/cancelled states; backend invoice flows claim `used_memos` docs and `paymentAttempt` transactionally before Horizon submission. Soroban's atomic execution model prevents the classic EVM-style partial-state reentrancy path, and tests cover duplicate execute/cancel and atomic rollback (see #120–#129 audit context; reentrancy assessed Low/High in the threat model).

### Authentication and authorization

- **Firebase ID tokens with custom claims.** Backend handlers verify `Authorization: Bearer <Firebase ID token>` via Firebase Admin (`verifyFirebaseIdToken`). Roles come from server-assigned custom claims: `admin`, `salesRep`, `client`. Client sessions use `uid = client:<clientId>` and claims `role: client`, `clientId`, `clientEmail`; clients cannot act as staff. Firestore rules default-deny and gate collections with `isAdmin()`, `isStaff()`, `isOwner()`, `isClientOwner()`.
- **Staff passkeys (WebAuthn).** `back/api/staff-passkey.ts` implements passkey registration/authentication using `@simplewebauthn/server` and `@simplewebauthn/browser`. Registration requires an active staff role, a recent sign-in (≤5 minutes), and matching `WEBAUTHN_ORIGIN` (localhost allowed for local dev, HTTPS otherwise); challenges are single-use Firestore docs with 5-minute TTL; credentials live in server-only `staff_passkeys` docs; sign-in verifies assertion, active staff status, atomic counter update, and mints a Firebase custom token.
- **One-time admin bootstrap.** `POST /api/set-admin-claim` is a server-to-server endpoint requiring `x-api-key: $INTERNAL_API_KEY` (disabled with 503 if unset), JSON body, role conflict guard (`force` required to overwrite), and rate limits. It is **not** a browser endpoint. **#121** requires hardening this further: second factor (valid admin Firebase ID token), aggressive rate limit (3 req/hour/IP), Firestore `audit_logs`, and documenting the first-admin bootstrap exception as a one-time CLI/server call. Status: open, verify after merge.
- **Magic-link client login.** `client-magic-link` issues a 48-hex random token (stored hashed at rest) and emails a link; `client-login-validate` validates it transactionally, marks it used, checks the client is active/approved, and mints a Firebase custom token. Current `main` places the token in the path (`/client/login/<token>`) with a 24-hour expiry. **#127** moves the token to the URL fragment (`#...`, never sent to servers/logs) with a ≤5-minute TTL and single-use invalidation; verify after merge. Rate limits: 5/hour/IP and 3/hour/email on requests, 20/min on validation; responses are anti-enumerating.
- **Internal API key and signing endpoints.** `INTERNAL_API_KEY` gates `set-admin-claim`, `sign-and-submit` (fallback proposal anchor; only builds server-side `store_proposal`, never signs arbitrary client XDR), and is accepted as an alternative auth for `anchor-proposal` (which also requires privileged Firebase role and verifies proposal hash/amount against Firestore). Key rotation is documented in the threat model. `SIGN_AND_SUBMIT` / server signing keys (`VENDOR_SECRET`, `STELLAR_ADMIN_SECRET`) live only in Vercel server env.
- **API surface hardening.** Shared CORS allowlist (`ALLOWED_ORIGINS` + known origins), `Content-Type: application/json` enforcement, input validation, per-IP/email rate limits (in-memory best-effort plus Firestore-backed shared rolling windows for serverless), response headers (`Cache-Control: no-store`), and `gitleaks` secret scanning in CI. Frontend `vercel.json` sets CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and referrer policy.
- **Pollar and Bóveda.** `POLLAR_SECRET_KEY` is server-only; Pollar endpoints require Firebase auth and rate limits; `externalId` is derived server-side. Bóveda `init` and `cancel`/`extend_ttl_vault` require admin auth, `claim` requires recipient auth and enforces a 16-byte minimum code, one-time claim, and SHA-256 match. Its on-chain SHA-256 hash still permits offline guessing for weak codes; **#128** tracks stronger KDF/off-chain verification and higher entropy.

### Known limitations / open audit items

| Issue | Limitation | Planned mitigation / current status |
|---|---|---|
| #120 | 70/30 split hardcoded in `PaymentSplitter` | Add `split_bps`, `set_default_split_bps`, per-payment storage, tests, front/back wiring — open |
| #121 | `INTERNAL_API_KEY` alone can assign `admin` claim | Second factor (admin ID token) + rate limit 3/hr/IP + `audit_logs` + bootstrap CLI — open; verify after merge |
| #122 | `salesRep` can read/write all clients and edit other reps' invoices | Firestore rules owner scoping + emulator tests — open; verify after merge |
| #123 | Single vendor key receives client funds; escrow/refund not wired into checkout | Route through PaymentSplitter escrow + admin cancel/refund path — open; contract already has `create_payment`/`cancel_payment` |
| #124 | EUR invoice charged same numeric amount as USDC (no FX conversion) | Fetch live EUR/USD rate, store `amountEUR`, `amountUSDC`, `exchangeRate`, `rateTimestamp`, display conversion, ±2% slippage check — open |
| #125 | Testnet URLs/passphrases/contracts hardcoded across front/back/ai | Single `STELLAR_NETWORK` switch, Friendbot testnet-only guard, mainnet contract IDs required — open; see MAINNET_CHECKLIST |
| #126 | `salesRep` can write own commission record | Commission writes admin-only + approval field + emulator test — open |
| #127 | Magic-link token in URL path may be logged; 24 h TTL in main | Move token to URL fragment + ≤5 min TTL + atomic single-use — open; verify after merge |
| #128 | Bóveda code hash on-chain; SHA-256 + low entropy enables offline brute force | Enforce ≥16-byte CSPRNG code (contract check exists), move to argon2id/bcrypt or off-chain rate-limited API, migration path — open |
| #129 | CI uses unpinned `vercel@latest`; empty Vercel secrets can false-green | Pin CLI version, require secrets, fail non-zero, post-deploy smoke test, dependabot — open; current `ci.yml` still uses `vercel@latest` |
| #139/#143 | Browser demo/CLI do not yet implement full HTTP 402 x402 handshake/service output | Implement `/api/x402/:service`, 402 headers, retry with `X-Payment`, UI exchange log, CLI output — open |

---

## 6. Deployment topology

| Layer | Platform | Configuration / notes |
|---|---|---|
| Frontend | Vercel (Vite static build) | Production app: `https://ai-bora-stellar.vercel.app`. `front/vercel.json` sets SPA rewrite, `/api/:path*` rewrite to `https://aibora-api.vercel.app/api/:path*`, CSP/security headers, `VITE_STELLAR_NETWORK=testnet` placeholder. Env vars (`VITE_*`) are public build-time values. |
| Backend | Vercel Serverless Functions (Node.js 22) | `back/api/stellar-pay.ts` (maxDuration 120 s), `back/api/staff-passkey.ts`, and grouped dispatcher `back/api/[endpoint].ts` (maxDuration 75 s) for other routes. Secrets in Vercel env (`VENDOR_SECRET`, `STELLAR_ADMIN_*`, `INTERNAL_API_KEY`, Firebase Admin, Resend, Pollar). Local dev runs `back/dev-server.mts` on port 3001. |
| Contracts | Stellar testnet → mainnet (planned) | Current testnet IDs in section 2; Soroban RPC `https://soroban-testnet.stellar.org`, Horizon `https://horizon-testnet.stellar.org`. Mainnet deployment is not performed; see [MAINNET_CHECKLIST.md](MAINNET_CHECKLIST.md) and issues #131/#125. |
| Database / Auth | Firebase Firestore + Firebase Auth | Firestore rules in `back/firestore.rules`; `.firebaserc` default project `stellar-7ce04`; collections include `clients`, `invoices`, `payment_links`, `payments`, `used_memos`, `invoice_split_jobs`, `requests`, `proposals`, `collaborators`, `staff_passkeys`, `staff_passkey_challenges`, `audit_logs`, `api_rate_limits`. Firebase Admin SDK used by backend. |
| External | Stellar Horizon/Soroban RPC; Freighter; Pollar; Resend | Friendbot only for testnet demos. Pollar public key in frontend, secret key server-side. |
| CI/CD | GitHub Actions | `.github/workflows/ci.yml`: gitleaks secret scan; front typecheck + production build; back lint + unit tests; Firestore emulator rules tests (Java 21); AI typecheck; contract workspace tests; deploy job on `main` pushes via Vercel CLI (`vercel --prod --yes`) — currently unpinned `vercel@latest` and credential handling tracked in #129. Both `vercel.json` files disable automatic Git deployments (`deploymentEnabled.main = false`) in favor of CI deploy. |

### API routes (current `main`)

| Route | Auth / notes |
|---|---|
| `GET /api/ping` | Public health check (`{ ok: true }`). |
| `POST /api/client-magic-link` | Public, rate-limited; sends single-use client sign-in link if active client matches. |
| `POST /api/client-login-validate` | Public, rate-limited; validates link token atomically and mints Firebase custom token. |
| `POST /api/staff-passkey` | WebAuthn registration/sign-in (`register-options`, `register-verify`, `sign-in-options`, `sign-in-verify`); requires staff ID token for enrollment and origin/rate-limit checks. |
| `GET /api/stellar-pay` | Requires Firebase ID token and invoice ownership; returns checkout details. |
| `POST /api/stellar-pay` | Requires Firebase ID token; actions `check` or submit signed client USDC XDR; performs split via PaymentSplitter when collaborator exists. |
| `POST /api/verify-payment` | Public, rate-limited; verifies an agent XLM payment on Horizon and records `used_memos`. |
| `POST /api/anchor-proposal` | Requires privileged Firebase role or `INTERNAL_API_KEY`; verifies Firestore proposal hash/amount and anchors on ProposalRegistry. |
| `GET`/`POST /api/verify-proposal` | Public, rate-limited; verifies PDF SHA-256 against Firestore + on-chain registry. |
| `POST /api/public-proposal` | Public, rate-limited; token-based proposal retrieval/response. |
| `POST /api/quote-request` | Public, rate-limited per IP and email; creates `requests` + `clients` records atomically. |
| `POST /api/pollar-register`, `POST /api/pollar-verify` | Require Firebase session; Pollar server API integration with secret key. |
| `POST /api/send-email` | Privileged templates require staff session or internal key; recipient rate limits. |
| `POST /api/task-approve` | Requires admin Firebase ID token; task review state machine. |
| `POST /api/sign-and-submit`, `POST /api/set-admin-claim` | Privileged server-to-server (`x-api-key: INTERNAL_API_KEY`); no arbitrary XDR signing; admin claim hardening tracked in #121. |
| `GET/POST /api/x402/:service` | **Planned (#139/#143), not in current main.** |

### Related issues

- Security audit batch: **#120–#129** (including **#128 Bóveda**)
- Testnet hardening / docs: **#132 README**, **#135 architecture**, **#136 threat model**, **#137 E2E tests**, **#139 x402**, **#142 Why Stellar**, **#143 agent CLI**, **#144 milestones**
- Mainnet: **#131** and [MAINNET_CHECKLIST.md](MAINNET_CHECKLIST.md)
- Review status: **Jenny review pending** for this architecture document and the threat model.

# AI BORA — Technical Architecture

> **Status:** Architecture of the merged working tree (issues #120–#129, #139, #142, #143 implemented in source). External/manual work remains pending and is marked as such: redeploying contracts with the new ABI, mainnet deployment (#131), monitoring/alert configuration, manual browser smoke tests, demo video recording/upload (#130), and review by **Jenny**. The deployed testnet IDs listed below predate the current source ABI.
>
> Related documents: [Threat model](THREAT_MODEL.md) · [Mainnet checklist](MAINNET_CHECKLIST.md) · [Network config](NETWORK_CONFIG.md) · [Escrow/refund](ESCROW_REFUND.md) · [Exchange rate](EXCHANGE_RATE.md) · [x402 protocol](X402_PROTOCOL.md) · [Agent accounting](AGENT_ACCOUNTING.md) · [Bóveda deployment](BOVEDA_DEPLOYMENT.md) · [Bóveda migration](BOVEDA_MIGRATION.md) · [Milestones](MILESTONES.md) · [Test checklist](TEST_CHECKLIST.md)

## 1. System overview

AI BORA is a monorepo for autonomous agent payments and client invoice payments on Stellar:

| Component | Location | Responsibility |
|---|---|---|
| Frontend | `front/` | React 19 + Vite 6 + TypeScript SPA. Landing page (incl. “Why Stellar” section), `/services` service simulator and quote request, `/agent-x402-demo` (real HTTP 402 exchange log + delivered content), client invoice checkout (`/payment/:id`) with EUR/USDC display and escrow transfer, admin `EscrowRefunds` card, collaborator portal, proposal verification, Bóveda page. |
| Backend | `back/` | Vercel serverless Node.js API. Firebase Admin auth/Firestore, Stellar Horizon/Soroban transaction construction and verification, x402 provider, EUR/USD exchange-rate proxy, Bóveda scrypt verifier, email (Resend), Pollar server API. |
| Smart contracts | `contracts/` | Rust + Soroban SDK v30 workspace: `payment_splitter`, `proposal_registry`, `agent_registry`, plus auxiliary `boveda`. |
| Agent CLI | `ai/` | Node/TypeScript agent (`ai/agent.ts`) that runs the real x402 exchange (`GET` 402 → pay XLM with hash memo → retry with `X-Payment` proof → print delivered service content). |
| Data/auth | Firebase | Firestore database + Firebase Auth (custom claims, client magic-link fragment tokens, staff WebAuthn passkeys). |
| External services | — | Freighter wallet, Stellar Horizon/Soroban RPC, Friendbot (testnet only, throws on mainnet), Coinbase EUR/USD spot feed (via backend proxy), Pollar (`@pollar/core` + Pollar Server API), Resend, Vercel. |

### Three user flows

1. **Client invoice payment (USDC → PaymentSplitter escrow → split/refund).**
   A signed-in client opens `/payment/:id`. `GET /api/stellar-pay` returns the EUR and converted USDC amount, rate metadata, USDC issuer, and the `PaymentSplitter` contract as `recipient`. Freighter signs a Soroban USDC Stellar Asset Contract (SAC) transfer (`TransactionBuilder.addSacTransferOperation`) from the client wallet to the `PaymentSplitter` contract. `POST /api/stellar-pay` validates the signed `invokeHostFunction` transfer (source/`from` client, token contract = configured USDC SAC, `to` = splitter contract, exact USDC stroops, signed, ≤5 min expiry), claims replay protection in `used_memos` + `used_payment_txs/{txHash}`, submits to Horizon, marks the invoice paid with `paymentEscrow: true`/`payerAddress`, and invokes `PaymentSplitter.record_received_and_split` with vendor admin auth. Funds are held by the contract and distributed **70% company / 30% collaborator** using the contract's configured default split ratio (7000 bps; both recipients set to vendor for invoices without a collaborator). A split failure leaves USDC in escrow with `splitStatus: pending/failed` for retry/reconciliation. Admins can refund an eligible pending/failed/unrecorded escrow deposit via `POST /api/stellar-pay {action:"refund", invoiceId}` / the admin dashboard, which calls `cancel_payment` and returns the full amount to the on-chain stored `payer_address` (client). Completed splits are irreversible.

2. **AI agent pays a provider (testnet XLM, x402 protocol).**
   The browser demo at `/agent-x402-demo` (testnet-only; throws on mainnet) and the CLI `ai/agent.ts` perform the implemented HTTP 402 flow: `GET /api/x402/:service` → `402 Payment Required` with `X-Payment-*` headers → pay the exact native XLM amount to `VENDOR_PUBLIC` with the supplied SHA-256 memo hash (`sha256("AI-BORA:<canonical-service>:<orderId>")`) → retry with `X-Payment: <txHash>` and `X-Payment-Order-Id` → `200 OK` with actual service content. The provider verifies the confirmed Horizon transaction (successful, one native XLM payment, exact fixed price, destination, memo) and atomically claims `used_memos` (replay → `409`). The browser demo uses an ephemeral keypair funded by Friendbot; the CLI uses an ephemeral testnet key or configured `CLIENT_SECRET` (required on mainnet). `POST /api/verify-payment` remains for direct agent XLM verification with the same `used_memos` replay protection.

3. **Collaborator receives 30% split and cashes out via Pollar (SEP-24).**
   When an invoice has a collaborator (address or Pollar external ID), `PaymentSplitter` sends the collaborator's 30% USDC share to the collaborator address or Pollar-provisioned custodial wallet. The collaborator opens `/collaborator/:id` and chooses **Cash out with Pollar**, which opens the `@pollar/core` email-OTP flow, quotes a local-currency off-ramp (`getRampsQuote` with `direction: 'offramp'`), creates the off-ramp (`createOffRamp`), handles KYC when required, and polls the transaction status (`pollRampTransaction`). Server-side, `/api/pollar-register` and `/api/pollar-verify` require a valid Firebase session/rate limits and use `POLLAR_SECRET_KEY`; the secret never reaches the browser.

---

## 2. Smart contract interactions

### Deployed testnet contracts (last deployed IDs; stale vs source ABI)

| Contract | Testnet contract ID | Explorer |
|---|---|---|
| PaymentSplitter | `CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P) |
| ProposalRegistry | `CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5) |
| AgentRegistry | `CCXDYLNIWJJB7VNTUWBWJOH26LUZOXKE24JWOPE7Y2E3MOTX2TC66T7M` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CCXDYLNIWJJB7VNTUWBWJOH26LUZOXKE24JWOPE7Y2E3MOTX2TC66T7M) |
| Bóveda (auxiliary vault) | `CCQPCPWS2QY33QC62XFLIX66ZB24SYG6CQZGDRGDOMNDLRPSBSQOWWKV` | [Stellar Expert](https://stellar.expert/explorer/testnet/contract/CCQPCPWS2QY33QC62XFLIX66ZB24SYG6CQZGDRGDOMNDLRPSBSQOWWKV) |

> **Redeploy warning:** These are the last deployed testnet addresses and predate the current source ABI. `PaymentSplitter` now requires `__constructor(admin, split_bps)` and exposes `record_received_and_split`/`record_received_payment`/`cancel_payment` refunding `payer_address`; `AgentRegistry` has id-based `register_agent`/`verify_agent` (legacy API renamed `register_agent_profile`) and `record_payment` now binds earnings to a unique `reference` + 64-hex `tx_hash` (`AgentPaid` includes both); `Bóveda` enforces a ≥32-byte voucher preimage and expects off-chain scrypt verification via `/api/boveda-claim`; `ProposalRegistry` ABI is unchanged. Rebuild/redeploy and update env IDs before live use. `back/api/_lib/splitDeployment.ts` validates the deployed PaymentSplitter wasm exposes `record_received_and_split` (7 typed inputs, `(i128, i128)` output), its instance `Admin` equals `VENDOR_PUBLIC`, and the token contract is the canonical `USDC` SAC for `USDC_ISSUER`; the old testnet PaymentSplitter fails this check and checkout returns `503 split_unavailable`.

Network selection is centralized: backend `back/api/_lib/stellarNetwork.ts`, frontend `front/src/config/network.ts` (with `front/src/config/contracts.ts` / `boveda.ts`), and CLI `ai/agent.ts` resolve `STELLAR_NETWORK` / `VITE_STELLAR_NETWORK` (`testnet` default, invalid values fail fast). Testnet values: passphrase `Test SDF Network ; September 2015`, Horizon `https://horizon-testnet.stellar.org`, Soroban RPC `https://soroban-testnet.stellar.org`, testnet USDC issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`. Mainnet values and requirements are in [NETWORK_CONFIG.md](NETWORK_CONFIG.md): `VITE_PROPOSAL_REGISTRY_CONTRACT`, `VITE_AGENT_REGISTRY_CONTRACT`, `VITE_PAYMENT_SPLITTER_CONTRACT`, and `VITE_BOVEDA_CONTRACT` are required/validated on mainnet; backend requires explicit deployed contract IDs/keys; Friendbot helpers throw before any call on mainnet.

Contract source: `contracts/*/src/lib.rs`. `contracts/check-deployment.mjs` honors `STELLAR_NETWORK`, validates configured IDs (`^C[A-Z2-7]{55}$`), and compares the local WASM interface (`contracts/target/deploy/*.wasm`) against the deployed interface for the three core contracts plus optional Bóveda when `BOVEDA_CONTRACT_ID` (alias `BOVEDA_CONTRACT`) is set; if Bóveda env vars are unset it prints an explicit skip message without failing, and it exits non-zero on invalid ID, missing WASM, interface mismatch, or network error. See [BOVEDA_DEPLOYMENT.md](BOVEDA_DEPLOYMENT.md).

### 2.1 PaymentSplitter (`contracts/payment_splitter/src/lib.rs`)

**Purpose.** Escrows a payment token (testnet USDC SAC in production flows) and distributes it using a configurable company/collaborator split in basis points (default 7000 = 70/30). The admin is an `Address` set once in the constructor (deployed with the vendor account as admin); all state-changing admin functions require `require_auth()` on that admin. There is **no** `set_admin` and **no** global pause. The default split is configurable for future payments via `set_default_split_bps` / `update_split_ratio`; each payment captures its `split_bps` at creation so later ratio changes do not affect it. Production checkout currently relies on the deployed default (7000) and does not expose a frontend/backend ratio-setting control; the backend split reconciliation response also reports 70/30 amounts.

**Storage schema**

| Storage | Key | Value type | Notes |
|---|---|---|---|
| Instance | `DataKey::Admin` | `Address` | Splitter admin; set by `__constructor`, required for every admin mutation. |
| Instance | `DataKey::DefaultSplitBps` | `u32` | Default company share basis points (1..9999; default 7000 if unset). |
| Instance | `DataKey::PendingTotal` | `i128` | Sum of `total_amount` for all recorded `pending` payments; used for escrow solvency accounting. |
| Persistent | `DataKey::Payment(String)` | `Payment` | One record per payment ID; TTL extended on create/mutate (`TTL_THRESHOLD = 50_000`, `TTL_EXTEND = 100_000`, completed/cancelled TTL `200_000`). |
| Persistent | `DataKey::PaymentHistory(Address)` | `Vec<String>` | Creation-order payment IDs per admin address; used by `get_payment_history` (newest first). |

`Payment` (`#[contracttype]`):
```text
total_amount: i128
admin_amount: i128          # company share = calculate_split(total_amount, split_bps).0
collaborator_amount: i128   # remainder
split_bps: u32              # company share in basis points captured at creation
status: String              # "pending" | "completed" | "cancelled"
token_contract: Address     # token SAC contract address
admin_address: Address      # recipient of admin_amount
collaborator_address: Address
payer_address: Address      # refund destination on cancel (client for received escrow; admin for legacy admin-funded)
created_at: u64             # ledger timestamp
```

`PaymentRecord` (`#[contracttype]`):
```text
id: String
total_amount: i128
admin_amount: i128
collaborator_amount: i128
split_bps: u32
status: String
token_contract: Address
admin_address: Address
collaborator_address: Address
payer_address: Address
created_at: u64
```

`PaymentRecord` is returned by `get_payment_history`.

Split calculation: `admin_amount = total / 10000 * split_bps + total % 10000 * split_bps / 10000`, `collaborator_amount = total - admin_amount` (dividing before multiplying avoids overflow). `split_bps` must be 1..9999 (`"Split bps must be between 1 and 9999"`). The contract rejects amounts that produce zero for either side (`"Payment amount too small for split"`).

**Public functions**

| Function | Arguments | Returns | Auth / behavior |
|---|---|---|---|
| `__constructor` | `env`, `admin: Address`, `split_bps: u32` | — | Validates `split_bps`; stores `DataKey::Admin` and `DataKey::DefaultSplitBps` in instance storage. |
| `create_payment` | `env`, `admin: Address`, `id: String`, `total_amount: i128`, `token_contract: Address`, `admin_address: Address`, `collaborator_address: Address` | `String` (`id`) | Admin auth; uses current default bps; rejects duplicate `id` (`"Payment id already exists"`); transfers `total_amount` from `admin` into the contract (escrow); stores `pending` with `payer_address = admin` (legacy admin-funded); adds to `PendingTotal` and payment history; emits `PaymentCreated`. |
| `create_payment_with_bps` | same + `split_bps: u32` | `String` (`id`) | Like `create_payment` using explicit per-payment `split_bps`. |
| `execute_split` | `env`, `admin: Address`, `id: String` | `(i128, i128)` | Admin auth; rejects missing, already `completed` (`"Payment already executed"`), or `cancelled` (`"Payment was cancelled"`); sets `completed`; subtracts `PendingTotal`; transfers `admin_amount` to `admin_address` and `collaborator_amount` to `collaborator_address`; emits `PaymentSplit`. |
| `cancel_payment` | `env`, `admin: Address`, `id: String` | — | Admin auth; rejects missing/completed/already-cancelled; sets `cancelled`; subtracts `PendingTotal`; refunds full `total_amount` from contract to `payment.payer_address` (client for received escrow payments; admin for legacy admin-funded payments); emits `PaymentCancelled`. |
| `create_and_execute_split` | `env`, `admin: Address`, `id: String`, `total_amount: i128`, `token_contract: Address`, `admin_address: Address`, `collaborator_address: Address` | `(i128, i128)` | Admin auth; atomic create+escrow+split using default bps; legacy admin-funded flow and used by legacy split jobs without `payerAddress`; emits `PaymentCreated` then `PaymentSplit`. |
| `create_and_execute_with_bps` | same + `split_bps: u32` | `(i128, i128)` | Same atomic path with explicit bps. |
| `record_received_payment` | `env`, `admin: Address`, `id: String`, `total_amount: i128`, `token_contract: Address`, `admin_address: Address`, `collaborator_address: Address`, `payer_address: Address` | `String` (`id`) | Admin auth; uses default bps; does **not** transfer tokens from admin. Validates new id/amounts, computes `unencumbered = token.balance(contract) - PendingTotal` (panics `"Contract balance below recorded pending total"`) and requires `unencumbered >= total_amount` (`"Contract balance does not cover the received payment"`); stores `pending` record with supplied `payer_address` for refunds; adds `PendingTotal` and history; emits `PaymentCreated`. Used to record a Horizon-verified client deposit or recover an unrecorded escrow deposit. |
| `record_received_and_split` | same as `record_received_payment` | `(i128, i128)` | Admin auth; same received-deposit validation with default bps, then `split_record` distributes escrow, sets `completed`/subtracts `PendingTotal`, emits `PaymentCreated` then `PaymentSplit`. Used by `/api/stellar-pay` after the client's USDC SAC transfer to the contract. |
| `get_payment` | `env`, `id: String` | `Option<Payment>` | Read-only persistent lookup. |
| `get_status` | `env`, `id: String` | `Option<String>` | Returns stored status or `None`. |
| `extend_payment_ttl` | `env`, `admin: Address`, `id: String` | — | Admin auth; extends one payment's persistent TTL and the instance TTL. |
| `payment_exists` | `env`, `id: String` | `bool` | Persistent key existence check. |
| `get_payment_history` | `env`, `admin: Address` | `Vec<PaymentRecord>` | Read-only; returns IDs recorded under `PaymentHistory(admin)` newest first (includes `id`, amounts, `split_bps`, status, addresses, `payer_address`, `created_at`). |
| `update_split_ratio` | `env`, `admin: Address`, `company_bps: u32`, `collaborator_bps: u32` | — | Admin auth; validates both in 1..9999 and sum == 10000; sets `DefaultSplitBps = company_bps`; emits `SplitRatioUpdated`. |
| `set_default_split_bps` | `env`, `admin: Address`, `bps: u32` | — | Admin auth; validates 1..9999; sets `DefaultSplitBps`; emits `DefaultSplitUpdated`. |
| `get_default_split_bps` | `env` | `u32` | Returns stored default (or 7000). |
| `get_split_ratio` | `env` | `(u32, u32)` | Returns `(company_bps, 10000 - company_bps)`. |
| `calculate_split` | `total_amount: i128`, `split_bps: u32` | `(i128, i128)` | Pure helper; validates bps; returns `(admin_amount, collaborator_amount)`. |

**Events emitted** (`#[contractevent]`)

| Topics | Data format | Struct fields |
|---|---|---|
| `["payment", "created"]` | `vec` | `PaymentCreated { id: String, total_amount: i128 }` |
| `["payment", "split"]` | `vec` | `PaymentSplit { id: String, admin_amount: i128, collaborator_amount: i128 }` |
| `["payment", "cancelled"]` | `vec` | `PaymentCancelled { id: String, refund_amount: i128 }` |
| `["split", "default"]` | `vec` | `DefaultSplitUpdated { split_bps: u32 }` |
| `["split", "ratio"]` | `vec` | `SplitRatioUpdated { company_bps: u32, collaborator_bps: u32 }` |

**Escrow solvency / accounting.** `record_received_*` does not require the contract balance to equal a single payment amount because multiple invoices can be escrowed concurrently. Instead `PendingTotal` tracks recorded pending liabilities; new received deposits must be covered by `balance - PendingTotal`, so already-recorded escrow cannot be consumed by another record/cancel cycle. Duplicate IDs, zero/too-small amounts (zero split share), non-admin callers, and unfunded received records are rejected. The contract admin is still trusted to attest the invoice/payer mapping of newly arrived deposits (the backend verifies the Horizon transaction before calling); once recorded, the split recipients and `payer_address` are fixed on-chain. Key assertion errors include `"Admin not set"`, `"Only the splitter admin can modify payments"`, `"Payment id already exists"`, `"Payment not found"`, `"Payment already executed"`, `"Payment was cancelled"`, `"Payment amount too small for split"`, `"Split bps must be between 1 and 9999"`, `"Split ratios must sum to 10000 bps"`, and the solvency errors above.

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
| `update_status` | `env`, `admin: Address`, `id: String`, `new_status: String` | — | Admin auth; missing ID returns without error; allows only `pending → accepted/rejected`, `accepted → paid/rejected`, `paid → completed` (`"Invalid status transition"`); stores and extends TTL (longer for paid/completed); emits `ProposalStatus`. |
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

Backend usage: `back/handlers/anchor-proposal.ts` verifies `proposalId`/`pdfHash` against Firestore, requires an admin/salesRep ID token or `INTERNAL_API_KEY`, signs `store_proposal` with `VENDOR_SECRET || STELLAR_ADMIN_SECRET`, and returns the tx hash. `back/handlers/verify-proposal.ts` reads Firestore by `pdfHash`, simulates `get_proposal` on the configured registry (and legacy registry on testnet) to confirm the on-chain hash. `back/api/_lib/proposalContract.ts` refuses the legacy testnet registry fallback on mainnet and requires `PROPOSAL_REGISTRY_CONTRACT`.

### 2.3 AgentRegistry (`contracts/agent_registry/src/lib.rs`)

**Purpose.** On-chain registry with two APIs: (1) an id-keyed agent registry (`AgentRecord` with owner, metadata hash, timestamp, active flag; `register_agent`, `verify_agent`, `get_agent_by_id`, `deactivate_agent_by_id`) and (2) a legacy address-keyed agent profile/price/earnings API (`Agent` with name, service price map, total earned; legacy functions retained, registration renamed `register_agent_profile`).

**Storage schema**

| Storage | Key | Value type | Notes |
|---|---|---|---|
| Instance | `DataKey::Admin` | `Address` | Registry admin (can record payments on legacy profiles); set in constructor; no `set_admin`. |
| Persistent | `DataKey::RegisteredAgent(String)` | `AgentRecord` | One record per agent ID; TTL thresholds 50 000 / 100 000. |
| Persistent | `DataKey::Agent(Address)` | `Agent` | Legacy one record per agent address; TTL thresholds 50 000 / 100 000. |
| Persistent | `DataKey::PaymentReference(String)` | `PaymentRecord` | Unique payment reference accounting record; TTL thresholds 50 000 / 100 000. |

`PaymentRecord` (`#[contracttype]`):
```text
agent: Address
amount: i128
tx_hash: String   # 64 lowercase hex characters
```

`AgentRecord` (`#[contracttype]`):
```text
owner: Address
metadata_hash: BytesN<32>
registered_at: u64
active: bool
```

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
| `register_agent` | `env`, `owner: Address`, `agent_id: String`, `metadata_hash: BytesN<32>` | `String` (`agent_id`) | `owner.require_auth()`; rejects duplicate `agent_id` (`"Agent already registered"`); stores `AgentRecord` with `registered_at = ledger.timestamp()`, `active = true`; emits `AgentRegistered`. |
| `verify_agent` | `env`, `agent_id: String` | `bool` | Read-only; true iff `RegisteredAgent(agent_id)` exists and is active. |
| `get_agent_by_id` | `env`, `agent_id: String` | `Option<AgentRecord>` | Read-only lookup. |
| `deactivate_agent_by_id` | `env`, `owner: Address`, `agent_id: String` | — | `owner.require_auth()`; requires existing record (`"Agent not found"`), checks `record.owner == owner` (`"Only the agent owner can deactivate this agent"`); sets `active = false`; emits `RegisteredAgentDeactivated`. |
| `register_agent_profile` | `env`, `agent: Address`, `name: String`, `services: Map<AgentService, i128>` | — | Legacy address-keyed API (renamed from old `register_agent`); `agent.require_auth()`; duplicate address panics `"Agent already registered"`; sets `total_earned = 0`, `active = true`; emits `AgentProfileRegistered`. |
| `get_agent` | `env`, `agent: Address` | `Option<Agent>` | Read-only legacy lookup. |
| `update_rates` | `env`, `agent: Address`, `services: Map<AgentService, i128>` | — | `agent.require_auth()`; updates if legacy record exists; emits `AgentRatesUpdated`. |
| `record_payment` | `env`, `admin: Address`, `agent: Address`, `amount: i128`, `reference: String`, `tx_hash: String` | — | Stored admin check + `require_auth`; requires `amount > 0` (`"Amount must be positive"`), `reference` 1–128 bytes (`"Payment reference must not be empty"` / `"Payment reference too long (max 128 bytes)"`), `tx_hash` exactly 64 lowercase hex chars (`"Transaction hash must be 64 lowercase hex characters"`), unique `reference` (`"Payment reference already recorded"` via `DataKey::PaymentReference`) and an existing legacy `Agent` profile (`"Agent not found"`); checked-add into `total_earned` (overflow panics); stores `PaymentRecord { agent, amount, tx_hash }` keyed by reference and emits `AgentPaid { agent, amount, reference, tx_hash }`. Does not operate on id-keyed `AgentRecord`s. See [AGENT_ACCOUNTING.md](AGENT_ACCOUNTING.md). |
| `payment_exists` | `env`, `reference: String` | `bool` | Read-only; true if a payment reference is recorded. |
| `get_payment_by_reference` | `env`, `reference: String` | `Option<PaymentRecord>` | Read-only; returns `{ agent, amount, tx_hash }` for a recorded reference. |
| `deactivate_agent` | `env`, `agent: Address` | — | `agent.require_auth()`; sets legacy `active = false` if exists; emits `AgentDeactivated`. |
| `get_service_price` | `env`, `agent: Address`, `service: AgentService` | `i128` | Returns legacy service price or `0` when profile/service missing. |
| `get_total_earned` | `env`, `agent: Address` | `i128` | Returns legacy cumulative earnings or `0` if missing. |

**Events emitted**

| Topics | Data format | Struct fields |
|---|---|---|
| `["agent", "registered"]` | `vec` | `AgentRegistered { agent_id: String, owner: Address }` |
| `["agent", "profile"]` | `single-value` | `AgentProfileRegistered { agent: Address }` |
| `["agent", "rates"]` | `single-value` | `AgentRatesUpdated { agent: Address }` |
| `["agent", "paid"]` | `vec` | `AgentPaid { agent: Address, amount: i128, reference: String, tx_hash: String }` |
| `["agent", "disabled"]` | `single-value` | `AgentDeactivated { agent: Address }` |
| `["agent", "deactivated"]` | `vec` | `RegisteredAgentDeactivated { agent_id: String, owner: Address }` |

### 2.4 Bóveda (`contracts/boveda/src/lib.rs`) — auxiliary vault

**Purpose.** Locks a token amount (the legacy testnet deployment holds 5,555 XLM) and releases the full amount once to the recipient who presents a **high-entropy ≥32-byte voucher preimage** whose SHA-256 matches the stored `CodeHash`. Human access codes are verified off-chain by `POST /api/boveda-claim` with scrypt; the human code is never sent on-chain. Admin can cancel an unclaimed vault.

**Storage schema** (all instance storage)

| Key | Value type |
|---|---|
| `DataKey::Admin` | `Address` |
| `DataKey::Token` | `Address` |
| `DataKey::CodeHash` | `BytesN<32>` |
| `DataKey::Amount` | `i128` |
| `DataKey::Claimed` | `bool` |

TTL: `TTL_THRESHOLD = 100_000`, `TTL_EXTEND = 500_000`; `MIN_CODE_LEN = 32` bytes. No events are emitted.

**Public functions**

| Function | Arguments | Returns | Auth / behavior |
|---|---|---|---|
| `init` | `env`, `admin: Address`, `token: Address`, `code_hash: BytesN<32>`, `amount: i128` | — | `admin.require_auth()`; one-time (`AlreadyInitialized` if `Token` key already set); `amount > 0` (`InvalidAmount`); transfers `amount` from admin into vault; stores all keys; `Claimed = false`; extends TTL. |
| `claim` | `env`, `recipient: Address`, `code: Bytes` | `i128` | `recipient.require_auth()`; rejects preimage shorter than 32 bytes (`CodeTooShort`, #6), already claimed (`AlreadyClaimed`, #4), or SHA-256 mismatch (`WrongCode`, #5); marks `Claimed = true` before transfer; sends entire stored `Amount` to `recipient`; returns amount. |
| `cancel` | `env`, `admin: Address` | `i128` | Admin auth (stored admin equality; missing/mismatch raises `NotInitialized`); rejects if claimed (`AlreadyClaimed`); marks claimed; refunds full stored amount to admin; returns amount. |
| `extend_ttl_vault` | `env`, `admin: Address` | — | Admin auth; extends instance TTL. |
| `balance` | `env` | `i128` | Token balance of the contract. |
| `is_claimed` | `env` | `bool` | Whether the vault is claimed/cancelled (default false). |
| `vault_amount` | `env` | `i128` | Stored locked amount (or `0`). |

**Errors:** `VaultError` = `AlreadyInitialized(1)`, `NotInitialized(2)`, `InvalidAmount(3)`, `AlreadyClaimed(4)`, `WrongCode(5)`, `CodeTooShort(6)`.

**Off-chain code verification / claim flow (issue #128):**
1. `node scripts/boveda-setup.mjs` generates a 256-bit base64url human access code (43 chars), a 16-byte salt, a scrypt hash (`N=16384, r=8, p=1, maxmem=64MB`, 64-byte key) and a 256-bit base64url voucher secret whose `sha256(UTF-8 voucher)` is the contract `CODE_HASH`. Keep the human code for out-of-band delivery, put the `BOVEDA_*` values only in backend server env, and initialize a fresh contract with `CODE_HASH`.
2. `/boveda` sends `{ code, recipient? }` to `POST /api/boveda-claim` (`back/handlers/boveda-claim.ts`). It validates JSON/body/recipient, applies in-memory per-IP rate limiting (10 requests / 15 minutes) plus shared Firestore-backed limiting, checks `BOVEDA_CODE_SALT` (hex ≥16 bytes), `BOVEDA_CODE_SCRYPT_HASH` (hex 32–64 bytes), and `BOVEDA_VOUCHER_SECRET` (base64url ≥32 bytes or hex ≥64 chars). Missing/invalid config returns `503` safe-by-default.
3. It derives `scrypt(code, salt)` with the same parameters and compares with `timingSafeEqual`; mismatch returns `401`; every attempt writes a best-effort `boveda_claim_audit` entry (`ipHash`, `outcome: claimed|invalid_code`, optional `recipient`, `createdAt`; never the code or voucher). Success returns `{ voucher }`.
4. The browser submits `claim(recipient, voucher_bytes)` (UTF-8 bytes of the voucher via `TextEncoder`); since the voucher is ≥32 bytes, the contract's `MIN_CODE_LEN = 32` check passes and the stored SHA-256 of the preimage matches `CodeHash`. Offline brute-force of a 256-bit random voucher from its public hash is infeasible.
5. Legacy vaults initialized with a low-entropy code hash remain at risk until the admin calls `cancel(admin)` and a fresh hardened vault is deployed/initialized. The testnet Bóveda ID in README (`CCQPCPWS2QY33QC62XFLIX66ZB24SYG6CQZGDRGDOMNDLRPSBSQOWWKV`) predates the current source ABI and must be treated as legacy. See [BOVEDA_MIGRATION.md](BOVEDA_MIGRATION.md) and [BOVEDA_DEPLOYMENT.md](BOVEDA_DEPLOYMENT.md) (ID locations and `check-deployment.mjs` behavior for optional Bóveda).

---

## 3. Data flow diagrams

### Flow 1 — Client invoice payment (EUR→USDC, contract escrow/split) + refund

```mermaid
sequenceDiagram
    actor Client
    participant UI as Frontend /payment/:id
    participant FW as Freighter wallet
    participant API as back /api/stellar-pay
    participant RATE as Exchange-rate proxy / Coinbase
    participant DB as Firestore
    participant H as Horizon testnet
    participant RPC as Soroban RPC
    participant PS as PaymentSplitter contract
    actor Admin

    Client->>UI: Open invoice payment link (signed in via magic-link session)
    UI->>API: GET /api/stellar-pay?paymentLinkId=... (Bearer Firebase ID token)
    API->>DB: Load payment_links, invoice, verify ownership
    API->>RATE: Fetch fresh EUR/USD quote (EUR invoices only)
    RATE-->>API: live rate (reject 409 if drift >2% from stored rate)
    API->>RPC: verifySplitDeployment (wasm record_received_and_split ABI, admin==VENDOR_PUBLIC, USDC SAC)
    API-->>UI: amount/amountUSDC, amountEUR, exchangeRate, rateSource/timestamp, recipient=splitter contract, usdcIssuer
    UI->>FW: Build USDC SAC transfer invokeHostFunction(transfer, from=client, to=splitter, amountStroops)
    FW-->>UI: signed XDR
    UI->>API: POST /api/stellar-pay { paymentLinkId, txSignedXdr, clientAddress }
    API->>RATE: Re-check fresh rate (EUR only)
    API->>API: Validate 1 invokeHostFunction transfer on USDC SAC: from=client, to=splitter, exact stroops; signed; <=5 min expiry
    API->>DB: Transaction: create used_memos[invoice claim] + used_payment_txs[txHash] + invoice.paymentAttempt
    API->>H: submitTransaction(signed XDR)
    H-->>API: confirmed tx
    API->>DB: settlePayment: status=paid, paymentEscrow=true, payerAddress, split job with payerAddress
    API->>RPC: prepare/sign record_received_and_split(VENDOR_PUBLIC, invoiceId, stroops, USDC SAC, vendor, collaborator/vendor, clientAddress)
    RPC-->>PS: execute; checks unencumbered balance vs PendingTotal, stores pending with payer_address, splits default bps
    PS-->>RPC: PaymentCreated + PaymentSplit (70% vendor, 30% collaborator; or 100% vendor if same recipient)
    API->>DB: splitStatus=succeeded + splitTxHash (+ Pollar fields); retries via leased split job on uncertainty
    API-->>UI: status paid + txHash + splitTxHash/splitStatus
    UI->>UI: Poll action:"check" while confirming/pending; link both txs on Stellar Expert
    Admin->>API: POST /api/stellar-pay { action:"refund", invoiceId } (admin ID token)
    API->>RPC: get_status → cancel_payment(vendor, invoiceId) (or record_received_payment first if unrecorded)
    RPC-->>PS: cancel_payment refunds full total_amount to stored payer_address (client)
    API->>DB: status=cancelled, splitStatus=refunded, refundTxHash, audit_logs/refund-{invoiceId}, cancel link/job
```

Step-by-step:

1. **Authentication.** Client signs in via magic link (`POST /api/client-magic-link` → email link with token in URL fragment `/client/login?returnTo=...#<token>` → `POST /api/client-login-validate` validates single-use token within 5 minutes and mints a Firebase custom token with `uid = client:<clientId>`, `role: client`, `clientId`). The frontend exchanges it with `signInWithCustomToken`.
2. **Checkout read + FX resolution.** `GET /api/stellar-pay?paymentLinkId=...` requires a valid Firebase ID token (`Authorization: Bearer …`), checks ownership/admin, validates services/amount, resolves currency/payment amount, and verifies split configuration. `invoiceCurrency` treats missing currency as legacy `USD`; EUR invoices require `amountEUR`/`totalAmount` consistency, stored `exchangeRate`, `rateTimestamp`, `amountUSDC` matching `convertEurToUsdcStroops(amountEUR, rate)` within 1 stroop; a fresh live Coinbase quote is fetched and `409 exchange_rate_changed` if drift > 2% (`EXCHANGE_RATE_MAX_DRIFT = 0.02`), `503 exchange_rate_unavailable` if feed fails. USD/legacy invoices skip the feed and charge `totalAmount` 1:1. The response includes `amount` (USDC 7-decimal string), `amountUSDC`, `totalAmount` (USDC), `amountEUR` (EUR invoices or null), `currency`, `exchangeRate`, `rateTimestamp`, `rateSource`, `recipient` (PaymentSplitter contract), `usdcIssuer`, plus status/split fields. If `PAYMENT_SPLITTER_CONTRACT`/`USDC_CONTRACT_ID`/`VENDOR_SECRET`/`VENDOR_PUBLIC` are missing/invalid/signature-mismatched or `verifySplitDeployment` fails (including the old testnet ABI or admin/USDC SAC mismatch), checkout returns `503 { code: "split_unavailable" }` for every invoice; there is no direct-to-vendor bypass for new payments.
3. **Client signs.** `/payment/:id` loads the client's account via Horizon, checks the USDC trustline, and builds a transaction with `TransactionBuilder.addSacTransferOperation(recipient, USDC asset, amountStroops)` (Soroban `invokeHostFunction` calling `transfer` on the USDC SAC contract; classic payments cannot target contract addresses and Soroban transactions have no memo). Freighter signs with `NETWORK_PASSPHRASE`; the browser never sees server secrets.
4. **Backend validation.** `POST /api/stellar-pay` requires the session/invoice ownership, re-checks live EUR rate (if EUR), verifies the transaction has one operation, no operation-level source override, source/`from` equals `clientAddress`, token contract equals `USDC_CONTRACT_ID`, target contract equals the configured splitter, `transfer` has exactly 3 args (`from`, `to`, `amount` bigint == invoice stroops), non-empty signature, and expiry within 5 minutes. It transactionally creates `used_memos/{sha256("AI-BORA:invoice:<invoiceId>")}` and `used_payment_txs/{txHash}` and writes `invoice.paymentAttempt` before Horizon submission; concurrent/duplicate attempts get `409`/existing-attempt handling. Failed/uncertain submissions can be released via `releaseFailedAttempt` or confirmed via `action:"check"`.
5. **Settlement.** On Horizon confirmation, `settlePayment` marks invoice `status: paid`, `paymentDate`, `paymentMethod: stellar`, `paymentTxHash`, `splitStatus: pending` (if escrow config valid), creates `invoice_split_jobs/{invoiceId}` containing `depositHash`, amounts, token/contract, collaborator info and `payerAddress`, sets `paymentEscrow: true`, `payerAddress`, `paymentLinkId`, updates the payment link to paid and linked task to paid. For invoices without collaborator, the split destination is the vendor and both contract recipients are the vendor, so the contract transfers 100% to the vendor across the two split legs.
6. **On-chain split.** `finishPayment` immediately calls `reconcileSplit` for pending jobs. `prepareSplit` builds `PaymentSplitter.record_received_and_split(admin=VENDOR_PUBLIC, id=invoiceId, total_amount=stroops, token_contract=USDC_CONTRACT_ID, admin_address=VENDOR_PUBLIC, collaborator_address=destination, payer_address=job.payerAddress)` using `VENDOR_SECRET`; `prepareSignedContractCall` sets fee `1000000`, 120 s timeout, ledger bounds `[latest, latest+24]`, prepares via RPC, preserves expiry/min/max ledger bounds, and signs. The signed envelope and tx hash are persisted in `invoice_split_jobs` under a 30 s lease before first submission (max 3 attempts, resubmit interval 10 s); reconciliation polls `getTransaction`, only replaces an expired missing attempt when RPC history covers its valid ledger range, and updates `splitStatus: succeeded`, `splitTxHash`, and Pollar fields when the destination came from Pollar. `reconcileSplit` response currently computes informational admin/collaborator amounts assuming 70/30; the contract itself uses its stored default split bps. Legacy jobs without `payerAddress` use `create_and_execute_split`; legacy `splitAttemptTxHash` records use `reconcileLegacySplit`.
7. **Client polling.** The payment page polls `POST /api/stellar-pay { action: "check" }` (10 s interval, up to 12 checks) while payment is `confirming` or split is `pending`; confirmed views link both payment and split transactions on Stellar Expert. EUR invoices also display `€amount (≈ X USDC)`, `1 EUR = rate USD`, source, and UTC timestamp.
8. **Admin refund.** `POST /api/stellar-pay { action: "refund", invoiceId }` requires `session.role === "admin"` (`403` otherwise), shares the `stellar-pay` rate limiter, and behaves idempotently if invoice is already `cancelled`+`splitStatus: refunded` (`alreadyRefunded: true`). It rejects non-paid invoices, succeeded splits, non-escrow/legacy payments without `paymentEscrow`+valid `payerAddress`, and completed on-chain status (`409`). It verifies the deployment and reads simulated `get_status(invoiceId)`: `pending` → `cancel_payment(vendor, invoiceId)`; `cancelled` → treat as already refunded; missing record → call `record_received_payment(... payer_address=invoice.payerAddress)` then cancel (if status becomes completed → `409`). On success it transactionally updates invoice (`status: cancelled`, `splitStatus: refunded`, `refundTxHash`, `refundedAt`), deletes the split job, cancels the payment link, moves a paid task to `approved`, and writes `audit_logs/refund-{invoiceId}` (`action: invoice_refund`, `invoiceId`, `adminUid`, `refundTxHash`, `amountStroops`, `createdAt`). The admin dashboard `EscrowRefunds` card lists escrow/split/refund invoices and exposes **Refund / Cancel** for `paid && paymentEscrow && (pending || failed) && !refundTxHash`; completed splits are irreversible and legacy admin-funded payments are not client-refundable via this action.

### Flow 2 — AI agent payment (testnet XLM) over implemented x402 protocol

```mermaid
sequenceDiagram
    actor User
    participant UI as /agent-x402-demo or ai/agent.ts
    participant API as back /api/x402/:service
    participant H as Horizon testnet
    participant FB as Friendbot (testnet)
    participant DB as Firestore

    User->>UI: Choose service (marketing-plan 0.05, sales-script 0.03, contract-draft 0.10 XLM)
    UI->>API: GET /api/x402/<service>
    API-->>UI: 402 Payment Required + X-Payment-Amount/Asset/Destination/Memo-Hash/Order-Id/Network
    UI->>UI: Verify headers (XLM, destination key, UUID order, 64-hex memo hash; CLI checks memo preimage)
    UI->>UI: Create temporary keypair (or use CLIENT_SECRET on CLI)
    UI->>FB: Fund ephemeral testnet wallet (throws on mainnet)
    FB-->>H: Fund account
    UI->>H: Submit native XLM payment (exact amount, destination, hash memo AI-BORA:<service>:<orderId>)
    H-->>UI: Tx hash + ledger
    UI->>UI: Confirm tx + memo match via Horizon
    UI->>API: GET /api/x402/<service>  X-Payment: <txHash>  X-Payment-Order-Id: <orderId>
    API->>H: Fetch transaction; validate success, 1 native XLM payment, destination, exact stroops, hash memo
    API->>DB: Create used_memos/<sha256(memo)> (duplicate/replay → 409)
    API-->>UI: 200 OK { output, brief/script/agreement, content }
    UI->>User: Show HTTP exchange log + delivered service content / print CLI output
```

Implemented behavior:

- The provider (`back/handlers/x402-provider.ts`, also routed via `/api/x402-provider?service=...`, Vercel rewrite `/api/x402/:service`, and local dev server) exposes `marketing-plan` (alias `marketing-brief`), `sales-script`, and `contract-draft`, with prices **fixed in source** at `0.05` / `0.03` / `0.10` XLM respectively (`SERVICES` map; there is no x402 price env override). Unsupported methods return `405`, unknown services `404`, missing/invalid `VENDOR_PUBLIC` `503`.
- 402 response headers: `X-Payment-Amount`, `X-Payment-Asset: XLM`, `X-Payment-Destination` (`VENDOR_PUBLIC`), `X-Payment-Memo-Hash` (lowercase hex SHA-256 of `AI-BORA:<canonical-service>:<orderId>`), `X-Payment-Order-Id` (fresh UUIDv4), `X-Payment-Network` (`testnet`/`mainnet`). CORS exposes these headers and allows `X-Payment` + `X-Payment-Order-Id`. Rate limits: 60/min in-memory per IP for requests, 30/min shared Firestore limiter for proof verification.
- Retry proof: `X-Payment: <64-hex txHash>`, order ID in `X-Payment-Order-Id` header or `?orderId=` / `?order_id=` query. Validation: Horizon tx exists and `successful === true`, one operation, type `payment`, native XLM, destination equals `VENDOR_PUBLIC`, amount equals exact service price in stroops, memo type `hash` equals expected 32-byte hash. Successful verification creates `used_memos/<sha256(memo)>`; duplicate claim → `409 { success:false, error:"Payment already verified" }`. Transaction not found `404`; mismatch/failed tx `422`; malformed input `400`; Firestore/Horizon failure `503`.
- 200 response includes `success`, `protocol: "x402"`, `service`/`serviceId`, `orderId`, `txHash`, `network`, `output`, service-specific field (`brief` / `script` / `agreement`), and structured `content` (`bullets` for marketing brief, `lines` for sales script, agreement text for contract draft). Full examples in [X402_PROTOCOL.md](X402_PROTOCOL.md).
- `front/src/lib/agentPayments.ts` `runAgentPayment` performs request→402→validate headers→ephemeral wallet→Friendbot→pay→confirm→retry→200; `AgentDemo.tsx` renders progress, HTTP exchange log, delivered output, recent payments. Testnet only: `assertTestnet`/`getFriendbotUrl` throw on mainnet before any network call. `ai/agent.ts` takes a service ID argument (default `marketing-plan`, `--help` prints usage), generates an ephemeral testnet keypair when `CLIENT_SECRET` is absent/placeholder (Friendbot), requires funded `CLIENT_SECRET` on mainnet, optionally checks `X-Payment-Destination` against `VENDOR_PUBLIC`, verifies the memo preimage, and prints the delivered output.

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
1. **Collaborator setup.** Collaborator records live in Firestore (`collaborators/{id}`, write admin-only per rules; backend admin SDK writes Pollar IDs). If an invoice carries `collaboratorExternalId` (and `collaboratorEmail`), `splitDestination` in `stellar-pay.ts` calls `registerPollarUser` (`/users/with-wallet`) to obtain a custodial Stellar wallet address for receiving the 30% share; otherwise an explicitly recorded `collaboratorAddress` is used.
2. **Split arrival.** `PaymentSplitter` sends the 30% USDC to that address in the same split transaction as the company 70%. The backend stores `pollarWalletAddress`, `pollarSplitTxHash`, `pollarSplitExecutedAt` when the destination is a Pollar wallet.
3. **Collaborator UI.** `/collaborator/:id` (or `/collaborator/demo`) loads collaborator tasks/earnings and displays the **Made money? Turn your 30% USDC into local currency** card with a **Cash out with Pollar** button opening `PollarPayoutModal`.
4. **Pollar auth and balance.** The modal uses `VITE_POLLAR_PUBLIC_KEY` and `@pollar/core` (`PollarClient`) in the browser. The collaborator signs in with email + 6-digit code; `refreshBalance` reads USDC balance. Missing `VITE_POLLAR_PUBLIC_KEY` shows a “Pollar not configured on the frontend” message.
5. **Quote and off-ramp.** Supports 12 payout regions/currencies (Kenya/KES, Nigeria/NGN, Ghana/GHS, South Africa/ZAR, Uganda/UGX, Tanzania/TZS, Brazil/BRL, Mexico/MXN, Colombia/COP, Argentina/ARS, Peru/PEN, Chile/CLP). Calls `getRampsQuote` (`direction: 'offramp'`), then `createOffRamp`; if Pollar requires KYC it opens `kycUrl`; if a `txId` is returned it polls `pollRampTransaction` (30 s timeout, 4 s interval) and displays status. Pollar handles the SEP-24 anchor/fiat payout and compliance.
6. **Server-side authorization.** `/api/pollar-register` and `/api/pollar-verify` require a valid Firebase ID token, per-IP rate limiting and shared Firestore rate limiting; `externalId` is derived server-side from the collaborator document; `POLLAR_SECRET_KEY` stays server-side only. `pollar-verify` requires the collaborator to already have a `pollarExternalId` and verifies the SDK token via Pollar’s `/tokens/verify`.

---

## 4. Why is Stellar the right blockchain for this?

AI BORA is built around payments that must be fast, cheap, transparent, and programmable by software agents. Stellar provides:

- **Sub-second finality (~3–5 s).** Stellar ledgers close roughly every 5 seconds and a successful transaction is final at that point rather than probabilistically pending. That makes a quote-to-payment flow and an agent’s pay-per-service loop practical without waiting minutes.
- **Near-zero fees.** The base fee is ~0.00001 XLM per operation (with small additional Soroban resource fees for contract calls). Micro-payments such as a 0.05 XLM agent service or a 30% collaborator share remain economically viable.
- **Native USDC via Circle (no wrapped tokens).** Circle’s official USDC is issued natively on Stellar, so invoice settlement uses the real asset rather than a bridge/wrapped token. The repo uses the testnet USDC issuer (`GBBD47IF…`) today; the mainnet build must use Circle’s official mainnet USDC issuer and SAC (see [MAINNET_CHECKLIST.md](MAINNET_CHECKLIST.md) and [NETWORK_CONFIG.md](NETWORK_CONFIG.md)).
- **SEP-24 fiat off-ramps (Pollar).** Collaborators receive USDC on Stellar and can convert to local currency through Pollar’s SEP-24 off-ramp flow (`createOffRamp`, KYC where required, local payout rails such as Mobile Money, PIX, SPEI, PSE, ACH, or bank transfer) without AI BORA operating its own fiat rails.
- **Soroban programmable escrow and atomic splits.** `PaymentSplitter` holds client USDC in contract storage from the client’s SAC transfer until `record_received_and_split`/`execute_split`/`cancel_payment`; it captures per-payment split ratios, tracks `PendingTotal` solvency, stores the payer for refunds, and enforces admin authorization and replay-safe payment IDs on-chain. `ProposalRegistry` anchors PDF hashes and `AgentRegistry` records agent identities/profiles/prices/earnings.
- **x402 protocol support for agents (implemented).** Stellar’s low fees, fast finality, and hash-memo/transaction-hash verification fit HTTP 402 “Payment Required” flows where an AI agent requests a resource, receives payment instructions, pays with a Stellar transaction, and retries with proof. `/api/x402/:service`, `/agent-x402-demo`, and the CLI implement this end-to-end; see [X402_PROTOCOL.md](X402_PROTOCOL.md).
- **Why AI agents specifically need this.** Agents can hold Stellar keypairs, sign transactions programmatically, and verify payment without a human opening a bank account or waiting days for a wire. Hash memos bind a payment to a service/order, while the open ledger lets clients, providers, and auditors verify every payment and split.

---

## 5. Security model

The detailed threat matrix, monitoring rules, and incident-response runbook are in **[THREAT_MODEL.md](THREAT_MODEL.md)**. Mitigations for **#120–#129**, **#139**, and **#143** are implemented in the merged working tree; deployment verification (redeploy contracts with new ABI, configure monitoring, mainnet checklist) and **Jenny’s review remain pending**.

### How funds are protected

- **Contract-held escrow from the client.** New invoice checkout sends client USDC via a USDC SAC `transfer` directly to `PaymentSplitter`, not to the vendor account. `POST /api/stellar-pay` verifies the signed `invokeHostFunction` arguments (single operation, no source override, token=SAC, from=client, to=splitter, exact stroops, signed, ≤5 min expiry). `record_received_and_split` checks contract balance minus recorded pending liabilities (`PendingTotal`) covers the new deposit, stores `payer_address`, and pays the two recipients. Multiple invoices can be escrowed concurrently without one record consuming another’s balance.
- **No single custodian of recorded funds.** The vendor admin key can authorize splits/refunds and attest newly received deposits, but cannot change the recipients or payer of an already-recorded payment; `cancel_payment` always refunds the stored `payer_address` (client for escrow; admin for legacy admin-funded payments). Remaining trust: the contract admin still attests the payer/invoice mapping of newly arrived unencumbered deposits, so a compromised admin key could mis-record unencumbered funds (e.g., a client transfer not yet recorded by the backend) to arbitrary recipients; the backend records each deposit immediately after settlement, and admin key compromise requires redeploying with a new admin.
- **Refund path and eligibility.** Admin-only `POST /api/stellar-pay {action:"refund", invoiceId}` (and the admin dashboard `EscrowRefunds` card) cancels pending or unrecorded escrow deposits via `cancel_payment` (recording with `record_received_payment` first if needed); completed splits are irreversible (`409`); audit entry `audit_logs/refund-{invoiceId}` is written; payment links are cancelled and split jobs deleted. See [ESCROW_REFUND.md](ESCROW_REFUND.md).
- **Atomic split path / retries.** `record_received_and_split`, `create_and_execute_split`, `execute_split`, and `cancel_payment` update state and transfer in a single Soroban invocation; failures revert atomically. Backend split jobs persist the signed envelope under a lease with 3-attempt/24-ledger/120 s bounds; reconciliation only replaces an expired missing attempt when RPC history covers its valid ledger range. If the split fails or stays pending, the USDC remains in contract escrow with `splitStatus: pending/failed`.
- **Replay and double-execution protection.** Contract payment IDs are create-only (`"Payment id already exists"`); execute/cancel reject completed/cancelled states; tests cover duplicate create, double execute, cancel-completed, concurrent payments, and received-deposit solvency. Backend invoice payments transactionally claim `used_memos/{invoice hash}` and `used_payment_txs/{txHash}` before Horizon submission and prevent concurrent `paymentAttempt` races; agent/x402 payments claim `used_memos` (x402 duplicate → `409`). Firestore rules deny browser writes to `used_memos` and all access to `used_payment_txs`.
- **No global pause / no `set_admin`.** `PaymentSplitter` has no pause function and the admin is set only in `__constructor`; pending payments can be cancelled individually. Compromised admin keys require containment, redeploying a new contract with a new admin, and updating backend/frontend env/IDs; `Bóveda` admin can cancel unclaimed vaults; `ProposalRegistry`/`AgentRegistry` have immutable admins in their constructors.

### Authentication and authorization

- **Firebase ID tokens with custom claims.** Backend handlers verify `Authorization: Bearer <Firebase ID token>` via Firebase Admin (`verifyFirebaseIdToken`, with revocation checks where appropriate). Roles come from server-assigned custom claims: `admin`, `salesRep`, `client`. Client sessions use `uid = client:<clientId>` and claims `role: client`, `clientId`, `clientEmail`; clients cannot act as staff. Firestore rules default-deny and scope reads/writes with `isAdmin()`, `isStaff()`, `isOwner()`, `isClientOwner()`, `isClientEmail()`.
- **Hardened Firestore rules (#122, #126).** `clients` read: admin, owning client, or staff where `assignedTo`/`salesRepId`/`createdBy` equals uid; writes admin-only. `invoices`: reads staff/client owner; create staff with `createdBy == uid`, valid amount/status, non-admin cannot create `paid`, and no server-owned fields; update staff with admin or creator, `createdBy` immutable, server-owned fields (`paymentEscrow`, `payerAddress`, `paymentLinkId`, `refundTxHash`, `refundedAt`, `paymentTxHash`, split fields, Pollar fields, etc.) immutable, and once a payment attempt exists the browser cannot change status/amount/services/clientId; paid transitions admin-only. `commissions`: reads admin/own rep; writes admin-only with `validCommissionWrite` requiring `paid` records to include admin `approvedBy == request.auth.uid` and `approvedAt`. `payments.create` requires `payerId == request.auth.uid`; `tasks` review fields, `invoice_split_jobs`, `staff_passkeys`/challenges, `audit_logs`, `used_memos`, `used_payment_txs`, `boveda_claim_audit`, `email_records` are backend-only as defined in `back/firestore.rules`. Emulator tests in `back/test-c1-emulator.test.ts` and related suites cover cross-rep client/invoice isolation, commission self-edit denial, and payment `payerId`.
- **Staff passkeys (WebAuthn).** `back/api/staff-passkey.ts` implements registration/authentication with `@simplewebauthn/server`; registration requires an active staff role, recent sign-in (≤5 min), and matching `WEBAUTHN_ORIGIN` (localhost allowed for local dev, HTTPS otherwise); challenges are single-use 5-minute Firestore docs; credentials live in server-only `staff_passkeys`; sign-in verifies assertion, active staff status, atomic counter update, and mints a Firebase custom token.
- **Admin claim hardening and bootstrap (#121).** `POST /api/set-admin-claim` is a server-to-server privileged route, not a browser bootstrap: it requires `x-api-key: INTERNAL_API_KEY` **and** a valid Firebase ID token (revocation-checked) whose server-assigned role is already `admin`; it enforces 3 requests/hour/IP with in-memory + shared Firestore limiters, writes every call to `audit_logs` (actor/target/role/ip/outcome), blocks self-demotion, requires `force:true` to overwrite a different existing role, accepts `uid` or normalized email, and returns `503` if `INTERNAL_API_KEY` is unset. The first admin is created out-of-band with `node back/scripts/bootstrap-admin.mjs <email|--uid>` using Firebase Admin credentials; see [ADMIN_BOOTSTRAP.md](ADMIN_BOOTSTRAP.md).
- **Magic-link client login (#127).** `client-magic-link` issues a random token (stored hashed) in the URL fragment of `/client/login?returnTo=<restricted path>#<token>` with a **5-minute TTL**; the fragment is never sent to servers/logs. `ClientLogin.tsx` clears the fragment before validation; `client-login-validate` validates atomically, marks it used, checks client active/approved, and mints a Firebase custom token; reused/expired/invalid tokens return `401`. The legacy `/client/login/:token` path route was removed. Rate limits: 5/hour/IP and 3/hour/email on requests, 20/min on validation; responses are anti-enumerating. See [MAGIC_LINK_AUDIT.md](MAGIC_LINK_AUDIT.md).
- **Internal API key and other privileged endpoints.** `INTERNAL_API_KEY` gates `set-admin-claim` (plus admin ID token), `sign-and-submit` (builds server-side `store_proposal` only, never signs arbitrary client XDR), and is an alternative auth for `anchor-proposal` (which verifies proposal hash/amount against Firestore; privileged Firebase role also accepted). `commission-approve` and `task-approve` require admin Firebase ID tokens and write audit records. Key rotation is in [THREAT_MODEL.md](THREAT_MODEL.md#53-key-rotation-procedure).
- **API surface hardening.** Shared CORS allowlist (`ALLOWED_ORIGINS` + default origins), `Content-Type: application/json` enforcement, input validation, per-IP/email rate limits (in-memory best-effort + Firestore `api_rate_limits` shared rolling windows), response headers (`Cache-Control: no-store`), and `gitleaks` secret scanning in CI. Frontend `front/vercel.json` sets CSP, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, referrer policy. x402 has 60/min in-memory + 30/min shared verification limits; `boveda-claim` has 10/15 min in-memory + shared limits and audit logging; `exchange-rate` 60/min.
- **EUR conversion and fail-closed checks (#124).** Invoice creation defaults to EUR and stores `amountEUR`, `amountUSDC`, `exchangeRate`, `rateTimestamp`, `rateSource`; checkout/payment verify stored consistency in stroops (`convertEurToUsdcStroops`) and fetch a fresh Coinbase EUR/USD quote to reject >2% drift (`409`); upstream failures return `503 exchange_rate_unavailable` rather than guessing. USD/legacy missing-currency invoices remain 1:1 with no external call. See [EXCHANGE_RATE.md](EXCHANGE_RATE.md).
- **Bóveda off-chain verification (#128).** `/api/boveda-claim` verifies the human code with scrypt (`N=16384, r=8, p=1`, timing-safe compare) against server-only `BOVEDA_CODE_SALT`/`BOVEDA_CODE_SCRYPT_HASH`, rate-limits and audits attempts (`boveda_claim_audit`), and releases a high-entropy `BOVEDA_VOUCHER_SECRET` only on success; safe-by-default `503` if any config is missing/invalid. The contract only stores `sha256(voucher)` and requires `code.len() >= 32` (`CodeTooShort` #6); claim requires recipient auth and releases once. Legacy low-entropy vaults remain legacy until cancelled/redeployed per [BOVEDA_MIGRATION.md](BOVEDA_MIGRATION.md); the currently deployed testnet Bóveda predates this ABI.
- **Pollar.** `POLLAR_SECRET_KEY` server-only; endpoints require Firebase auth + rate limits; `externalId` derived server-side; `VITE_POLLAR_PUBLIC_KEY` is publishable; Pollar handles KYC/off-ramp compliance. Frontend CSP allows only HTTPS external connections per `front/vercel.json` (notably no direct Coinbase call).

### Audit status and remaining items

| Issue | Area | Implemented in merged source | Remaining / verification status |
|---|---|---|---|
| #120 | Configurable split ratio | Constructor `__constructor(env, admin, split_bps)`; per-payment `split_bps`; `update_split_ratio`, `set_default_split_bps`, `get_default_split_bps`, `get_split_ratio`, `calculate_split`; tests verify bps=7000 old behavior and update-only-next-payment | Deployment must use new constructor; current backend/frontend checkout relies on deployed default (7000) and reports 70/30 in split reconciliation; no admin UI to change ratio |
| #121 | Admin claim escalation | `set-admin-claim` requires `INTERNAL_API_KEY` + admin Firebase ID token (revoked-checked), 3/hour/IP local + shared, `audit_logs` on every call, self-demotion block, role-conflict `force`; bootstrap CLI `back/scripts/bootstrap-admin.mjs`; tests + docs/ADMIN_BOOTSTRAP.md | Verify production env secrets/admin token flow; never expose key |
| #122 | salesRep Firestore scoping | Rules restrict `clients` reads/writes and `invoices` updates/server fields; emulator tests cover cross-rep read/invoice mutation | Verify CI emulator suite; review rules with Jenny |
| #123 | Vendor custody / escrow refund | Client USDC SAC transfer to `PaymentSplitter`; backend verifies transfer args and calls `record_received_and_split`; `cancel_payment` refunds stored payer; admin refund API + `EscrowRefunds` UI + audit log; tests | Testnet PaymentSplitter in README is stale — redeploy + update `PAYMENT_SPLITTER_CONTRACT`; manual/real testnet payment + refund evidence pending; backend split response assumes 70/30 |
| #124 | EUR→USDC conversion | Default EUR invoice; `/api/exchange-rate` Coinbase proxy; stored `amountEUR`/`amountUSDC`/`exchangeRate`/`rateTimestamp`/`rateSource`; 2% drift check at checkout + payment; UI shows both; legacy USD 1:1; unit and stellar-pay tests | Manual browser verification pending; Coinbase feed dependency/monitoring |
| #125 | Network switch / mainnet guard | `STELLAR_NETWORK` backend/AI, `VITE_STELLAR_NETWORK` frontend (build define fallback); invalid values fail; mainnet requires frontend contract IDs and backend explicit config; Friendbot throws on mainnet; docs/NETWORK_CONFIG.md | Mainnet deployment not performed; verify production build/env and contract redeploy |
| #126 | Commission self-edit | `commissions` writes admin-only; `paid` requires admin `approvedBy`/`approvedAt`; emulator tests cover self-edit denial/approval metadata | Verify CI emulator suite; review with Jenny |
| #127 | Magic-link token exposure | Fragment token `/client/login?returnTo=...#<token>`, 5-minute TTL, hashed at rest, atomic single-use, 401 on reuse/expiry; legacy path route removed; tests + docs/MAGIC_LINK_AUDIT.md | Historical log/analytics audit remains manual |
| #128 | Bóveda low-entropy code / public hash | Backend scrypt verification `/api/boveda-claim`, rate limits, `boveda_claim_audit`; high-entropy voucher; contract `MIN_CODE_LEN=32` + one-time claim; setup script + migration doc; tests | Deployed testnet Bóveda and existing legacy vaults must be cancelled/migrated/redeployed with new ABI; ops runbook evidence pending |
| #129 | CI Vercel pinning / false-green deploy | `vercel` pinned `69.5.0` in root `package.json`/lockfile; CI uses `npm ci` + `npx --no-install`; validates `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_FRONT_PROJECT_ID`, `VERCEL_BACK_PROJECT_ID`; deploy scripts capture URL and smoke-test front `/` + back `/api/ping` HTTP 200; docs/CI_DEPLOY.md | GitHub repository secrets and live workflow/deploy run remain external configuration/verification |
| #139/#143 | x402 protocol + CLI | `/api/x402/:service` (402 headers, proof retry, Horizon verification, used_memos replay 409, 3 service outputs); `/agent-x402-demo` exchange log + delivered content; `ai/agent.ts` argument-driven CLI with ephemeral testnet key/Friendbot or `CLIENT_SECRET` mainnet; tests + docs/X402_PROTOCOL.md | Manual browser/CLI verification and demo video recording pending; prices fixed in source |
| #138/#142 | On-chain metrics / Why Stellar | Landing `OnchainMetrics`, `ProductMarketFit`, `WhyStellar` components exist in source | Mainnet live metrics/real-user evidence and Jenny UI review pending |
| #130 | Demo video | Script/storyboard docs/DEMO_VIDEO_SCRIPT.md exists | Recording/upload/link replacement manual pending |
| #131 | Mainnet deployment | Mainnet network switch and deployment checklist prepared | **Not deployed / blocked** on deployer funds/keys, new ABI redeploy, production env verification, real test, monitoring, Jenny sign-off |

---

## 6. Deployment topology

| Layer | Platform | Configuration / notes |
|---|---|---|
| Frontend | Vercel (Vite static build) | Production app: `https://ai-bora-stellar.vercel.app`. `front/vercel.json` sets SPA rewrite, `/api/:path*` rewrite to `https://aibora-api.vercel.app/api/:path*`, CSP/security headers, and disables automatic Git deployments (`git.deploymentEnabled.main = false`) for CI deploy. `VITE_*` values are public build-time values; `VITE_STELLAR_NETWORK` defaults to `testnet`; mainnet build requires `VITE_PROPOSAL_REGISTRY_CONTRACT`, `VITE_AGENT_REGISTRY_CONTRACT`, `VITE_PAYMENT_SPLITTER_CONTRACT`, `VITE_BOVEDA_CONTRACT`. |
| Backend | Vercel Serverless Functions (Node.js 22) | `back/api/stellar-pay.ts` (maxDuration 120 s), `back/api/staff-passkey.ts`, and grouped dispatcher `back/api/[endpoint].ts` (maxDuration 75 s) routing handlers incl. `x402-provider`, `exchange-rate`, `boveda-claim`, `set-admin-claim`, `commission-approve`, etc.; `back/vercel.json` rewrites `/api/x402/:service` → `/api/x402-provider?service=:service`. Secrets in Vercel env (`VENDOR_SECRET`, `STELLAR_ADMIN_*`, `INTERNAL_API_KEY`, `BOVEDA_*`, Firebase Admin, Resend, Pollar). Local dev runs `back/dev-server.mts` on port 3001. Mainnet requires explicit contract IDs/keys and `STELLAR_NETWORK=mainnet`. |
| Contracts | Stellar testnet (last-deployed IDs stale vs source ABI) → mainnet (planned, blocked) | Source is in `contracts/*`; testnet IDs in section 2 predate current ABI and must be redeployed (`PaymentSplitter(admin, split_bps)`, AgentRegistry id API, Bóveda 32-byte voucher/scrypt flow). Mainnet deployment is **not performed**; see [MAINNET_CHECKLIST.md](MAINNET_CHECKLIST.md) and #131/#125. |
| Database / Auth | Firebase Firestore + Firebase Auth | Firestore rules in `back/firestore.rules`; `.firebaserc` default project `stellar-7ce04`; collections include `clients`, `invoices`, `payment_links`, `payments`, `used_memos`, `used_payment_txs`, `invoice_split_jobs`, `requests`, `proposals`, `collaborators`, `staff_passkeys`, `staff_passkey_challenges`, `audit_logs`, `api_rate_limits`, `boveda_claim_audit`. Firebase Admin SDK used by backend. |
| External | Stellar Horizon/Soroban RPC; Freighter; Coinbase EUR/USD spot via backend; Pollar; Resend | Friendbot only testnet; throws before network call on mainnet. Pollar public key frontend, secret key server-side. Coinbase called only by backend `/api/exchange-rate` / payment verification; browser uses backend proxy. |
| CI/CD | GitHub Actions | `.github/workflows/ci.yml`: gitleaks secret scan; front typecheck + production build; back lint + unit/stellar/local tests + Firestore emulator rules tests (Java 21); AI typecheck; contract workspace tests; deploy job on `main` pushes using pinned `vercel` `69.5.0` (root devDependency, `npx --no-install`), credential preflight for `VERCEL_TOKEN`/`VERCEL_ORG_ID`/`VERCEL_FRONT_PROJECT_ID`/`VERCEL_BACK_PROJECT_ID`, `scripts/vercel-deploy-prod.sh`, and `scripts/vercel-smoke-test.sh` for front `/` + back `/api/ping` HTTP 200. `.github/workflows/commit-quality.yml` validates non-merge commit quality. Both `vercel.json` files disable automatic Git deployments in favor of CI deploy. |

### API routes (merged tree)

| Route | Auth / notes |
|---|---|
| `GET /api/ping` | Public health check (`{ ok: true }`). |
| `POST /api/client-magic-link` | Public, rate-limited; sends single-use 5-minute fragment link if active client matches. |
| `POST /api/client-login-validate` | Public, rate-limited; validates token atomically, marks used, mints Firebase custom token; invalid/reused/expired → `401`. |
| `POST /api/staff-passkey` | WebAuthn registration/sign-in (`register-options`, `register-verify`, `sign-in-options`, `sign-in-verify`); requires staff ID token for enrollment, origin/rate-limit/recent-sign-in checks. |
| `GET /api/stellar-pay` | Requires Firebase ID token and invoice ownership/admin; returns EUR/USDC amount + rate metadata + `recipient` PaymentSplitter contract; `503 split_unavailable` if deployment/config invalid; `409 exchange_rate_changed` on >2% EUR drift. |
| `POST /api/stellar-pay` | Requires Firebase ID token; actions `check`, submit signed client USDC SAC escrow transfer (`txSignedXdr`, `clientAddress`), or admin `refund` (`invoiceId`); validates transfer args, claims `used_memos`/`used_payment_txs`, splits via `record_received_and_split`, schedules/reconciles split jobs, cancels via `cancel_payment` with audit. |
| `POST /api/verify-payment` | Public, rate-limited; verifies a direct agent XLM payment on Horizon (destination/amount/memo/success) and records `used_memos`. |
| `GET /api/x402/:service` (alias `marketing-brief`; also `/api/x402-provider`) | Public, rate-limited; no `X-Payment` → 402 with `X-Payment-*` headers and order ID; proof retry → verifies Horizon XLM payment, claims `used_memos`, returns 200 content; replay 409. |
| `GET /api/exchange-rate` | Public, rate-limited; `?from=EUR&to=USD`; returns Coinbase spot quote metadata (60 s cache, 5 s timeout); unsupported pair 400, upstream failure 503 `exchange_rate_unavailable`. |
| `POST /api/boveda-claim` | Public, rate-limited (in-memory + shared), JSON body `{ code, recipient? }`; scrypt timing-safe verification, audit `boveda_claim_audit`, returns `{ voucher }`; invalid code 401, invalid recipient/body 400, misconfigured 503, method 405. |
| `POST /api/anchor-proposal` | Requires privileged Firebase role or `INTERNAL_API_KEY`; verifies Firestore proposal hash/amount and anchors on ProposalRegistry. |
| `GET`/`POST /api/verify-proposal` | Public, rate-limited; verifies PDF SHA-256 against Firestore + on-chain registry. |
| `POST /api/public-proposal` | Public, rate-limited; token-based proposal retrieval/response. |
| `POST /api/quote-request` | Public, rate-limited per IP/email; creates `requests` + `clients` records atomically with idempotent `submissionId`. |
| `POST /api/pollar-register`, `POST /api/pollar-verify` | Require Firebase session; Pollar server API integration with `POLLAR_SECRET_KEY`, server-derived `externalId`, rate limits. |
| `POST /api/send-email` | Privileged templates require staff session or internal key; recipient rate limits; HTML escaping/URL scheme validation. |
| `POST /api/task-approve` | Requires admin Firebase ID token; transactional task review state machine + audit. |
| `POST /api/commission-approve` | Requires admin Firebase ID token; transactional commission approval + audit log. |
| `POST /api/sign-and-submit`, `POST /api/set-admin-claim` | Privileged server-to-server (`x-api-key: INTERNAL_API_KEY`); `set-admin-claim` also requires admin Firebase ID token, 3/hour/IP local + shared, `audit_logs`, self-demotion guard, role-conflict `force`; first admin via `back/scripts/bootstrap-admin.mjs` ([ADMIN_BOOTSTRAP.md](ADMIN_BOOTSTRAP.md)). |

### Related issues / review status

- Security audit batch: **#120–#129** (including **#128 Bóveda**)
- Product/docs/tests: **#130 demo video (pending recording/upload)**, **#131 mainnet (not deployed/blocked)**, **#132 README**, **#135 architecture**, **#136 threat model**, **#137 E2E/tests**, **#138 metrics**, **#139 x402**, **#141 commit quality**, **#142 Why Stellar**, **#143 agent CLI**, **#144 milestones**
- External/manual pending: contract redeployment with new ABI, mainnet deployment, monitoring alerting infrastructure, manual browser smoke checklist, video upload, historical log/analytics audit, **Jenny review** of architecture/threat model/milestones.

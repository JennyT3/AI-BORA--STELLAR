# Contract interfaces and ABI verification

This document is the authoritative ABI reference for the Soroban contracts changed
by issue **#152** (`ProposalRegistry` and `PaymentSplitter`). It records exact public
function signatures, constrained status enums, metadata accessors, events, storage
encoding, and how to verify a compiled Wasm or deployed contract against
[`contracts/expected-interfaces.json`](../contracts/expected-interfaces.json).

`docs/ARCHITECTURE.md` summarizes these contracts and is kept in sync with the
typed signatures below. `README.md` links this document from its docs index.
`docs/AGENT_ACCOUNTING.md` covers the current AgentRegistry payment-accounting ABI.

## ABI conventions

- `env: Env` is implicit in Soroban invocation and is not part of the callable ABI
  arguments or outputs.
- Rust `u32`, `i128`, `u64`, `bool`, `String`, `Bytes`, `Address` map to Soroban
  `U32`, `I128`, `U64`, `Bool`, `String`, `Bytes`, `Address`.
- A unit `#[contracttype]` enum variant encodes as a one-element `ScVal::Vec`
  containing the variant `Symbol`, e.g. `ProposalStatus::Accepted` is
  `vec![Symbol("Accepted")]` (in `@stellar/stellar-sdk`, `scValToNative` decodes it
  as `["Accepted"]`). The legacy string helper APIs map to/from lowercase strings
  (`"pending"`, `"accepted"`, ...).
- `Option<T>` is `ScVal::Void` for `None` or a one-element vec for `Some(T)`.
- Public metadata accessors on both contracts return:

| Accessor | Signature | Result |
|---|---|---|
| `contract_version` | `fn contract_version(env: Env) -> String` | `"1.0.0"` (semver) |
| `contract_info` | `fn contract_info(env: Env) -> ContractMetadata` | `{ name, version }` |

`ContractMetadata` (`#[contracttype]`):

```text
name: String       # "proposal_registry" or "payment_splitter"
version: String    # "1.0.0"
```

## ProposalRegistry (`contracts/proposal_registry`)

### Status enum

```rust
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ProposalStatus {
    Pending,
    Accepted,
    Rejected,
    Paid,
    Completed,
}
```

`Proposal.status` and the return value of `get_proposal_status` use this enum.
Storage and transition checks never compare free-form strings.

### Stored structs

```rust
#[contracttype]
pub struct ContractMetadata {
    pub name: String,
    pub version: String,
}

#[contracttype]
pub struct Proposal {
    pub client_ref: String,
    pub pdf_hash: Bytes,
    pub amount: i128,
    pub status: ProposalStatus,
    pub created_at: u64,
}
```

Storage notes:

- Instance `DataKey::Admin -> Address` (constructor-only, no `set_admin`).
- Persistent `DataKey::Proposal(String) -> Proposal`.
- TTL thresholds: `TTL_THRESHOLD = 50_000`, `TTL_EXTEND = 100_000`,
  paid/completed `PAID_TTL_EXTEND = 200_000`.
- **Migration:** legacy deployments stored `Proposal.status` as a lowercase
  `String`. Because the stored struct encoding changed to the enum, redeploy a fresh
  `ProposalRegistry` rather than pointing the new Wasm at old storage. The backend
  `readProposalHash` decoder accepts both legacy string and new enum status values so
  testnet legacy reads and newly deployed registries both return lowercase status
  strings to the frontend/API. The deployed testnet legacy registry also has a
  4-arg `store_proposal(id, client_email, pdf_hash, amount)` ABI; `anchor-proposal`
  and `sign-and-submit` use explicit testnet legacy compatibility (passing the hashed
  client reference, never an email) while mainnet requires a configured current-ABI
  registry. The legacy contract is permissionless/open-write (no admin auth), so
  testnet legacy entries are best-effort only; a fresh current-ABI redeploy is still
  required for admin-gated, unique writes and mainnet. See
  [PROPOSAL_REGISTRY_STATUS.md](PROPOSAL_REGISTRY_STATUS.md).

### Public functions

| Function | Signature (excluding implicit `env`) | Auth / behavior |
|---|---|---|
| `__constructor` | `(admin: Address)` | Stores `DataKey::Admin`. |
| `store_proposal` | `(admin: Address, id: String, client_ref: String, pdf_hash: Bytes, amount: i128) -> ()` | Admin auth; unique `id` (`"Proposal id already exists"`); stores `ProposalStatus::Pending`; emits `ProposalStored`. |
| `get_proposal` | `(id: String) -> Option<Proposal>` | Read-only lookup; `status` is `ProposalStatus`. |
| `update_status` | `(admin: Address, id: String, new_status: String) -> ()` | Admin auth. Strict compatibility parser accepts only exact lowercase `"pending"`, `"accepted"`, `"rejected"`, `"paid"`, `"completed"`; any other string panics `"Invalid status value"` (validated before missing-ID return). Missing `id` returns without error. Validates transition below (`"Invalid status transition"`), stores the enum, extends TTL (200 000 for `paid`/`completed`, otherwise 100 000), emits `ProposalStatusEvent`. |
| `verify_hash` | `(id: String, expected_hash: Bytes) -> bool` | Read-only; true iff proposal exists and `pdf_hash == expected_hash`. |
| `extend_proposal_ttl` | `(admin: Address, id: String) -> ()` | Admin auth; refreshes proposal and instance TTL. |
| `get_status` | `(id: String) -> Option<String>` | Compatibility accessor returning lowercase mapped string or `None`. |
| `get_proposal_status` | `(id: String) -> Option<ProposalStatus>` | Typed status accessor returning the enum or `None`. |
| `get_created_at` | `(id: String) -> Option<u64>` | Read-only. |
| `proposal_exists` | `(id: String) -> bool` | Persistent key existence. |
| `contract_version` | `() -> String` | Returns `"1.0.0"`. |
| `contract_info` | `() -> ContractMetadata` | Returns `{ name: "proposal_registry", version: "1.0.0" }`. |

Allowed transitions:

| From | Allowed `to` | Notes |
|---|---|---|
| `Pending` | `Accepted`, `Rejected` | `pending -> paid` / `completed` / `pending` are rejected. |
| `Accepted` | `Paid`, `Rejected` | `accepted -> completed` / `accepted` are rejected. |
| `Paid` | `Completed` | `paid -> accepted/rejected/pending/paid` are rejected. |
| `Rejected` | — terminal | `rejected -> accepted` etc. are rejected. |
| `Completed` | — terminal | `completed -> accepted` etc. are rejected. |

Unknown status strings (`""`, `"bogus"`, wrong case, whitespace) are rejected before
any lookup/transition.

### Events

| Topics | Data format | Struct / data |
|---|---|---|
| `["proposal", "stored"]` | `vec` | `ProposalStored { id: String, pdf_hash: Bytes }` |
| `["proposal", "status"]` | `vec` | `ProposalStatusEvent { id: String, status: String }` — `status` remains the lowercase string mapped from the validated enum for event-indexer compatibility (`"accepted"`, `"rejected"`, `"paid"`, `"completed"`). |

> The Rust event struct was renamed from `ProposalStatus` to `ProposalStatusEvent`
> to avoid colliding with the new `ProposalStatus` enum. Its topic/data wire shape is
> unchanged.

## PaymentSplitter (`contracts/payment_splitter`)

`contract_version()` returns `"1.0.0"`; `contract_info().name` is
`"payment_splitter"`.

### Status enum

```rust
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PaymentStatus {
    Pending,
    Completed,
    Cancelled,
}
```

`Payment.status`, `PaymentRecord.status`, and `get_payment_status` use this enum.
There is no public function that accepts a status string; transitions are driven
only by `execute_split`/`*_and_*` (pending → completed) and `cancel_payment`
(pending → cancelled).

### Stored structs

```rust
#[contracttype]
pub struct Payment {
    pub total_amount: i128,
    pub admin_amount: i128,
    pub collaborator_amount: i128,
    pub split_bps: u32,
    pub status: PaymentStatus,
    pub token_contract: Address,
    pub admin_address: Address,
    pub collaborator_address: Address,
    pub payer_address: Address,
    pub created_at: u64,
}

#[contracttype]
pub struct PaymentRecord {
    pub id: String,
    pub total_amount: i128,
    pub admin_amount: i128,
    pub collaborator_amount: i128,
    pub split_bps: u32,
    pub status: PaymentStatus,
    pub token_contract: Address,
    pub admin_address: Address,
    pub collaborator_address: Address,
    pub payer_address: Address,
    pub created_at: u64,
}

#[contracttype]
pub struct ContractMetadata {
    pub name: String,
    pub version: String,
}
```

Storage notes:

- Instance: `DataKey::Admin -> Address` (constructor-only, no `set_admin`),
  `DataKey::DefaultSplitBps -> u32` (default 7000), `DataKey::PendingTotal -> i128`.
- Persistent: `DataKey::Payment(String) -> Payment`,
  `DataKey::PaymentHistory(Address) -> Vec<String>` (creation order; returned newest
  first by `get_payment_history`).
- TTL thresholds: `TTL_THRESHOLD = 50_000`, `TTL_EXTEND = 100_000`,
  completed/cancelled `COMPLETED_TTL_EXTEND = 200_000`.
- **Migration:** legacy deployments stored `Payment.status`/`PaymentRecord.status`
  as lowercase `String`. Fresh redeploy is required for the enum storage layout; do
  not reuse old persistent payment records. `get_payment`/`get_payment_history`
  expose the enum; backend `stellar-pay.ts` continues to call `get_status`
  (`Option<String>` lowercase mapping), so its status decoding is unchanged.

### Public functions

| Function | Signature (excluding implicit `env`) | Auth / behavior |
|---|---|---|
| `__constructor` | `(admin: Address, split_bps: u32)` | Validates `split_bps` in 1..9999; stores `Admin` and `DefaultSplitBps`. |
| `create_payment` | `(admin: Address, id: String, total_amount: i128, token_contract: Address, admin_address: Address, collaborator_address: Address) -> String` | Admin auth; default bps; create-only ID; escrows from admin; stores `Pending` with `payer_address = admin`; adds `PendingTotal`/history; emits `PaymentCreated`; returns `id`. |
| `create_payment_with_bps` | same 6 args + `split_bps: u32` → `String` | Same with explicit per-payment bps. |
| `execute_split` | `(admin: Address, id: String) -> (i128, i128)` | Admin auth; only `Pending` (`"Payment already executed"` for completed, `"Payment was cancelled"` for cancelled); sets `Completed`; subtracts `PendingTotal`; pays `admin_amount` and `collaborator_amount`; emits `PaymentSplit`. |
| `cancel_payment` | `(admin: Address, id: String) -> ()` | Admin auth; only `Pending` (`"Payment already executed"` / `"Payment already cancelled"`); sets `Cancelled`; subtracts `PendingTotal`; refunds full `total_amount` to stored `payer_address`; emits `PaymentCancelled`. |
| `create_and_execute_split` | `(admin: Address, id: String, total_amount: i128, token_contract: Address, admin_address: Address, collaborator_address: Address) -> (i128, i128)` | Atomic escrow + split using default bps; returns `(admin_amount, collaborator_amount)`. |
| `create_and_execute_with_bps` | same 6 args + `split_bps: u32` → `(i128, i128)` | Atomic escrow + split with explicit bps. |
| `record_received_payment` | `(admin: Address, id: String, total_amount: i128, token_contract: Address, admin_address: Address, collaborator_address: Address, payer_address: Address) -> String` | Admin auth; no pull from admin; requires `balance - PendingTotal >= total_amount`; stores `Pending` with supplied payer; returns `id`; emits `PaymentCreated`. |
| `record_received_and_split` | same 7 args → `(i128, i128)` | Admin auth; same received-deposit solvency check then atomically marks `Completed` and splits; emits `PaymentCreated` + `PaymentSplit`. |
| `get_payment` | `(id: String) -> Option<Payment>` | Read-only; `status: PaymentStatus`. |
| `get_status` | `(id: String) -> Option<String>` | Compatibility accessor returning lowercase `"pending" | "completed" | "cancelled"` or `None`. |
| `get_payment_status` | `(id: String) -> Option<PaymentStatus>` | Typed enum accessor or `None`. |
| `extend_payment_ttl` | `(admin: Address, id: String) -> ()` | Admin auth; refreshes payment and instance TTL. |
| `payment_exists` | `(id: String) -> bool` | Persistent key existence. |
| `get_payment_history` | `(admin: Address) -> Vec<PaymentRecord>` | Read-only; newest first; `status: PaymentStatus`. |
| `update_split_ratio` | `(admin: Address, company_bps: u32, collaborator_bps: u32) -> ()` | Admin auth; each 1..9999 and sum == 10 000; updates default; emits `SplitRatioUpdated`. |
| `set_default_split_bps` | `(admin: Address, bps: u32) -> ()` | Admin auth; bps 1..9999; emits `DefaultSplitUpdated`. |
| `get_default_split_bps` | `() -> u32` | Stored default or 7000. |
| `get_split_ratio` | `() -> (u32, u32)` | `(company_bps, 10000 - company_bps)`. |
| `calculate_split` | `(total_amount: i128, split_bps: u32) -> (i128, i128)` | Pure; validates bps; `(admin_amount, collaborator_amount)`. |
| `contract_version` | `() -> String` | Returns `"1.0.0"`. |
| `contract_info` | `() -> ContractMetadata` | Returns `{ name: "payment_splitter", version: "1.0.0" }`. |

Payment state machine:

```text
Pending --execute_split / create_and_execute_* / record_received_and_split--> Completed (terminal)
Pending --cancel_payment--> Cancelled (terminal)
```

Rejected transitions include completed→execute/cancel (`"Payment already executed"`),
cancelled→execute (`"Payment was cancelled"`), and cancelled→cancel
(`"Payment already cancelled"`).
`split_bps` is validated to 1..9999 and amounts must yield positive amounts for both
sides (`"Payment amount too small for split"`).

### Events

| Topics | Data format | Struct / data |
|---|---|---|
| `["payment", "created"]` | `vec` | `PaymentCreated { id: String, total_amount: i128 }` |
| `["payment", "split"]` | `vec` | `PaymentSplit { id: String, admin_amount: i128, collaborator_amount: i128 }` |
| `["payment", "cancelled"]` | `vec` | `PaymentCancelled { id: String, refund_amount: i128 }` |
| `["split", "default"]` | `vec` | `DefaultSplitUpdated { split_bps: u32 }` |
| `["split", "ratio"]` | `vec` | `SplitRatioUpdated { company_bps: u32, collaborator_bps: u32 }` |

## Security invariants preserved by #152

- **Create-only IDs:** duplicate `Proposal.id` / `Payment.id` rejected before
  storage writes (`"Proposal id already exists"`, `"Payment id already exists"`).
- **Escrow / received-deposit liability:** `record_received_payment` and
  `record_received_and_split` require `token.balance(contract) - PendingTotal >=
  total_amount`; `PendingTotal` tracks all `Pending` liabilities and is reduced on
  completion/cancellation.
- **Admin authorization:** every mutation checks the stored admin address equality
  and calls `require_auth()`; constructors are the only way admin is set (no
  `set_admin`).
- **TTL:** persistent records and instance TTL are extended on create/mutation;
  `extend_*_ttl` admin functions refresh them.
- **Refund to payer:** `cancel_payment` always refunds the stored `payer_address`
  (client for received escrow; admin for legacy admin-funded payments); completed
  splits are irreversible.
- **Split ratio validation:** `split_bps` must be 1..9999; two-recipient ratio sum
  must equal 10 000; both split shares must be positive.
- **Status integrity:** status fields are typed enums; transitions are checked by
  enum equality and terminal states reject all further transitions.

## Verifying the interface

`contracts/expected-interfaces.json` lists expected public function names and typed
signatures, local status enum/struct types, and event topics/parameters for both
contracts. `contracts/verify-expected-interface.mjs` compares a compiled Wasm
(`contractspecv0` section) or deployed contract interface against that manifest and
exits non-zero on any mismatch (missing/unexpected function, changed input/output
type, changed enum cases/struct fields, or changed event ABI).

### Local Wasm

Preferred release build (uses exact CI-pinned Stellar CLI v30.0.1; `soroban-sdk` v30 requires v30+):

```bash
stellar contract build --locked --manifest-path contracts/Cargo.toml \
  --out-dir contracts/target/deploy
node contracts/verify-expected-interface.mjs --all
```

If only the v26 CLI is available (it cannot parse SDK v30 Wasm specs — it fails with
`xdr value max length exceeded`), compile with Cargo directly by satisfying the SDK
build-script CLI-major check:

```bash
rustup target add wasm32v1-none
STELLAR_CLI_VERSION=30.0.1 cargo build --release --locked \
  --manifest-path contracts/Cargo.toml --target wasm32v1-none
node contracts/verify-expected-interface.mjs --all \
  --wasm-dir contracts/target/wasm32v1-none/release
```

The script parses the Wasm spec section itself, so it does not require the Stellar
CLI for local Wasm checks and can run in CI after the build step. (A direct Cargo
build leaves internal SDK types in the unshaken spec; the script validates the public
functions, expected local types, and events and ignores those internal types.)

Single contract / custom Wasm:

```bash
node contracts/verify-expected-interface.mjs \
  --contract proposal_registry --wasm contracts/target/deploy/proposal_registry.wasm
```

### Deployed contract

Use the pinned `stellar` CLI v30.0.1 (v30+ required; it fetches the deployed Wasm/spec and prints the XDR spec stream that the script decodes):

```bash
node contracts/verify-expected-interface.mjs --contract payment_splitter \
  --network testnet --contract-id "$PAYMENT_SPLITTER_CONTRACT"
node contracts/verify-expected-interface.mjs --contract proposal_registry \
  --network testnet --contract-id "$PROPOSAL_REGISTRY_CONTRACT"
```

CI runs the same local check after the release WASM build:
`node contracts/verify-expected-interface.mjs --all --wasm-dir contracts/target/deploy`.
The manifest currently covers `proposal_registry` and `payment_splitter`; no
`package.json` script is added to avoid workspace merge conflicts.

`contracts/check-deployment.mjs` remains the separate deployed-vs-local check
for all three core contracts plus optional Bóveda via `BOVEDA_CONTRACT_ID`
(alias `BOVEDA_CONTRACT`), honoring `STELLAR_NETWORK`. Its Bóveda comparison
uses the actual build output `aibora_boveda.wasm` (with `boveda.wasm` accepted as
a fallback) and explicitly skips Bóveda when neither env var is set.

## Other contracts (current signatures; not changed by #152)

`AgentRegistry` and `Bóveda` do not expose version/metadata accessors (issue #152
scope is the two contracts above). Current public functions:

- **AgentRegistry** (`contracts/agent_registry`): `__constructor(admin: Address)`,
  `register_agent(owner: Address, agent_id: String, metadata_hash: BytesN<32>) -> String`,
  `verify_agent(agent_id: String) -> bool`,
  `get_agent_by_id(agent_id: String) -> Option<AgentRecord>`,
  `deactivate_agent_by_id(owner: Address, agent_id: String)`,
  `register_agent_profile(agent: Address, name: String, services: Map<AgentService, i128>)`,
  `get_agent(agent: Address) -> Option<Agent>`,
  `update_rates(agent: Address, services: Map<AgentService, i128>)`,
  `record_payment(admin: Address, agent: Address, amount: i128, reference: String, tx_hash: String)`,
  `payment_exists(reference: String) -> bool`,
  `get_payment_by_reference(reference: String) -> Option<PaymentRecord>`,
  `deactivate_agent(agent: Address)`,
  `get_service_price(agent: Address, service: AgentService) -> i128`,
  `get_total_earned(agent: Address) -> i128`.
  `PaymentRecord` is `{ agent: Address, amount: i128, tx_hash: String }` stored
  under `DataKey::PaymentReference(reference)`; `AgentPaid` topics
  `["agent", "paid"]` carry a `vec` data value `{ agent, amount, reference, tx_hash }`.
  `reference` must be unique and 1–128 bytes; `tx_hash` must be exactly 64
  lowercase hex characters; `amount > 0`; only the stored admin may call it and
  the agent must have a legacy address-keyed profile. See
  [AGENT_ACCOUNTING.md](AGENT_ACCOUNTING.md).
- **Bóveda** (`contracts/boveda`): `init(admin: Address, token: Address, code_hash: BytesN<32>, amount: i128)`,
  `claim(recipient: Address, code: Bytes) -> i128`,
  `cancel(admin: Address) -> i128`,
  `extend_ttl_vault(admin: Address)`,
  `balance() -> i128`,
  `is_claimed() -> bool`,
  `vault_amount() -> i128`.
  `claim` requires `code.len() >= MIN_CODE_LEN` (32 bytes; `CodeTooShort` error
  #6), `AlreadyClaimed` (#4), and SHA-256 preimage match (`WrongCode` #5);
  `VaultError` variants are `AlreadyInitialized(1)`, `NotInitialized(2)`,
  `InvalidAmount(3)`, `AlreadyClaimed(4)`, `WrongCode(5)`, `CodeTooShort(6)`.
  No events are emitted.

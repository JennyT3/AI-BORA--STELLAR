# Agent Payment Accounting (AgentRegistry)

`AgentRegistry` records cumulative agent earnings for the legacy address-keyed
agent profiles (`Agent`). Payment accounting is bound to a **unique reference**
and the **Stellar transaction hash** that settled the payment, so each recorded
entry can be cross-checked against Horizon and the contract ledger state.

The registry remains an attestation layer: the registry admin submits payment
records, and the contract enforces authorization, input validation, uniqueness
and overflow-safe accumulation. It cannot inspect Horizon transactions itself.
See [Trust model and limitations](#trust-model-and-limitations).

## Contract ABI (`record_payment`)

Source: `contracts/agent_registry/src/lib.rs`

```rust
pub fn record_payment(
    env: Env,
    admin: Address,
    agent: Address,
    amount: i128,
    reference: String,
    tx_hash: String,
)
```

| Argument | Type | Validation / meaning |
|---|---|---|
| `admin` | `Address` | Must equal the stored `DataKey::Admin` and authorize the call (`require_auth`). Any other address is rejected with `"Only the registry admin can record payments"`. |
| `agent` | `Address` | Must have an existing legacy `Agent` profile (`register_agent_profile` / `DataKey::Agent(agent)`), otherwise the call panics with `"Agent not found"`. Id-keyed `AgentRecord`s are not updated by this function. |
| `amount` | `i128` | Must be `> 0` (`"Amount must be positive"`). Added to `Agent.total_earned` with `checked_add`; overflow panics `"Earnings overflow"`. Amount is in Stellar base units of the profile's unit (USDC base units for this app: 10,000,000 = 1 USDC). |
| `reference` | `String` | Unique payment reference, 1–128 bytes (`"Payment reference must not be empty"` / `"Payment reference too long (max 128 bytes)"`). Reusing a recorded reference is rejected with `"Payment reference already recorded"`. |
| `tx_hash` | `String` | On-chain Stellar transaction hash: exactly 64 lowercase hexadecimal characters `[0-9a-f]` (`"Transaction hash must be 64 lowercase hex characters"`). |

### Storage and state changes

For each successful call the contract:

1. Rejects the call if `DataKey::PaymentReference(reference)` already exists
   (duplicate references never update totals or emit an event).
2. Adds `amount` to `Agent(agent).total_earned` (checked add).
3. Stores `PaymentRecord { agent, amount, tx_hash }` under
   `DataKey::PaymentReference(reference)` in persistent storage with the same
   TTL extension policy as agent profiles.
4. Emits the `AgentPaid` event.

No state is written when validation, authorization, duplicate or overflow
checks fail (Soroban rollback semantics).

### Read-only views

| View | Returns | Purpose |
|---|---|---|
| `payment_exists(reference: String)` | `bool` | True if a payment reference was recorded. |
| `get_payment_by_reference(reference: String)` | `Option<PaymentRecord>` | Returns `{ agent, amount, tx_hash }` for a recorded reference. |
| `get_total_earned(agent: Address)` | `i128` | Cumulative recorded earnings for a legacy profile (`0` if missing). |
| `get_agent(agent: Address)` | `Option<Agent>` | Full legacy profile including `total_earned`. |

## Events

`AgentPaid` (`#[contractevent(topics = ["agent", "paid"], data_format = "vec")]`):

| Field | Type | Notes |
|---|---|---|
| topics | `["agent", "paid"]` | Fixed event topics. |
| `agent` | `Address` | Credited agent profile address. |
| `amount` | `i128` | Amount recorded in this payment. |
| `reference` | `String` | Unique payment reference. |
| `tx_hash` | `String` | 64-character lowercase Stellar transaction hash. |

The event data is a `vec` of those four fields in the order above. Aggregate
`amount` values for an agent across `["agent", "paid"]` events and compare
with `get_total_earned(agent)`.

## Independent verification

### 1. Inspect contract storage

Read the aggregate and individual records from any Soroban RPC / `stellar`
CLI:

```bash
stellar contract invoke --network testnet \
  --id "$AGENT_REGISTRY_CONTRACT" -- get_total_earned --agent <AGENT_ADDRESS>

stellar contract invoke --network testnet \
  --id "$AGENT_REGISTRY_CONTRACT" -- payment_exists --reference "<REFERENCE>"

stellar contract invoke --network testnet \
  --id "$AGENT_REGISTRY_CONTRACT" -- get_payment_by_reference --reference "<REFERENCE>"
```

On mainnet use `--network mainnet` and the deployed mainnet registry ID. For
`testnet`, the deployed testnet registry ID still predates this ABI; rebuild and
redeploy first (see `README.md`).

### 2. Inspect on-chain events / logs

Query the registry contract events through Soroban RPC `getEvents` (or the
contract events tab on Stellar Expert), filtering by contract ID and topic
`["agent", "paid"]`. Decode each event's data vector as
`(agent: Address, amount: i128, reference: String, tx_hash: String)` and check:

- `reference` is unique across the event history (the contract enforces this
  for recorded calls).
- `tx_hash` is 64 lowercase hex characters.
- Sum of `amount` for an agent equals `get_total_earned(agent)` (assuming all
  records were created through this ABI version).

### 3. Verify the transaction hash on Horizon

For each `tx_hash`, look up the transaction on the network that matches
`STELLAR_NETWORK` (testnet vs mainnet):

```bash
curl -fsS "https://horizon-testnet.stellar.org/transactions/<TX_HASH>"   # testnet
curl -fsS "https://horizon.stellar.org/transactions/<TX_HASH>"           # mainnet
```

Also view it at `https://stellar.expert/explorer/<testnet|public>/tx/<TX_HASH>`.
Check that the transaction exists, succeeded (`successful: true`), and that its
ledger/close time, memo, operations, asset, amount and counterparties match the
payment reference and the recorded agent/amount. For an x402/agent payment this
typically includes the Horizon payment operation/memo tying the transaction to
the off-chain invoice or task reference.

### 4. Reconcile off-chain records

Compare the on-chain `PaymentRecord`/`AgentPaid` reference and `tx_hash` with
the backend/Firestore payment or invoice record that produced the reference and
transaction hash. The unique reference prevents double-counting the same
logical payment through `record_payment`.

## Trust model and limitations

- **Admin attestation.** Only the stored registry admin can call
  `record_payment`. The contract validates format, uniqueness (reference only),
  authorization, positive amounts and overflow, but it does **not** verify on
  chain that `tx_hash` exists, succeeded, paid the agent, or matches `amount`.
  A compromised or mistaken admin key can record a fabricated hash, the wrong
  agent/amount, or reuse one real transaction hash under multiple references.
- **`tx_hash` is an independent reference, not a contract-verified proof.**
  Auditors must check the hash on Horizon (section 3) and compare the settled
  amount/recipient/memo with the recorded entry. `tx_hash` uniqueness is not
  enforced by the contract because one Stellar transaction may batch multiple
  logical operations; enforce one-tx-per-reference operationally if required.
- **No admin rotation / no reversal.** `AgentRegistry` has no `set_admin` and no
  function to delete or reverse a recorded payment. Containment for a
  compromised admin key requires deploying a new registry with a fresh admin
  and updating backend/frontend configuration and README IDs.
- **Id-keyed agents are not accounted here.** `record_payment` only updates the
  legacy address-keyed `Agent` profile (`register_agent_profile`); id-keyed
  `AgentRecord`s (`register_agent`) do not track earnings in this contract.
- **ABI change.** The previous 3-argument `record_payment(admin, agent, amount)`
  and 2-field `AgentPaid` event were replaced by the 6-argument ABI and 4-field
  event above. Rebuild/redeploy `AgentRegistry` and update any integration that
  invokes `record_payment` or decodes `AgentPaid` (no backend callers exist in
  this repository at the time of the change).
- **Interface verification.** `contracts/expected-interfaces.json` currently
  covers `ProposalRegistry` and `PaymentSplitter` (#152);
  `contracts/check-deployment.mjs` compares the deployed AgentRegistry interface
  against local `agent_registry.wasm` (with `AGENT_REGISTRY_CONTRACT` set), and
  the contract tests assert the `record_payment`/`AgentPaid` signatures.

# Escrow payments & refunds (PaymentSplitter)

Issue #123 replaces the old direct-to-vendor invoice flow with a contract-escrowed
flow. Client USDC payments now land in the deployed **PaymentSplitter** contract,
not in the vendor account. The vendor key can only trigger the fixed on-chain
split or refund the recorded payer; it cannot redirect escrowed client funds to
an arbitrary address.

## Payment flow

1. **Checkout config** — `GET /api/stellar-pay` requires a valid
   `PAYMENT_SPLITTER_CONTRACT` and `USDC_CONTRACT_ID`. It verifies that:
   - both IDs are valid Soroban contract IDs and `USDC_CONTRACT_ID` is the SAC
     contract derived from `USDC` + `USDC_ISSUER` on testnet;
   - the deployed splitter's `Admin` instance storage equals `VENDOR_PUBLIC` and
     the server `VENDOR_SECRET` matches that public key;
   - the deployed wasm interface exposes the received-deposit split ABI
     (`record_received_and_split`, seven typed inputs, `(i128, i128)` output).
   If any check fails, checkout returns `503` with code `split_unavailable` for
   every invoice, including invoices without a collaborator. The old direct
   vendor bypass no longer exists for new payments.
2. **Client transfer** — `GET /api/stellar-pay` returns the PaymentSplitter
   contract address as `recipient`. Stellar classic payment operations cannot
   target contract (`C...`) addresses and Soroban transactions cannot carry a
   memo, so `front/src/pages/Payment.tsx` builds a Soroban Stellar Asset Contract
   transfer using `TransactionBuilder.addSacTransferOperation(recipient, USDC,
   stroops)`. Freighter signs the transaction and posts the signed XDR to
   `POST /api/stellar-pay`.
3. **Backend verification** — `POST /api/stellar-pay` checks the signed
   transaction before submission:
   - source is `clientAddress`, exactly one `invokeHostFunction` operation, no
     operation-level source override;
   - the invocation targets the configured USDC SAC contract, calls `transfer`,
     and has exactly three arguments: `from = clientAddress`,
     `to = PaymentSplitter contract`, `amount = invoice amount in stroops`;
   - the transaction is signed and expires within five minutes.
   The authenticated invoice/payment-link ownership check binds the transfer to
   the invoice. Because Soroban transactions have no memo field, replay
   protection uses two Firestore claims inside the payment attempt transaction:
   the deterministic invoice claim in `used_memos` and a transaction-hash claim
   in `used_payment_txs/{txHash}`.
4. **Settlement and split** — after Horizon confirms the transaction,
   `settlePayment` marks the invoice `paid`, stores `paymentEscrow: true`,
   `payerAddress`, `splitContractId`, and creates an `invoice_split_jobs/{invoiceId}`
   job containing `payerAddress`. `finishPayment` immediately calls the
   PaymentSplitter function `record_received_and_split` with vendor admin auth:
   - `admin_address = vendor`;
   - `collaborator_address = collaborator destination` when the invoice has a
     collaborator, otherwise `vendor`;
   - `payer_address = clientAddress` stored on-chain.
   For invoices with no collaborator, both recipients are the vendor and the
   default 70/30 split performs two transfers totaling 100% to the vendor.
   If the split call fails or remains pending, the USDC stays in the contract
   and the invoice has `splitStatus: pending` or `failed`; the existing split
   job lease/retry/recovery logic still retries signed envelopes.

Legacy split jobs created before this change (no `payerAddress` on the job) still
use `create_and_execute_split`, and `reconcileLegacySplit` still reconciles
historical `splitAttemptTxHash` records.

## Contract ABI (`contracts/payment_splitter`)

The requested `record_and_execute_received_split` name is 33 characters, which
exceeds Soroban's 32-character contract function name limit. The implemented
ABI names are therefore:

```rust
// Record funds that already arrived in the contract without pulling from admin.
// Returns the payment id. Admin auth required. Payer is stored for refunds.
pub fn record_received_payment(
    env: Env,
    admin: Address,
    id: String,
    total_amount: i128,
    token_contract: Address,
    admin_address: Address,
    collaborator_address: Address,
    payer_address: Address,
) -> String

// Atomic record + distribute using the contract's current default split bps.
pub fn record_received_and_split(
    env: Env,
    admin: Address,
    id: String,
    total_amount: i128,
    token_contract: Address,
    admin_address: Address,
    collaborator_address: Address,
    payer_address: Address,
) -> (i128, i128)
```

Existing functions remain for legacy/admin-funded flows:
`create_payment`, `create_payment_with_bps`, `create_and_execute_split`,
`create_and_execute_with_bps`, `execute_split`, `get_payment`, `get_status`,
`get_payment_status`, `payment_exists`, `extend_payment_ttl`,
`get_payment_history`, `update_split_ratio`, `set_default_split_bps`,
`get_default_split_bps`, `get_split_ratio`, `calculate_split`,
`contract_version`, `contract_info`.

`Payment` and `PaymentRecord` include `payer_address` and store `status` as the
typed `PaymentStatus` enum (`Pending`/`Completed`/`Cancelled`); `get_status`
stays the lowercase-string compatibility accessor while `get_payment_status`
returns the typed enum. `contract_version()`/`contract_info()` return
`ContractMetadata { name: "payment_splitter", version: "1.0.0" }`. The changed
enum storage encoding requires a fresh deployment (legacy `status: String`
records are not reused); see [CONTRACT_INTERFACES.md](CONTRACT_INTERFACES.md).

`cancel_payment(admin, id)` still requires the contract admin and only works on a
pending payment, deleting/reverting nothing else. The full `total_amount` is
transferred to the stored `payer_address` (the client for received escrow
payments; the admin for legacy admin-funded payments). It emits
`PaymentCancelled { id, refund_amount }` and completed/cancelled payments cannot
be cancelled again.

`record_received_payment` / `record_received_and_split` do not transfer tokens
from the admin; the backend attests the Horizon-verified client deposit. They do
not require the contract balance to equal the individual payment amount because
multiple invoices can be escrowed concurrently. Instead the contract tracks a
`PendingTotal` liability and requires the token balance minus recorded pending
liabilities to cover the new deposit, so already-recorded escrow cannot be
consumed by another record/cancel cycle. Duplicate payment IDs, zero or
too-small amounts that produce a zero split share, non-admin callers, and
unfunded received records are rejected. The admin key is still trusted to
attest the invoice/payer mapping of newly arrived deposits; once recorded, the
payer and split recipients are fixed on-chain.

## Refund flow

### API

`POST /api/stellar-pay` with a Firebase ID token for an `admin` session:

```json
{ "action": "refund", "invoiceId": "fat-..." }
```

The handler:

1. Requires verified admin role (`403` otherwise).
2. Returns `200` with `alreadyRefunded: true` if the invoice is already
   `cancelled` + `splitStatus: refunded`.
3. Rejects unpaid invoices, legacy direct-to-vendor payments (no
   `paymentEscrow`/payer), and invoices whose split already succeeded (`409`).
4. Verifies the splitter deployment and reads on-chain status via a simulated
   `get_status(invoiceId)`:
   - `completed` → `409` (split is irreversible);
   - `pending` → calls `cancel_payment(vendor, invoiceId)` signed by
     `VENDOR_SECRET`;
   - `cancelled` → treats as idempotently refunded;
   - missing record (for example the initial split call never landed) → records
     the deposit with `record_received_payment` using the stored payer and then
     calls `cancel_payment`.
5. On success, atomically updates the invoice to `status: "cancelled"`,
   `splitStatus: "refunded"`, `refundTxHash`, and `refundedAt`; deletes the split
   job; marks the payment link `cancelled`; moves a `paid` task back to
   `approved`; and writes an `audit_logs/refund-{invoiceId}` entry.
6. Returns `refundTxHash` and an `explorerUrl`.

Refunds are signed, submitted, and polled through Soroban RPC; the endpoint is
under the existing shared per-user rate limit (`stellar-pay`).

### Eligibility

- Refundable: `status == "paid"`, `paymentEscrow == true`, valid stored payer,
  and on-chain split is still pending (or the split job is failed/unrecorded).
- Not refundable: completed splits, cancelled/non-paid invoices, and legacy
  admin-funded payments.
- Client UI copy on the checkout page notes that payment is escrowed by
  PaymentSplitter and refundable before the split executes.

### Admin UI

Admins (role `admin`) see an **Escrow payments & refunds** card on the admin
dashboard (`front/src/components/admin/EscrowRefunds.tsx`, rendered by
`front/src/pages/admin/Dashboard.tsx`). It lists recent escrow invoices with
payment/split/refund explorer links and shows a **Refund / Cancel** button on
eligible invoices. The button calls `POST /api/stellar-pay` with the admin
Firebase ID token, shows loading/error/success state with the refund transaction
link, and refreshes the list. Sales reps do not see the card.

## Deployment and operations notes

- The currently deployed testnet PaymentSplitter contract must be rebuilt and
  redeployed/upgraded with the new wasm, and `PAYMENT_SPLITTER_CONTRACT` updated
  if the address changes. Until then `/api/stellar-pay` intentionally returns
  `503 split_unavailable` because the deployed ABI lacks
  `record_received_and_split` (checked by `back/api/_lib/splitDeployment.ts`).
- `VENDOR_SECRET` remains required for splitting and refunds, but client funds
  are held by the contract; the vendor cannot move already-recorded pending
  escrow to an arbitrary address. `PendingTotal` solvency accounting prevents
  over-recording, and `cancel_payment` always refunds the on-chain stored payer.
- Split jobs are retried by `reconcileSplit` during payment checks and by the
  scheduled authenticated `GET/POST /api/reconcile-splits` job (Vercel Cron
  every 10 minutes, `CRON_SECRET` or `INTERNAL_API_KEY` auth; see
  [SPLIT_RECONCILIATION_RUNBOOK.md](SPLIT_RECONCILIATION_RUNBOOK.md)). If an
  envelope is uncertain it is persisted and resubmitted only after RPC history
  bounds prove expiry. A split that succeeded on-chain cannot be refunded
  (`409`).
- Firestore rules now treat `paymentEscrow`, `payerAddress`, `paymentLinkId`,
  `refundTxHash`, and `refundedAt` as backend-owned invoice fields and deny
  browser access to `used_payment_txs`.
- Run validation with:
  - `cd contracts && cargo test --locked --workspace` (Rust 1.95.0 + `wasm32v1-none` pinned in `contracts/rust-toolchain.toml`; see [RUST_TOOLCHAIN.md](RUST_TOOLCHAIN.md))
  - `node contracts/verify-expected-interface.mjs --all --wasm-dir contracts/target/deploy` after `stellar contract build --locked --out-dir target/deploy` (checks typed signatures/enums/metadata/events against `contracts/expected-interfaces.json`; see [CONTRACT_INTERFACES.md](CONTRACT_INTERFACES.md))
  - `node contracts/check-deployment.mjs` with the deployed contract IDs (plus `BOVEDA_CONTRACT_ID`/`BOVEDA_CONTRACT` if Bóveda is part of the deployment; Bóveda uses `aibora_boveda.wasm`)
  - `npm --prefix back run lint && npm --prefix back test`
  - `npm --prefix front run lint && npm --prefix front run build`

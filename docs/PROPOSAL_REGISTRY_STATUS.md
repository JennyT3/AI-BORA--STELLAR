# ProposalRegistry status and legacy testnet compatibility (#170)

## Summary

The deployed testnet `ProposalRegistry`
(`CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5`) predates the current
source ABI. The backend now writes to it through an **explicit legacy
compatibility path on testnet** so proposal anchoring works against the
currently deployed contract without redeploying or changing secrets. Mainnet
never falls back to the legacy testnet contract.

The current source `ProposalRegistry` (admin-authenticated, constrained
`ProposalStatus` enum, metadata) is still **not deployed**. Redeploying it
remains recommended/required before mainnet and for admin-gated, unique
on-chain writes; until then testnet anchoring uses legacy compatibility and is
clearly logged.

Related: [Architecture](ARCHITECTURE.md) · [Contract interfaces](CONTRACT_INTERFACES.md) ·
[Mainnet checklist](MAINNET_CHECKLIST.md) · [../README.md](../README.md)

## Legacy deployed interface evidence (2026-12-18)

Command:

```bash
stellar contract info interface --network testnet \
  --contract-id CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5 \
  --output json
```

Returned the following legacy interface (metadata: Rust 1.94.1, Soroban SDK
25.3.1, 4,117-byte Wasm):

- `init() -> ()`
- `store_proposal(id: string, client_email: string, pdf_hash: BytesN<32>, amount: i128) -> string`
- `get_proposal(id: string) -> Option<Proposal>`
- `update_status(id: string, new_status: string) -> ()`
- `get_payment_recipients(proposal_id: string) -> Vec<PaymentRecipient>`
- `set_payment_recipients(proposal_id: string, recipients: Vec<PaymentRecipient>) -> ()`
- `Proposal { amount: i128, client_email: string, created_at: u64, id: string, pdf_hash: BytesN<32>, status: string }`

Key differences from the current source ABI:

- `store_proposal` has **4 arguments** (no `admin`/`Address` argument) and
  **returns a `String`**; the current ABI has 5 arguments
  (`admin, id, client_ref, pdf_hash, amount`) and no return value.
- `Proposal` stores `client_email` and a plain string `status`; the current ABI
  stores `client_ref` and the constrained `ProposalStatus` enum.
- `update_status` takes `(id, new_status)` with no admin argument.
- There is no `__constructor`, `contract_version`, `contract_info`, or
  `ProposalStatusEvent`.

A read-only `simulateTransaction` probe from an unrelated funded testnet account
called `store_proposal(sim-probe-only-do-not-submit, hashed-client-ref,
bytes32(0xab...), 12_500_000)` and returned:

- simulation success with `result.auth = []` (zero auth entries)
- return value equal to the supplied id string

No transaction was submitted. This confirms the legacy `store_proposal` is
callable by the server signer without an admin parameter; in fact the interface
exposes no admin auth at all. `get_proposal` on a nonexistent ID simulated
successfully returning `void` (`None`). Historical `CONTRACT.md` from the
repository also documented the deployed 4-arg ABI and `init()`.

## Backend behavior

`back/api/_lib/proposalContract.ts` exposes `resolveProposalRegistry(env)`:

| Network / env | Write target | Operation | Logs |
|---|---|---|---|
| Testnet, `PROPOSAL_REGISTRY_CONTRACT` set to a non-legacy ID | configured current registry | current 5-arg `store_proposal(admin, id, client_ref, pdf_hash, amount)` | unchanged; no legacy warning |
| Testnet, `PROPOSAL_REGISTRY_CONTRACT` unset or equal to legacy ID | legacy testnet registry `CBUTZ...` | legacy 4-arg `store_proposal(id, hashed_client_ref, pdf_hash, amount)` | `[AnchorProposal]` / `[SignAndSubmit]` warning saying legacy testnet registry is used and `PROPOSAL_REGISTRY_CONTRACT` is unset/legacy |
| Mainnet, non-legacy `PROPOSAL_REGISTRY_CONTRACT` set | configured current registry | current 5-arg operation | none |
| Mainnet, unset or legacy ID | **unavailable — no fallback** | none | HTTP 503 `{ "code": "proposal_registry_unavailable", ... }` |

- `anchor-proposal` and `sign-and-submit` both use
  `storeProposalOperationForRegistry` so the selected ABI matches the resolved
  contract.
- `verify-proposal` reads the configured current registry (if any) **and** the
  legacy testnet registry on testnet (`readableProposalRegistries`); mainnet
  reads only a configured non-legacy registry and returns 503
  `proposal_registry_unavailable` if none is available.
- `readProposalHash` decodes `Option<Proposal>` wrapped responses (the SDK
  decodes `Some(proposal)` as a one-element array), struct/map and tuple
  fallbacks, legacy plain-string status, and the current enum status
  (`["Pending"]`), normalizing both to lowercase API status.
- The legacy call's second argument is named `client_email`, but the backend
  passes `sha256("aibora/proposal-client-ref/v1:<proposalId>")` — the same
  opaque 64-hex reference used by the current contract. **No client email or
  personal data is sent on-chain or stored in that slot.**

## Security and limitations

- **No PII on-chain:** proposal IDs are hashed into `client_ref`; the legacy
  `client_email` slot receives that opaque hash, never the client's email.
- **Legacy contract is permissionless:** the deployed interface has no admin
  argument and simulation recorded zero auth requirements. Anyone can call
  legacy `store_proposal` for an ID/hash if it accepts writes. Backend
  `anchor-proposal`/`sign-and-submit` still require a privileged Firebase
  role or `INTERNAL_API_KEY`, rate limits, and verify `pdfHash`/amount against
  Firestore before signing; verification requires the chain hash to match the
  Firestore proposal. Treat legacy testnet entries as a best-effort anchor, not
  an admin-authenticated attestation.
- **Redeploy the current ABI:** adds admin auth, unique proposal IDs, constrained
  `ProposalStatus` enum transitions, and `contract_version`/`contract_info`
  metadata. Deploy it and set `PROPOSAL_REGISTRY_CONTRACT` to the new ID to stop
  using legacy compatibility on testnet and to satisfy mainnet requirements.
  This fresh current-ABI redeploy is still **pending** and required for
  admin-gated, unique on-chain writes and mainnet; the legacy fallback remains
  best-effort only and does not remove the open-write risk on the legacy
  testnet contract.
- **Mainnet:** legacy fallback is disabled; mainnet requires a deployed current
  registry ID and `validateStellarNetworkConfig()` still requires all mainnet
  contract IDs/keys. No mainnet contract is currently deployed.
- **Redeploy caveat:** the current source `ProposalRegistry` has not been
  deployed with the enum storage layout. Do not reuse old persistent proposal
  records with the current Wasm; deploy a fresh contract and update backend
  `PROPOSAL_REGISTRY_CONTRACT`, frontend `VITE_PROPOSAL_REGISTRY_CONTRACT`
  (or `front/src/config/contracts.ts` default), and README IDs after deployment.

## Tests

- `back/test-proposal-contract.test.mts`: legacy 4-arg op XDR args (hashed
  client ref, no email/admin), current 5-arg op unchanged, testnet fallback vs
  configured current registry, mainnet no-fallback, `Option`-wrapped legacy
  string/enum/tuple hash decoding.
- `back/test-proposal-handlers.test.mts`: `anchor-proposal` legacy fallback
  with hashed ref and warning log, configured current path, mainnet 503
  `proposal_registry_unavailable`, `verify-proposal` legacy and current enum
  reads.

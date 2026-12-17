# Deploy the contracts to Stellar testnet

These steps create fresh instances of `ProposalRegistry`, `PaymentSplitter`, and `AgentRegistry`. Each constructor records an admin. For `ProposalRegistry`, use the public key for `STELLAR_ADMIN_SECRET`, or the vendor's public key when the API uses `VENDOR_SECRET` as its proposal signer. Use the public key for `VENDOR_SECRET` for `PaymentSplitter`. Choose the authorized settlement recorder for `AgentRegistry`. A separate testnet identity can fund the deployments. [Stellar CLI manual](https://developers.stellar.org/docs/tools/cli/stellar-cli)

## Build and test

Install the Stellar CLI, then run these commands from the repo root. The checker uses the artifacts from this build. [Stellar CLI installation](https://developers.stellar.org/docs/tools/cli/install-cli)

```sh
rustup target add wasm32v1-none
cargo test --locked --workspace --manifest-path contracts/Cargo.toml
stellar contract build --locked --manifest-path contracts/Cargo.toml --out-dir contracts/target/deploy
```

## Deploy and capture the contract IDs

Set `DEPLOYER` to a funded Stellar CLI testnet identity, `PROPOSAL_ADMIN_PUBLIC` and `VENDOR_PUBLIC` to the respective backend signers, and `AGENT_ADMIN_PUBLIC` to the registry admin's public key. The commands sign and submit testnet deployment transactions and print their new contract IDs.

```sh
PROPOSAL_REGISTRY_CONTRACT=$(stellar contract deploy --network testnet \
  --source "$DEPLOYER" --wasm contracts/target/deploy/proposal_registry.wasm \
  -- --admin "$PROPOSAL_ADMIN_PUBLIC")
PAYMENT_SPLITTER_CONTRACT=$(stellar contract deploy --network testnet \
  --source "$DEPLOYER" --wasm contracts/target/deploy/payment_splitter.wasm \
  -- --admin "$VENDOR_PUBLIC")
AGENT_REGISTRY_CONTRACT=$(stellar contract deploy --network testnet \
  --source "$DEPLOYER" --wasm contracts/target/deploy/agent_registry.wasm \
  -- --admin "$AGENT_ADMIN_PUBLIC")
export PROPOSAL_REGISTRY_CONTRACT PAYMENT_SPLITTER_CONTRACT AGENT_REGISTRY_CONTRACT
node contracts/check-deployment.mjs
```

The check reads the testnet interface for each ID and compares its functions, argument and return types, storage types, and events with the local Wasm interface. Treat a missing ID, network error, or mismatch as a failed check.

## Configure and verify

1. Set the verified contract IDs in the backend testnet environment. Set `USDC_CONTRACT_ID` to the Stellar Asset Contract for the configured testnet USDC issuer. The signing account and recipients need the trustlines required to hold the asset.
2. Set the frontend contract configuration to the same three IDs. Update the contract addresses in the README and review `front/src/config/contracts.ts`, `front/.env.example`, and `back/.env.example` for any references to the previous deployment.
3. Confirm the API can anchor a fixture proposal, then verify the returned transaction and document hash on the public verification page. The proposal stores an opaque per-proposal reference.
4. Pay a new testnet invoice. Confirm the split result includes a transaction hash and the collaborator receives the expected 30% of the invoice amount. `create_and_execute_split` records the payment and distributes its shares within one contract invocation.
5. Keep the old contract IDs and transaction hashes available for historical lookup. The new instances start with no records, so reconcile prior invoices and retain old transaction receipts before switching the application configuration.

Before checkout opens for an invoice with a collaborator, the API verifies the vendor signer, the deployed USDC Stellar Asset Contract for the configured issuer, and the splitter's admin and atomic split signature. A missing or incompatible deployment makes that checkout temporarily unavailable. The check uses read-only RPC calls and a short cache. Invoices without a collaborator and status checks for existing payments use their usual paths. [Stellar RPC ledger reads](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getLedgerEntries)

## Recover a pending split

A confirmed deposit remains paid while the collaborator split is pending. Settlement records the payout parameters in the backend-only `invoice_split_jobs` collection. The checkout's status check can resume a job whose worker was interrupted. A worker saves the signed split envelope before submitting it to Stellar RPC, so a later check can reuse the exact transaction and keep the original vendor, token, splitter, and collaborator.

If a signed attempt expires, the API only prepares a replacement when Stellar RPC still covers the entire ledger window where that attempt could have executed. With shorter history, the invoice keeps the original split attempt for review. The status check never submits another invoice deposit. [Stellar RPC transaction history](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getTransaction)

For a legacy paid invoice without a split job, confirm the deposit using `paymentTxHash`. Check any recorded `splitAttemptTxHash` on Stellar RPC and read `get_payment(invoiceId)` on the deployment recorded for that payment. If the hash is missing or falls outside RPC history, check the vendor's transaction history and the original deployment before arranging a payout.

Proposal, payment, and agent records use per-record persistent storage. Monitor the TTL of the contract instance, Wasm, and records. The admin can refresh a specific proposal or payment with `extend_proposal_ttl(admin, id)` or `extend_payment_ttl(admin, id)`. [Stellar contract storage TTL](https://developers.stellar.org/docs/learn/fundamentals/contract-development/storage/state-archival)

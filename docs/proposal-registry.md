# ProposalRegistry

ProposalRegistry anchors the SHA-256 hash of a proposal PDF. The API derives an opaque reference for each proposal and stores contact details in Firestore.

| Function | Purpose |
| --- | --- |
| `__constructor(admin)` | Record the authorized admin for the lifetime of the contract instance |
| `store_proposal(admin, id, client_ref, pdf_hash, amount)` | Record a new proposal and emit a `proposal/stored` event |
| `get_proposal(id)` | Read the proposal record |
| `update_status(admin, id, new_status)` | Apply a valid status transition and emit a `proposal/status` event |
| `verify_hash(id, expected_hash)` | Compare an expected hash with the stored hash |
| `extend_proposal_ttl(admin, id)` | Refresh the lifetime of one proposal record |

The backend looks up a document hash in Firestore and checks matching proposal IDs against the configured registry. It can also read the [legacy testnet ProposalRegistry](https://stellar.expert/explorer/testnet/contract/CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5) for existing anchors. Anchoring requires the redeployed registry.

See [Deploy the contracts to Stellar testnet](deploy-contracts.md) for build, configuration, and verification steps.

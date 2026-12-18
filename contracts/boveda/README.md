# Bóveda

Soroban contract that locks 5,555 XLM (native SAC) and releases the full amount, once,
to whoever submits the high-entropy claim voucher whose SHA-256 matches the stored hash.

- Last deployed testnet contract (**legacy**): [CCQPCPWS2QY33QC62XFLIX66ZB24SYG6CQZGDRGDOMNDLRPSBSQOWWKV](https://stellar.expert/explorer/testnet/contract/CCQPCPWS2QY33QC62XFLIX66ZB24SYG6CQZGDRGDOMNDLRPSBSQOWWKV) — this predates the current hardened source (≥32-byte voucher preimage + off-chain scrypt verification) and must not be used for new funds. Mainnet is not deployed; deploy and initialize a fresh hardened vault, then update `front/src/config/boveda.ts` / `VITE_BOVEDA_CONTRACT` and backend `BOVEDA_CONTRACT_ID` for verification.
- Methods: `init`, `claim(recipient, voucher)`, `cancel(admin)`, `extend_ttl_vault(admin)`, `balance`, `is_claimed`, `vault_amount`
- Errors: `#1` already initialized, `#2` not initialized, `#3` invalid amount, `#4` already claimed, `#5` wrong code, `#6` code too short (< 32 bytes)
- Deployment status/verification: [docs/BOVEDA_DEPLOYMENT.md](../../docs/BOVEDA_DEPLOYMENT.md) (`contracts/check-deployment.mjs` validates Bóveda when `BOVEDA_CONTRACT_ID` or `BOVEDA_CONTRACT` is set; when unset it explicitly skips Bóveda without failing core checks).

## Security model

The contract only ever stores `sha256(voucher)` and requires `voucher` to be at least
`MIN_CODE_LEN = 32` bytes (error `#6` otherwise). `voucher` must be a CSPRNG-generated
secret (e.g. 32 random bytes encoded as 43 base64url characters), never a low-entropy
human access code.

- Low-entropy human access codes are **never submitted on-chain**. The `/api/boveda-claim`
  backend endpoint verifies the code against a memory-hard scrypt hash stored in server
  environment variables (behind per-IP in-memory + persistent Firestore rate limits and
  audit logging), then returns the high-entropy voucher.
- Because the public on-chain hash is of a 256-bit random secret, offline brute force is
  infeasible even though the ledger state is public.
- The frontend (`/boveda`) exchanges the user's code for the voucher server-side and calls
  `claim(recipient, voucher_bytes)` with the voucher; the human code never leaves the API
  request and is never placed on-chain.

## Migration from legacy low-entropy vaults

Deployments initialized with the old 16-byte minimum and a human code hash remain legacy
and are still exposed to offline brute force while funded. Migrate by cancelling the old
vault with `cancel(admin)` to recover funds, deploying/initializing a fresh hardened vault
with `sha256(voucher)` from `scripts/boveda-setup.mjs`, and updating the configured contract
ID (`front/src/config/boveda.ts` / `VITE_BOVEDA_CONTRACT` and backend `BOVEDA_CONTRACT_ID`).
See [docs/BOVEDA_MIGRATION.md](../../docs/BOVEDA_MIGRATION.md) and
[docs/BOVEDA_DEPLOYMENT.md](../../docs/BOVEDA_DEPLOYMENT.md) for the full runbook and
verification commands.

```bash
cd contracts/boveda
cargo test
stellar contract build
```

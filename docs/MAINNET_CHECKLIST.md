# AI BORA — Mainnet Deployment Checklist (#131 / #125)

> **CURRENT STATUS: NOT PERFORMED — MAINNET DEPLOYMENT IS BLOCKED.**
> No AI BORA contracts are deployed on Stellar mainnet yet. The contract addresses in `README.md` are **testnet** and predate the current source ABI. The hardening/code changes for **#120–#129, #139, #143, #145–#154** and technical fixes **#166–#189** (plus #53) are merged in the working tree, but mainnet deployment remains blocked on:
> 1. rebuilding/redeploying the release contracts with the current ABIs (`PaymentSplitter(admin, split_bps)` with `PaymentStatus` enum + received-payment/refund functions + `contract_version`/`contract_info`; `ProposalRegistry` with `ProposalStatus` enum + metadata; `AgentRegistry` id-based API + `record_payment(admin, agent, amount, reference, tx_hash)` with unique-reference storage/views/`AgentPaid`; `Bóveda` v2 ≥32-byte voucher/off-chain scrypt flow, build output `aibora_boveda.wasm`, funded/deployed if in scope) and verifying interfaces (`verify-expected-interface.mjs` + `check-deployment.mjs`); testnet legacy ProposalRegistry compatibility (#170) is permissionless/open-write, best-effort, and **disabled on mainnet**;
> 2. provisioning and funding a **mainnet deployer wallet** with mainnet XLM, plus dedicated mainnet vendor/admin keypairs;
> 3. confirmation of Circle’s official mainnet USDC issuer/SAC and mainnet Horizon/Soroban RPC configuration (validated overrides only);
> 4. configuring and verifying production env (incl. `CRON_SECRET`/`INTERNAL_API_KEY`, `ALLOW_MAINNET_SIGNING` opt-in decision, optional `SPLIT_*` thresholds/webhook, optional server-only `LLM_*`/`OPENAI_API_KEY` decision, Firestore project-level index deploy/TTL policies), monitoring/alerts (incl. reconcile/signing audit and API header/Firestore config checks), Vercel deploy secrets (`VERCEL_TOKEN`/`VERCEL_ORG_ID`/`VERCEL_FRONT_PROJECT_ID`/`VERCEL_BACK_PROJECT_ID` are missing — #167), and completing Jenny’s security review;
> 5. external verification of CI workflows and a successful real mainnet end-to-end payment; manual browser smoke (#137), external user testing (#183), social submissions (#155–#159), Stellar Passport (#165), demo video (#130), and internal `docs/MILESTONES.md` publication decision remain pending.
>
> Do not check the boxes below until the corresponding action has actually been executed and verified on mainnet. Record transaction hashes, addresses, operators, and dates as evidence.

Related: [Architecture](ARCHITECTURE.md) · [Threat model](THREAT_MODEL.md) · [Contract interfaces](CONTRACT_INTERFACES.md) · [ProposalRegistry status](PROPOSAL_REGISTRY_STATUS.md) · [LLM generation](LLM_GENERATION.md) · [Firestore operations](FIRESTORE_OPERATIONS.md) · [Business model](BUSINESS_MODEL.md) · [Repo hygiene](REPO_HYGIENE.md) · [Secret history audit](SECRET_HISTORY_AUDIT.md) · [Network config](NETWORK_CONFIG.md) · [Escrow/refund](ESCROW_REFUND.md) · [Exchange rate](EXCHANGE_RATE.md) · [Bóveda deployment](BOVEDA_DEPLOYMENT.md) · [Bóveda migration](BOVEDA_MIGRATION.md) · [CI deploy](CI_DEPLOY.md) · [Milestones](MILESTONES.md) · [Roadmap](ROADMAP.md) · [Release checklist](RELEASE_CHECKLIST.md) · [Rust toolchain](RUST_TOOLCHAIN.md) · [../README.md](../README.md) · issues **#131**, **#125**, **#120**, **#121**, **#167**, **#170**, **#171**, **#172**

## 1. Prerequisites (code, security, and environment gates)

### 1.1 Code and security gates

- [ ] **#125/#148 — single network switch + validated overrides verified for production.**
  - `STELLAR_NETWORK` (backend/AI) and `VITE_STELLAR_NETWORK` (frontend, fallback `STELLAR_NETWORK` build define) accept only `testnet` (default) or `mainnet`; invalid values fail fast. See [NETWORK_CONFIG.md](NETWORK_CONFIG.md).
  - Backend `back/api/_lib/stellarNetwork.ts` drives Horizon `https://horizon.stellar.org`, Soroban RPC `https://soroban.stellar.org`, passphrase `Public Global Stellar Network ; September 2015`, mainnet explorer (`https://stellar.expert/explorer/public`), and mainnet default USDC issuer on mainnet; no production code path falls back to testnet on mainnet.
  - Optional `STELLAR_HORIZON_URL`, `STELLAR_SOROBAN_RPC_URL`, `STELLAR_EXPLORER_BASE`, `STELLAR_NETWORK_PASSPHRASE` overrides are validated (http(s), no embedded credentials, must match/not point at the opposite network); `USDC_ISSUER` and contract IDs are validated; `validateStellarNetworkConfig()` requires all four backend contracts (`PROPOSAL_REGISTRY_CONTRACT`, `PAYMENT_SPLITTER_CONTRACT`, `USDC_CONTRACT_ID`, `AGENT_REGISTRY_CONTRACT`) and matching `VENDOR_PUBLIC`/`VENDOR_SECRET` + `STELLAR_ADMIN_PUBLIC`/`STELLAR_ADMIN_SECRET` keypairs on mainnet before any RPC/Horizon call.
  - Frontend `front/src/config/network.ts` + `contracts.ts` + `boveda.ts`: when `VITE_STELLAR_NETWORK=mainnet`, **`VITE_PROPOSAL_REGISTRY_CONTRACT`, `VITE_AGENT_REGISTRY_CONTRACT`, `VITE_PAYMENT_SPLITTER_CONTRACT`, and `VITE_BOVEDA_CONTRACT` are required and validated as `C...` contract IDs**; the build throws a descriptive error if missing/invalid (no silent testnet fallback). `VITE_USDC_ISSUER` is optional (mainnet Circle default); set `VITE_VENDOR_PUBLIC` explicitly.
  - Friendbot calls go through `assertTestnet()` / `getFriendbotUrl()` and throw before any network call on mainnet (backend, frontend demo, `ai/agent.ts`). The browser `/agent-x402-demo` is testnet-only and fails cleanly on mainnet.
  - Verify production env/build wiring in Vercel (testnet vs mainnet build env separated); re-check exact env names in code/docs if changed.
- [ ] **#121 — `set-admin-claim` hardened and verified.**
  - Implemented: requires BOTH `INTERNAL_API_KEY` (`x-api-key`) AND a valid Firebase ID token whose server-assigned role is already `admin`; 3 requests/hour/IP using in-memory + shared Firestore limiters; every call (success/failure) written to Firestore `audit_logs`; blocks self-demotion; `force:true` required for role conflict; disabled `503` if key unset. First admin is a documented one-time server-side CLI call: `node back/scripts/bootstrap-admin.mjs <email|--uid>` ([ADMIN_BOOTSTRAP.md](ADMIN_BOOTSTRAP.md)); no open bootstrap endpoint. Verify bootstrap and role assignment against production Firebase before launch; review `audit_logs`. See [THREAT_MODEL.md](THREAT_MODEL.md) T2/T3.
- [ ] **#120 — configurable split ratio deployed with new constructor.**
  - Implemented in source: `PaymentSplitter.__constructor(env, admin, split_bps)` (validate 1..9999; deploy with approved bps, e.g. `7000`), `Payment.split_bps` captured per payment (`PaymentRecord` includes it), `create_payment_with_bps`, `create_and_execute_with_bps`, `update_split_ratio(admin, company_bps, collaborator_bps)` (sum 10000), `set_default_split_bps(admin, bps)`, `get_default_split_bps`, `get_split_ratio`, updated `calculate_split(total, split_bps)`; updates affect future payments only. Tests verify bps=7000 reproduces old behavior and ratio-update-next-payment-only. Note production checkout uses the deployed default and the backend split reconciliation response reports 70/30; there is no admin UI/route to change bps yet.
- [ ] **Remaining audit/hardening items closed/verified for production** (implemented in source; verify deployment/ops evidence):
  - #122 Firestore `salesRep` scoping + invoice update restrictions; #126 commission writes admin-only with paid approval metadata; emulator tests in CI.
  - #123 client USDC escrow via SAC transfer to `PaymentSplitter` + `record_received_and_split` + admin refund API/UI calling `cancel_payment` refunding stored payer; deployment must use current ABI incl. enum status/metadata ([ESCROW_REFUND.md](ESCROW_REFUND.md), [CONTRACT_INTERFACES.md](CONTRACT_INTERFACES.md)).
  - #124 EUR→USDC conversion via `/api/exchange-rate` (Coinbase spot, stored `amountEUR`/`amountUSDC`/`exchangeRate`/`rateTimestamp`/`rateSource`, live 2% drift check at checkout/payment, both amounts UI, legacy USD 1:1) ([EXCHANGE_RATE.md](EXCHANGE_RATE.md)).
  - #127 magic-link token in URL fragment with 5-minute TTL, single-use/401, legacy path removed ([MAGIC_LINK_AUDIT.md](MAGIC_LINK_AUDIT.md)); historical logs/analytics audit manual.
  - #128 Bóveda off-chain scrypt verification/rate-limit/audit + high-entropy voucher (`≥32` bytes contract preimage) + legacy vault migration/redeploy ([BOVEDA_MIGRATION.md](BOVEDA_MIGRATION.md)); last deployed testnet Bóveda `CCQPCPWS2QY33QC62XFLIX66ZB24SYG6CQZGDRGDOMNDLRPSBSQOWWKV` is legacy and a fresh hardened deployment is required (`aibora_boveda.wasm` build output). Bóveda deployment status, ID locations (`front/src/config/boveda.ts`/`VITE_BOVEDA_CONTRACT`, backend `BOVEDA_CONTRACT_ID`/alias `BOVEDA_CONTRACT`), and verification behavior are in [BOVEDA_DEPLOYMENT.md](BOVEDA_DEPLOYMENT.md).
  - #129 pinned Vercel CLI `69.5.0` + credential preflight + post-deploy smoke tests ([CI_DEPLOY.md](CI_DEPLOY.md)); configure GitHub repo secrets and verify workflow on `main`.
  - #139/#143 x402 provider + browser exchange log/content + CLI implemented ([X402_PROTOCOL.md](X402_PROTOCOL.md)); manual browser/CLI verification still pending.
  - #145/#146 single production CSP in `front/vercel.json` (no meta tag/`unsafe-eval`, exact origins incl. `https://sdk.api.pollar.xyz`, [CSP.md](CSP.md)) + Freighter disconnect/no-reload, focus re-read, network mismatch, XLM balance/unavailable states; deployed preview/browser checks pending.
  - #147 Firestore schema validation for `stellar_wallets`, `payments`, `delegation_requests` (owner binding, immutable fields, status transitions, bounded lists); 59 emulator tests / 5 suites.
  - #149/#151/#166/#188 pinned Rust 1.95.0/`wasm32v1-none`, `soroban-sdk = "=30.0.0"` + checksum-verified exact Stellar CLI 30.0.1, CI release WASM build + `node contracts/verify-expected-interface.mjs --all --wasm-dir contracts/target/deploy`; `check-deployment.mjs` optional Bóveda via `BOVEDA_CONTRACT_ID`/alias and `aibora_boveda.wasm`; exact Node 22.12.0 and `@stellar/stellar-sdk` 17.4.0 pins (#168/#169, [REPO_HYGIENE.md](REPO_HYGIENE.md)); [RUST_TOOLCHAIN.md](RUST_TOOLCHAIN.md), [CONTRACT_INTERFACES.md](CONTRACT_INTERFACES.md).
  - #150 hardened `/api/sign-and-submit` (mainnet opt-in `ALLOW_MAINNET_SIGNING`, local+shared 20/min, sanitized audit logs, no client XDR; [SIGNING_ENDPOINT.md](SIGNING_ENDPOINT.md)) + scheduled `/api/reconcile-splits` cron every 10 min (`CRON_SECRET`/`INTERNAL_API_KEY`, metrics/alerts/webhook, guarded failed retry; [SPLIT_RECONCILIATION_RUNBOOK.md](SPLIT_RECONCILIATION_RUNBOOK.md)).
  - #152 constrained `ProposalStatus`/`PaymentStatus` enums + strict `update_status`, compatibility `get_status`, typed getters, `ProposalStatusEvent` wire-compatible rename, `contract_version`/`contract_info` metadata; fresh redeploy required. #170 testnet legacy 4-arg ProposalRegistry fallback works for testnet only with hashed client ref (permissionless/open-write legacy, best-effort); mainnet fallback disabled (`503 proposal_registry_unavailable`) — current-ABI redeploy mandatory ([PROPOSAL_REGISTRY_STATUS.md](PROPOSAL_REGISTRY_STATUS.md)).
  - #153 AgentRegistry `record_payment(admin, agent, amount, reference, tx_hash)` unique reference + 64-hex tx hash, `PaymentRecord`/views/`AgentPaid` fields; redeploy AgentRegistry; [AGENT_ACCOUNTING.md](AGENT_ACCOUNTING.md).
  - #166–#189/#53 technical fixes merged: exact toolchain/dependency pins; repo hygiene (#179/#180/#185, [REPO_HYGIENE.md](REPO_HYGIENE.md)); secret-history audit (historical `f8674ef` placeholder non-credential, `.gitleaksignore` fingerprint, no rewrite/rotation required unless real; #177, [SECRET_HISTORY_AUDIT.md](SECRET_HISTORY_AUDIT.md)); API security headers (`back/vercel.json` + shared `security.ts`, CORS preserved; #178, [CSP.md](CSP.md#api-security-headers-178)); Firestore 14 indexes + TTL docs/CI config validation (`used_memos`/`used_payment_txs` deliberately no TTL; #186, [FIRESTORE_OPERATIONS.md](FIRESTORE_OPERATIONS.md)); cancelable 30 s agent demo (#181); landing honesty/unified Horizon metrics “Unique paying wallets”/header badge/English Bóveda legacy v1 claimed notice (#162/#171–#175/#187/#189); modal accessibility/responsive admin 375/800/1280 (#53/#184); optional x402 OpenAI-compatible LLM with deterministic fallback, static prompts only when key set, generatedBy metadata (#176, [LLM_GENERATION.md](LLM_GENERATION.md)); planned pre-revenue business model note/doc (#187, [BUSINESS_MODEL.md](BUSINESS_MODEL.md)).
  - No Critical/High issue may remain open/unaccepted in writing by Jenny; document risk acceptance for any residual (e.g., admin key attestation T25, monitoring not yet configured, AgentRegistry tx-hash admin attestation T33, legacy testnet ProposalRegistry open-write T40, optional LLM provider cost T41, external release tasks T44).
- [ ] **Contract release build verified.**
  - Rust toolchain and target are pinned in `contracts/rust-toolchain.toml` (Rust **1.95.0**, `wasm32v1-none`; `wasm32-unknown-unknown` is rejected by `soroban-sdk` v30); Stellar CLI **30.0.1** is the exact CI pin with SHA-256 verification (v30+ is required for WASM builds). See [RUST_TOOLCHAIN.md](RUST_TOOLCHAIN.md).
  - `(cd contracts && cargo test --locked --workspace)` passes (currently **65 tests**: 29 `payment_splitter`, 18 `agent_registry`, 9 `boveda`, 9 `proposal_registry`; re-run on release commit with the pinned toolchain).
  - `(cd contracts && stellar contract build --locked --out-dir target/deploy)` succeeds with `overflow-checks = true`, optimization, reproducible lockfile (verified locally with exact Stellar CLI 30.0.1 + Rust 1.95.0 / `wasm32v1-none`); inspect generated WASM hashes and record them (`contracts/target/deploy/payment_splitter.wasm`, `proposal_registry.wasm`, `agent_registry.wasm`, and Bóveda `aibora_boveda.wasm`).
  - `node contracts/verify-expected-interface.mjs --all --wasm-dir contracts/target/deploy` passes against the release Wasm (verified locally; CI runs this after the release build); verifies ProposalRegistry/PaymentSplitter functions, typed inputs/outputs, status enums/structs, metadata, and events against `contracts/expected-interfaces.json`.
  - `node contracts/check-deployment.mjs` honors `STELLAR_NETWORK=mainnet`, validates configured contract IDs (`^C[A-Z2-7]{55}$`), and compares local WASM interfaces for the three core contracts plus optional Bóveda via `BOVEDA_CONTRACT_ID` (alias `BOVEDA_CONTRACT`, conflicting values fail) using `aibora_boveda.wasm` (fallback `boveda.wasm`). Confirm it passes on mainnet after deployment; if Bóveda is not part of the active deployment, leave both env vars unset and the script explicitly reports Bóveda verification skipped without failing core checks, or run the explicit `stellar contract info interface` checks in section 2. Missing WASM, invalid IDs, schema/interface mismatches, or network lookup failures exit non-zero.
- [ ] **CI green on the release commit** — gitleaks, front lint/build, back lint + unit/stellar/local tests, `node scripts/validate-firestore-config.mjs` (14 composite indexes) + Firestore emulator rules tests, AI lint, contract tests + pinned release WASM build + expected-interface check; commit-quality workflow; Vercel CLI pinned and GitHub secrets configured (#129/#167). Note local verified counts: contracts **65** (29/18/9/9), backend **53 unit + 74 stellar + 6 local = 133**, emulator **59 tests / 5 suites**; re-run in CI (Vercel deploy secrets still missing, #167).
- [ ] **Security review sign-off by Jenny** on this checklist, [THREAT_MODEL.md](THREAT_MODEL.md), and [ARCHITECTURE.md](ARCHITECTURE.md) completed (pending).

### 1.2 Mainnet keys, wallets, and protocol values

- [ ] **Mainnet deployer wallet funded** with enough mainnet XLM to deploy contracts (3 core + optional Bóveda) and pay Soroban resource/upload fees, plus buffer. Preferred hardware wallet/multisig, not in repo/frontend; record public key only.
- [ ] **Mainnet vendor/admin keypair** generated (`VENDOR_SECRET`/`VENDOR_PUBLIC`) and funded with mainnet XLM for fees; vendor account has the correct mainnet USDC trustline/config. Keep secret in a secrets manager/Vercel server env only. Vendor is deployed `PaymentSplitter` admin and signs `record_received_and_split`/`record_received_payment`/`cancel_payment`; client escrow stays in the contract, not this account.
- [ ] **Mainnet proposal/agent admin keys** generated as needed (`STELLAR_ADMIN_SECRET`/`STELLAR_ADMIN_PUBLIC` for proposal anchoring; `AGENT_ADMIN_PUBLIC`/key for AgentRegistry admin). Prefer separation of duties (distinct keys from deployer/vendor); never commit seeds.
- [ ] **Mainnet Bóveda setup (if deploying Bóveda):** run `node scripts/boveda-setup.mjs` in a secure environment; deliver `USER_ACCESS_CODE` out-of-band and store `BOVEDA_CODE_SALT`, `BOVEDA_CODE_SCRYPT_HASH`, `BOVEDA_VOUCHER_SECRET` only in backend env; use emitted `CODE_HASH` to initialize a fresh hardened vault on mainnet. Recover/cancel any legacy vaults first. Set backend `BOVEDA_CONTRACT_ID` and frontend `VITE_BOVEDA_CONTRACT` to the new hardened vault ID for verification/runtime. See [BOVEDA_MIGRATION.md](BOVEDA_MIGRATION.md) and [BOVEDA_DEPLOYMENT.md](BOVEDA_DEPLOYMENT.md).
- [ ] **Mainnet network values confirmed from official Stellar/Circle sources** (do not reuse testnet values):
  - Mainnet network passphrase: `Public Global Stellar Network ; September 2015`.
  - Mainnet Horizon `https://horizon.stellar.org` and Soroban RPC `https://soroban.stellar.org` per `back/api/_lib/stellarNetwork.ts` / `front/src/config/network.ts` (verify availability/reliability; update config/providers if using a dedicated RPC).
  - **Official Circle USDC mainnet issuer** (network default in code `GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN`; verify against Circle/Stellar docs) and its canonical Soroban Asset Contract (SAC) ID for `USDC_CONTRACT_ID`. `verifySplitDeployment` derives the expected SAC from `USDC` + `USDC_ISSUER` on `NETWORK_PASSPHRASE` and requires equality, so `USDC_CONTRACT_ID` must be the mainnet SAC.
  - Verify `back/api/_lib/stellarNetwork.ts` / `splitDeployment.ts` use the mainnet passphrase/asset SAC (testnet is not hardcoded in production paths).
- [ ] **Production Firebase project/config** ready (Firestore rules deployed via `firebase deploy --only firestore:rules` or reviewed deployment process, Auth providers/passkeys configured with production `WEBAUTHN_ORIGIN`/`APP_URL`, service account key in Vercel env).
- [ ] **Pollar mainnet configuration** confirmed (production publishable key `VITE_POLLAR_PUBLIC_KEY` and server key `POLLAR_SECRET_KEY`; supported mainnet USDC off-ramp flows verified with Pollar).
- [ ] **Resend/email** production domain/API key configured; `ALLOWED_ORIGINS`, `APP_URL`, fresh `INTERNAL_API_KEY` (`openssl rand -hex 32`), `BOVEDA_*` (if applicable), and all Vercel env values prepared in a secure change record.
- [ ] **Backup/rollback plan** agreed: previous production deployment identified; contract deployment records admin keys and verification steps; incident contacts (`geral@aibora.pt`) and cancel/refund procedure reviewed (no global pause; `cancel_payment` refunds stored payer; mainnet multisig/hardware key recommended).

## 2. Deployment commands (all 3 core contracts + optional Bóveda)

Run from repository root with `stellar` CLI configured. **Never paste secrets into shell history on shared machines**; use secure key storage/environment injection. The current source constructors are `ProposalRegistry(admin)`, `PaymentSplitter(admin, split_bps)`, `AgentRegistry(admin)`. Use an approved `SPLIT_BPS` (default 7000 = 70/30).

```bash
# 1. Build and test (from repo root). Rust 1.95.0 + wasm32v1-none are pinned in
#    contracts/rust-toolchain.toml; run Cargo/Stellar inside contracts/ so rustup
#    selects the pinned toolchain. Exact Stellar CLI 30.0.1 (CI pin; v30+ required)
#    is needed for soroban-sdk v30 WASM builds (raw Cargo wasm builds fail the SDK CLI-version check).
cd contracts
cargo test --locked --workspace

# Build release WASMs (verify output names in contracts/target/deploy;
# Bóveda is emitted as aibora_boveda.wasm)
stellar contract build --locked --out-dir target/deploy
cd ..
node contracts/verify-expected-interface.mjs --all --wasm-dir contracts/target/deploy

# 2. Confirm mainnet configuration / public identities in secure shell
#    DEPLOYER=<mainnet-deployer-key-or-secret-store-ref>
#    VENDOR_PUBLIC=<mainnet-vendor-public-key>
#    PROPOSAL_ADMIN_PUBLIC=<mainnet-proposal-admin-public-key>
#    AGENT_ADMIN_PUBLIC=<mainnet-agent-admin-public-key>
#    SPLIT_BPS=7000   # approved company share bps (1..9999)
#    STELLAR_NETWORK=mainnet

# 3. Deploy ProposalRegistry (admin = proposal anchoring admin)
PROPOSAL_REGISTRY_CONTRACT=$(stellar contract deploy \
  --network mainnet \
  --source "$DEPLOYER" \
  --wasm contracts/target/deploy/proposal_registry.wasm \
  -- --admin "$PROPOSAL_ADMIN_PUBLIC")

# 4. Deploy PaymentSplitter with current constructor (admin = vendor, split_bps)
PAYMENT_SPLITTER_CONTRACT=$(stellar contract deploy \
  --network mainnet \
  --source "$DEPLOYER" \
  --wasm contracts/target/deploy/payment_splitter.wasm \
  -- --admin "$VENDOR_PUBLIC" --split_bps "$SPLIT_BPS")

# 5. Deploy AgentRegistry (admin = agent registry admin; current constructor unchanged)
AGENT_REGISTRY_CONTRACT=$(stellar contract deploy \
  --network mainnet \
  --source "$DEPLOYER" \
  --wasm contracts/target/deploy/agent_registry.wasm \
  -- --admin "$AGENT_ADMIN_PUBLIC")

# 6. Optional Bóveda: generate fresh credentials/CODE_HASH locally first
#    node scripts/boveda-setup.mjs
#    Deploy the current hardened Bóveda wasm (aibora_boveda.wasm), then initialize once with CODE_HASH:
BOVEDA_CONTRACT=$(stellar contract deploy \
  --network mainnet \
  --source "$DEPLOYER" \
  --wasm contracts/target/deploy/aibora_boveda.wasm)
# stellar contract invoke --network mainnet --source <ADMIN_SECRET_KEY> \
#   --id "$BOVEDA_CONTRACT" -- init \
#   --admin <ADMIN_PUBLIC_KEY> --token <TOKEN_CONTRACT_ID> \
#   --code_hash "$CODE_HASH" --amount <STROOPS>

# 7. Print and securely record contract IDs
printf 'PAYMENT_SPLITTER_CONTRACT=%s\nPROPOSAL_REGISTRY_CONTRACT=%s\nAGENT_REGISTRY_CONTRACT=%s\nBOVEDA_CONTRACT=%s\n' \
  "$PAYMENT_SPLITTER_CONTRACT" "$PROPOSAL_REGISTRY_CONTRACT" "$AGENT_REGISTRY_CONTRACT" "${BOVEDA_CONTRACT:-not-deployed}"
```

**Deployment verification before proceeding:**

- [ ] Each deploy transaction succeeded on mainnet; record deploy tx hashes for all deployed contracts.
- [ ] Interfaces match local WASM (run `STELLAR_NETWORK=mainnet PROPOSAL_REGISTRY_CONTRACT=... PAYMENT_SPLITTER_CONTRACT=... AGENT_REGISTRY_CONTRACT=... node contracts/check-deployment.mjs`; add `BOVEDA_CONTRACT_ID="$BOVEDA_CONTRACT"` when Bóveda is deployed, otherwise the script explicitly skips Bóveda verification; or run explicit checks):
  ```bash
  stellar contract info interface --network mainnet --contract-id "$PAYMENT_SPLITTER_CONTRACT"
  stellar contract info interface --network mainnet --contract-id "$PROPOSAL_REGISTRY_CONTRACT"
  stellar contract info interface --network mainnet --contract-id "$AGENT_REGISTRY_CONTRACT"
  stellar contract info interface --network mainnet --contract-id "$BOVEDA_CONTRACT"  # only if Bóveda deployed
  # Compare each to: stellar contract info interface --wasm contracts/target/deploy/<name>.wasm
  ```
  - Confirm `PaymentSplitter` interface exposes **`record_received_and_split`** with exactly 7 typed inputs `(admin: Address, id: String, total_amount: i128, token_contract: Address, admin_address: Address, collaborator_address: Address, payer_address: Address)` and `(i128, i128)` output, plus `record_received_payment`, `cancel_payment`, `create_and_execute_split`, `create_payment_with_bps`, `create_and_execute_with_bps`, `update_split_ratio`, `set_default_split_bps`/`get_default_split_bps`, `get_split_ratio`, `get_payment_history`, `get_payment_status`, and `contract_version`/`contract_info` (metadata `{ name: "payment_splitter", version: "1.0.0" }`); `Payment`/`PaymentRecord.status` use the `PaymentStatus` enum. `back/api/_lib/splitDeployment.ts` checks `record_received_and_split` and failed check yields `503 split_unavailable` for checkout; verify against the actual deployed mainnet contract (not the stale testnet ID). See [CONTRACT_INTERFACES.md](CONTRACT_INTERFACES.md).
  - Confirm `ProposalRegistry` exposes `ProposalStatus` enum storage, `get_proposal_status`, strict lowercase `update_status`, `get_status` compatibility, `contract_version`/`contract_info` (`{ name: "proposal_registry", version: "1.0.0" }`), and emits `ProposalStatusEvent` (`["proposal", "status"]`, vec `{ id, status }`).
  - Confirm `AgentRegistry` exposes id-based `register_agent`, `verify_agent`, `get_agent_by_id`, `deactivate_agent_by_id` and legacy `register_agent_profile`/`get_agent`/`update_rates`/`deactivate_agent`/`get_service_price`/`get_total_earned`; confirm `record_payment` takes `(admin, agent, amount, reference, tx_hash)` (positive amount, unique 1–128-byte reference, 64 lowercase hex transaction hash) and emits `AgentPaid { agent, amount, reference, tx_hash }`; add views `payment_exists` and `get_payment_by_reference`. See [AGENT_ACCOUNTING.md](AGENT_ACCOUNTING.md).
  - Confirm `Bóveda` interface matches current source (`MIN_CODE_LEN=32` enforced in claim; same function names `init`, `claim`, `cancel`, `extend_ttl_vault`, `balance`, `is_claimed`, `vault_amount`; no metadata/events) if Bóveda is deployed; verify `CodeHash` equals SHA-256 of UTF-8 `BOVEDA_VOUCHER_SECRET`. The last deployed testnet Bóveda `CCQPCPWS2QY33QC62XFLIX66ZB24SYG6CQZGDRGDOMNDLRPSBSQOWWKV` is legacy and will fail this check against current `aibora_boveda.wasm`; deploy/init a fresh hardened vault from `aibora_boveda.wasm`, set `BOVEDA_CONTRACT_ID`, and rerun `check-deployment.mjs`. If Bóveda is not deployed, leave `BOVEDA_CONTRACT_ID`/`BOVEDA_CONTRACT` unset and record that explicitly; see [BOVEDA_DEPLOYMENT.md](BOVEDA_DEPLOYMENT.md).
- [ ] Read contract instance storage / admin where possible to confirm stored `Admin` equals intended mainnet admin public key (PaymentSplitter admin == `VENDOR_PUBLIC`; ProposalRegistry admin == proposal admin; AgentRegistry admin == agent admin; Bóveda admin == vault admin) and PaymentSplitter `DefaultSplitBps` equals approved `SPLIT_BPS` (e.g., `stellar contract invoke --network mainnet --id "$PAYMENT_SPLITTER_CONTRACT" -- get_default_split_bps` → `7000`).
- [ ] Confirm **testnet is not used**: deployer/vendor/admin accounts show no testnet/Friendbot transactions; `STELLAR_NETWORK=mainnet`; testnet contract IDs are not in production env/bundle.
- [ ] Record contract IDs, deploy tx hashes, WASM hashes, and verification output in issue #131 and deployment change record. Do not put secrets in the issue.

## 3. Post-deploy configuration updates

### 3.1 Backend (`back/` → Vercel production project)

- [ ] Update Vercel **Production** env (keep testnet/staging separate):
  - `STELLAR_NETWORK=mainnet`
  - Optional validated overrides `STELLAR_HORIZON_URL`, `STELLAR_SOROBAN_RPC_URL`, `STELLAR_EXPLORER_BASE`, `STELLAR_NETWORK_PASSPHRASE` (must not mix testnet/mainnet; leave unset to use mainnet defaults unless a dedicated consistent endpoint is approved)
  - `PAYMENT_SPLITTER_CONTRACT=$PAYMENT_SPLITTER_CONTRACT` (current ABI with `record_received_and_split`, status enum/metadata)
  - `PROPOSAL_REGISTRY_CONTRACT=$PROPOSAL_REGISTRY_CONTRACT` (current status enum/metadata ABI)
  - `AGENT_REGISTRY_CONTRACT=$AGENT_REGISTRY_CONTRACT` (current `record_payment(admin, agent, amount, reference, tx_hash)` ABI)
  - `USDC_ISSUER=<official Circle mainnet USDC issuer>` (or omit for mainnet default after verifying)
  - `USDC_CONTRACT_ID=<mainnet USDC SAC contract ID>` (must equal SAC derived from USDC issuer/passphrase)
  - `VENDOR_PUBLIC` / `VENDOR_SECRET` = mainnet vendor keypair (secret only in Vercel; never print; must match)
  - `STELLAR_ADMIN_PUBLIC` / `STELLAR_ADMIN_SECRET` = mainnet proposal/admin keypair (must match)
  - `INTERNAL_API_KEY` = fresh high-entropy secret (rotate from any testnet value)
  - `CRON_SECRET` = fresh high-entropy secret for Vercel Cron `/api/reconcile-splits` (without `CRON_SECRET`/`INTERNAL_API_KEY` the endpoint returns 503)
  - `ALLOW_MAINNET_SIGNING`: leave unset/`false` unless `/api/sign-and-submit` must sign on mainnet; if needed set exactly `true` after review (otherwise mainnet signing returns 403)
  - Optional `SPLIT_STALE_MS` (default 300000), `SPLIT_PENDING_ALERT_MS` (default 900000), `SPLIT_RECONCILE_LIMIT` (default 25), `SPLIT_ALERT_WEBHOOK_URL` (HTTP(S) webhook; unset disables)
  - If Bóveda is deployed: `BOVEDA_CODE_SALT`, `BOVEDA_CODE_SCRYPT_HASH`, `BOVEDA_VOUCHER_SECRET` from `scripts/boveda-setup.mjs` (server-only; never `VITE_*`), plus `BOVEDA_CONTRACT_ID=$BOVEDA_CONTRACT` (alias `BOVEDA_CONTRACT` accepted; leave both unset with explicit skip note if Bóveda is not part of the active deployment)
  - Optional LLM generation: leave `LLM_API_KEY`/`OPENAI_API_KEY` unset for free deterministic templates, or configure server-only key + validated `LLM_API_URL`/`LLM_MODEL`/`LLM_TIMEOUT_MS` with provider budget/quota and privacy review; static prompts only, no PII/secrets, fallback to templates on failure ([LLM_GENERATION.md](LLM_GENERATION.md), #176).
  - `FIREBASE_*`, `POLLAR_SECRET_KEY`, `RESEND_API_KEY`, `APP_URL`, `WEBAUTHN_ORIGIN`, `ALLOWED_ORIGINS` = production values
  - Remove/avoid testnet-only defaults/IDs where code expects explicit values (#125). `PROPOSAL_REGISTRY_CONTRACT` must be a current-ABI registry on mainnet (legacy fallback disabled; #170).
- [ ] Verify `back/api/_lib/splitDeployment.ts` and `stellar-pay.ts` use mainnet Horizon/RPC/passphrase/USDC SAC and `STELLAR_NETWORK=mainnet` (not testnet); verify `http` mainnet env has no testnet IDs. Redeploy backend via CI (pinned Vercel CLI, #129) or pinned `vercel --prod`; Vercel production deploy/live preview ping is currently blocked on missing repository secrets (#167).
- [ ] Verify Firestore production config: `node scripts/validate-firestore-config.mjs` (14 indexes), deploy `firebase deploy --only firestore:indexes` (or `firestore`) with `back/firestore.rules`, and enable the three project-level TTL policies (`api_rate_limits.expiresAt`, `client_logins.expireAt`, `staff_passkey_challenges.expiresAt`) per [FIRESTORE_OPERATIONS.md](FIRESTORE_OPERATIONS.md). Do **not** add TTL to `used_memos`/`used_payment_txs` (#186).
- [ ] Run backend health check `GET https://<production-api>/api/ping` → `{ "ok": true }` with API security headers (`Cache-Control: no-store`, strict API CSP `default-src 'none'; frame-ancestors 'none'; base-uri 'none'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, HSTS, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, CORS preserved; #178); verify auth (`401` without token on `/api/stellar-pay`), `GET /api/stellar-pay` returns `503 split_unavailable` only if config/deployment invalid (should be configured), and no testnet URLs in logs/config. Verify `GET /api/exchange-rate?from=EUR&to=USD` returns a live quote; verify `GET /api/x402/marketing-plan` returns 402 headers with mainnet destination/network when using production backend (x402 browser demo remains testnet-only).
- [ ] Verify privileged/config endpoints on production: unauthenticated `GET /api/reconcile-splits` returns `401` (or `503` only if both `CRON_SECRET` and `INTERNAL_API_KEY` are deliberately unset), and the Vercel Cron schedule fires every 10 min returning `200` with `actor:"vercel-cron"` in structured JSON logs/metrics (confirm `CRON_SECRET` is set); `POST /api/sign-and-submit` with missing/wrong key returns `503`/`401`, and with mainnet config returns `403 Mainnet signing disabled` unless `ALLOW_MAINNET_SIGNING=true` was intentionally approved; audit rows contain no secrets/envelopes. See [SPLIT_RECONCILIATION_RUNBOOK.md](SPLIT_RECONCILIATION_RUNBOOK.md) and [SIGNING_ENDPOINT.md](SIGNING_ENDPOINT.md).
- [ ] Verify `POST /api/set-admin-claim` rejects missing admin ID token/key and is audit-logged; bootstrap/role-change procedure tested.

### 3.2 Frontend (`front/` → Vercel project / `https://ai-bora-stellar.vercel.app`)

- [ ] Update Vercel **Production** build env (public values only — never secrets):
  - `VITE_STELLAR_NETWORK=mainnet`
  - `VITE_PAYMENT_SPLITTER_CONTRACT=$PAYMENT_SPLITTER_CONTRACT`
  - `VITE_PROPOSAL_REGISTRY_CONTRACT=$PROPOSAL_REGISTRY_CONTRACT`
  - `VITE_AGENT_REGISTRY_CONTRACT=$AGENT_REGISTRY_CONTRACT`
  - `VITE_BOVEDA_CONTRACT=$BOVEDA_CONTRACT` (required on mainnet build; if Bóveda is not launched on mainnet, this still must be a valid configured value per `boveda.ts` validation — configure the deployed mainnet vault or coordinate before build)
  - `VITE_USDC_ISSUER=<official Circle mainnet USDC issuer>` (or leave empty to use mainnet default after verification)
  - `VITE_VENDOR_PUBLIC=<mainnet vendor public key>`
  - `VITE_API_URL` / API rewrite destination points to production backend
  - `VITE_FIREBASE_*`, `VITE_POLLAR_PUBLIC_KEY` = production values
- [ ] Confirm `front/src/config/contracts.ts` receives all required mainnet env values; do not leave testnet defaults active in the mainnet production build (`VITE_*` overrides required on mainnet; testnet defaults are only fallback for testnet builds).
- [ ] Update `front/src/config/boveda.ts` / Bóveda deployment config only to point at the fresh mainnet vault (never point at testnet/legacy vault). If Bóveda is not used on mainnet, its required ID still must be a valid configured mainnet value; document the choice.
- [ ] Rebuild and deploy frontend (CI or pinned Vercel CLI). Verify production bundle does not reference testnet Horizon/Soroban RPC/Friendbot/contract IDs in mainnet mode (`grep` built assets / inspect env).
- [ ] Verify frontend loads `https://ai-bora-stellar.vercel.app`, `/services`, `/agent-x402-demo` (expects testnet-only demo message/disabled on mainnet — record behavior), `/payment/<valid-link>` (mainnet USDC flow), `/boveda` (if launched), `/admin`; API proxy works; deployed `Content-Security-Policy` header matches `front/vercel.json` (no meta tag/`unsafe-eval`, includes mainnet Horizon/RPC and `https://sdk.api.pollar.xyz`), no CSP console violations, and Freighter disconnect/network-mismatch/XLM-balance states behave without page reload (see [CSP.md](CSP.md)).
- [ ] Update landing/Bóveda UI status copy only after actual mainnet deployment is verified: current source marks the client USDC card **“Redeploy pending — not yet available on testnet”** (not live), hides the Freighter CTA on the XLM demo, shows the English Bóveda legacy v1 claimed (0 XLM) notice until a hardened v2 vault is deployed/funded (#162/#171–#172/#189), and includes the planned pre-revenue business-model note (#187). Do not remove those pending notices without verified live evidence.
- [ ] Update README contract-address table with mainnet addresses/Stellar Expert mainnet links and mark testnet vs mainnet clearly; update docs env notes if names changed (never commit real values).

## 4. Verify on Stellar Expert (mainnet)

- [ ] Open each contract on Stellar Expert **mainnet (“public”)**:
  - `https://stellar.expert/explorer/public/contract/$PAYMENT_SPLITTER_CONTRACT`
  - `https://stellar.expert/explorer/public/contract/$PROPOSAL_REGISTRY_CONTRACT`
  - `https://stellar.expert/explorer/public/contract/$AGENT_REGISTRY_CONTRACT`
  - If deployed: `https://stellar.expert/explorer/public/contract/$BOVEDA_CONTRACT`
- [ ] Confirm each shows expected deployed WASM/interface, contract ID, creator/deployer, and deployment transaction.
- [ ] Confirm read-only calls succeed on mainnet (e.g., PaymentSplitter `calculate_split(10000000, 7000)`/`get_default_split_bps()`/`get_payment` for a known/nonexistent ID, ProposalRegistry `proposal_exists`, AgentRegistry `get_agent_by_id`/`verify_agent`/`get_total_earned`/`payment_exists`/`get_payment_by_reference`, Bóveda `is_claimed`/`balance`/`vault_amount`).
- [ ] Confirm mainnet explorer account pages for vendor/proposal/agent admins show expected XLM balances and no testnet/Friendbot transactions.
- [ ] Confirm production app links to `/explorer/public/` (mainnet), not `/explorer/testnet/`, for invoice/contract links.

## 5. Real end-to-end payment on mainnet

Use a small controlled real amount first; involve client and collaborator test accounts; do not use Friendbot or testnet USDC.

- [ ] **Configure a real invoice/payment link** in production Firestore (EUR default or explicit USD; note EUR conversion fields `amountEUR`/`amountUSDC`/`exchangeRate`/`rateTimestamp`/`rateSource` and server-only fields) with a mainnet USDC amount and optional collaborator address/Pollar wallet. Verify EUR invoice flow (if EUR) passes live 2% drift check and displays both amounts; verify legacy USD/missing currency stays 1:1.
- [ ] **Client payment:** sign in via magic link (verify token appears only in URL fragment and expires in ≤5 minutes; reuse returns 401); open `/payment/:id`; connect Freighter on **mainnet**; confirm client account has mainnet USDC trustline and sufficient balance; sign the USDC SAC escrow transfer. Verify UI shows PaymentSplitter contract recipient/escrow copy; backend validates `invokeHostFunction` transfer args, claims `used_memos`/`used_payment_txs`, submits on mainnet Horizon, invoice becomes `status: paid`, `paymentEscrow: true`, `payerAddress` set, `paymentTxHash` present.
- [ ] **Split:** verify `PaymentSplitter` `record_received_and_split` executes on mainnet (not `create_and_execute_split` for new escrow flow): invoice `splitStatus: succeeded`, `splitTxHash` present, contract `get_payment(invoiceId)` shows `completed`, stored `payer_address` = client, `split_bps` = approved bps; check Horizon/Stellar Expert balances for vendor (admin share e.g. 70% or approved bps) and collaborator (remainder) exactly match invoice amount; Pollar wallet fields recorded if applicable. For a no-collaborator invoice, confirm both split legs pay the vendor (100% total).
- [ ] **Refund verification (controlled tiny payment):** create a tiny escrowed payment that remains pending/failed or use an intentionally unrecorded deposit; have an admin use the `EscrowRefunds` card or `POST /api/stellar-pay {action:"refund", invoiceId}`; verify `cancel_payment` refunds the **stored client payer wallet** (not admin), invoice becomes `status: cancelled`/`splitStatus: refunded`, `refundTxHash` recorded, link cancelled, task updated, `audit_logs/refund-{invoiceId}` written, split job removed; verify refund is rejected (`409`) for a completed split and for non-admin callers (`403`). Do not attempt to reverse a completed split.
- [ ] **Bóveda verification (if deployed):** confirm `/api/boveda-claim` returns `503` if any `BOVEDA_*` env is missing (safe by default); with config set, verify wrong code → `401` + `boveda_claim_audit` invalid entry, valid human code → voucher returned, contract `claim(recipient, voucher_bytes)` succeeds once (≥32-byte preimage) and second claim fails; verify admin `cancel` recovers an unclaimed fresh vault; verify legacy vault migration/cancellation documented and completed or risk-accepted.
- [ ] **Collaborator off-ramp (if in scope for launch):** collaborator opens `/collaborator/:id`, verifies Pollar mainnet wallet, sees USDC balance, completes/validates a Pollar SEP-24 off-ramp quote/flow (KYC as required) without errors; record off-ramp ID/status (no PII publicly).
- [ ] **Explorer proof:** record client payment tx hash and split tx hash (and refund tx hash if tested); verify on `https://stellar.expert/explorer/public/tx/<hash>` (successful, amounts/assets/contract invocation/events/balances correct).
- [ ] **Admin/ops verification:** confirm monitoring alerts (MON-01..MON-10 in [THREAT_MODEL.md](THREAT_MODEL.md)) are configured and fire appropriately (large-payment, split failure/pending escrow, admin-claim audit, refund audit, Vercel smoke/error, API security header regression, exchange-rate health, reconcile cron metrics/`[ALERT]` plus signing `audit_logs`, optional LLM cost/provider errors); run one synthetic alert test including reconcile webhook/log alerting; confirm logs contain no secrets/PII; verify CI deploy smoke tests and `audit_logs` review; test key rotation/cancel runbook (`CRON_SECRET`, `INTERNAL_API_KEY`, vendor key, LLM key if enabled) on a controlled tiny payment if required; confirm Firestore config validation, project TTL/index status, expected-interface verification, and `check-deployment.mjs` outputs are attached to release evidence; keep the audited `.gitleaksignore` fingerprint limited to the historical non-credential `f8674ef` test placeholder (#177).
- [ ] **Record evidence:** add tx hashes, contract IDs, timestamp, operator, and confirmation screenshots/links to issue #131. Do **not** include seed phrases, private keys, or customer PII.

## 6. Acceptance criteria (#131 / #125)

- [ ] All 3 core contracts (`PaymentSplitter`, `ProposalRegistry`, `AgentRegistry`) live on Stellar mainnet with verified mainnet contract IDs published in README and configured in production backend/frontend; optional Bóveda live with fresh hardened v2 vault funded/deployed (not the legacy testnet ID) if in scope, with `BOVEDA_CONTRACT_ID` (alias `BOVEDA_CONTRACT`) configured for verification or explicitly left unset/reported skipped in `check-deployment.mjs` if Bóveda is not part of the active deployment. Current ABI verified: status enums (`PaymentStatus`/`ProposalStatus`) + `contract_version`/`contract_info` + AgentRegistry `record_payment(admin, agent, amount, reference, tx_hash)`/`PaymentRecord`/views/`AgentPaid`; `verify-expected-interface.mjs --all` and `check-deployment.mjs` green. Testnet legacy ProposalRegistry fallback (#170) is disabled on mainnet and is not a substitute for a current-ABI deploy.
- [ ] At least **1 real USDC payment** processed end-to-end through `PaymentSplitter` escrow + split on mainnet (client SAC transfer → verified backend → `record_received_and_split` → confirmed split against vendor/collaborator balances; milestone Tranche #3 expands to 10+ transactions) and admin refund path verified on a controlled payment.
- [ ] Frontend mainnet mode (`VITE_STELLAR_NETWORK=mainnet`) switches all endpoints to mainnet with no testnet URLs/defaults in production; backend `STELLAR_NETWORK=mainnet` uses mainnet endpoints/passphrase/USDC SAC; API security headers verified live (`#178`), Firestore 14 indexes deployed + TTL policies enabled (`#186`), and landing/Bóveda status copy reflects verified live state (removing “pending” notices only with evidence; #162/#171–#172/#187/#189).
- [ ] [MAINNET_CHECKLIST.md](MAINNET_CHECKLIST.md) prerequisites and steps completed/signed; [THREAT_MODEL.md](THREAT_MODEL.md) updated with mainnet addresses/status and monitoring configured (incl. reconcile cron/signing audit, API header/Firestore config checks, optional LLM cost alerts); review by Jenny recorded; Vercel secrets/deployed preview (#167), external user testing (#183), social submissions (#155–#159), Stellar Passport (#165), manual browser smoke (#137), demo video (#130), and internal MILESTONES publication decision completed.

## Sign-off

| Role | Name | Date | Signature/approval |
|---|---|---|---|
| Engineering lead | Rob Lopez (`r0bops`) | ________ | ________ |
| Founder / release approver | Jenny | ________ | ________ |

> **Current state:** Blocked — no mainnet deployment has been performed. Leave all boxes unchecked until the prerequisites are verified and a funded mainnet deployer executes section 2 with evidence recorded.

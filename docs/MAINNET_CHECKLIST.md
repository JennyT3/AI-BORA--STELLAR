# AI BORA — Mainnet Deployment Checklist (#131 / #125)

> **CURRENT STATUS: NOT PERFORMED — MAINNET DEPLOYMENT IS BLOCKED.**
> No AI BORA contracts are deployed on Stellar mainnet yet. The three contract addresses in `README.md` are **testnet** only, and mainnet deployment is blocked on:
> 1. merge/verification of **#120** (configurable split ratio), **#121** (admin-claim auth hardening), **#125** (`STELLAR_NETWORK` mainnet switch), and the rest of **#120–#129** (closed or signed risk acceptance);
> 2. provisioning and funding a **mainnet deployer wallet** with mainnet XLM, plus dedicated mainnet admin/vendor keypairs;
> 3. confirmation of Circle's official mainnet USDC issuer/SAC and mainnet Horizon/Soroban RPC configuration.
>
> Do not check the boxes below until the corresponding action has actually been executed and verified on mainnet. Record transaction hashes, addresses, operators, and dates as evidence.

Related: [Architecture](ARCHITECTURE.md) · [Threat model](THREAT_MODEL.md) · [Milestones](MILESTONES.md) · [../README.md](../README.md) · issues **#131**, **#125**, **#120**, **#121**

## 1. Prerequisites (code, security, and environment gates)

### 1.1 Code and security gates

- [ ] **#125 — single network switch implemented and merged.**
  - One `STELLAR_NETWORK` env var (`testnet` | `mainnet`) drives Horizon URL, Soroban RPC URL, network passphrase, explorer URLs, and contract config across `back/`, `front/`, and `ai/`.
  - No testnet URLs/passphrases remain hardcoded in production code paths; frontend `contracts.ts`/`ai/agent.ts`/backend endpoints read network from config.
  - When `STELLAR_NETWORK=mainnet`, missing mainnet contract IDs fail fast (no silent fallback to testnet addresses).
  - Friendbot calls are gated to testnet-only and throw/disable on mainnet.
  - CI/build behavior defined: testnet build vs mainnet production build (e.g., Vercel production env includes mainnet values; staging/testnet build separate).
  - Re-verify exact env var names in code after #125 merges (`STELLAR_NETWORK` in backend/AI; build-time `VITE_*` or injected equivalent for Vite frontend) and update this checklist/README if they differ.
- [ ] **#121 — `set-admin-claim` hardened and verified.**
  - Second factor required (caller holds valid admin Firebase ID token), bootstrap path is a documented one-time server-side CLI call (not an open endpoint); rate limit (3 req/hour/IP) + shared Firestore rate limit; calls written to Firestore `audit_logs`; no self-demotion; tests cover unauthorized claim attempt. See [THREAT_MODEL.md](THREAT_MODEL.md) T2/T3.
- [ ] **#120 — configurable split ratio implemented and verified.**
  - `split_bps` added to constructor and stored per payment; `set_default_split_bps(admin, bps)` affects only future payments; tests confirm bps=7000 reproduces current 70/30 behavior; frontend/backend pass the configured rate to `PaymentSplitter`; update the deploy command below if constructor arguments changed.
- [ ] **Remaining audit items #122–#129 closed or explicitly risk-accepted in writing by Jenny** (Firestore salesRep rules, EUR→USDC conversion #124, vendor/escrow path #123, magic-link fragment/5-min #127, Bóveda hardening #128, CI Vercel pinning/credentials #129). At minimum, no Critical/High issue may be open without documented acceptance.
- [ ] **Contract release build verified.**
  - `cargo test --locked --workspace --manifest-path contracts/Cargo.toml` passes (0 failures, all contract suites).
  - `stellar contract build` (or `cargo build --release --target wasm32-unknown-unknown` per toolchain) succeeds with `overflow-checks = true`, optimization, and reproducible lockfile; inspect generated WASM hashes and record them.
  - `node contracts/check-deployment.mjs` is made mainnet-aware (current script compares against `--network testnet` and hardcoded local wasm paths; do not run it unchanged for mainnet) or replace with explicit mainnet `stellar contract info interface` checks in section 4.
- [ ] **CI green on the release commit** — gitleaks, front lint/build, back lint/tests, Firestore rules emulator tests, AI lint, contract tests; Vercel CLI pinned and credentials configured (#129).
- [ ] **Security review sign-off by Jenny** on this checklist and `docs/THREAT_MODEL.md` completed (pending).

### 1.2 Mainnet keys, wallets, and protocol values

- [ ] **Mainnet deployer wallet funded** with enough mainnet XLM to deploy 3 contracts and pay Soroban resource/upload fees, plus a safety buffer. Preferred: hardware wallet/multisig, not stored in the repo or frontend. Record public key only.
- [ ] **Mainnet vendor/admin keypair** generated (`VENDOR_SECRET`/`VENDOR_PUBLIC`) and funded with mainnet XLM for transaction fees; vendor account has the correct USDC trustline/config needed for receiving mainnet USDC. Keep secret in a secrets manager/Vercel server env only.
- [ ] **Mainnet proposal/agent admin keys** generated as needed (`STELLAR_ADMIN_SECRET`/`STELLAR_ADMIN_PUBLIC` for proposal anchoring; `AGENT_ADMIN_PUBLIC`/key for AgentRegistry admin). Decide separation of duties (recommended: distinct keys from deployer and vendor); never commit seeds.
- [ ] **Mainnet network values confirmed from official Stellar/Circle sources** (do not reuse testnet values):
  - Mainnet network passphrase: `Public Global Stellar Network ; September 2015`
  - Mainnet Horizon and Soroban RPC endpoints per #125 configuration (e.g., official Stellar mainnet Horizon and a mainnet Soroban RPC provider); verify availability and credentials.
  - **Official Circle USDC mainnet issuer** and its Stellar Asset Contract (SAC) ID for `USDC_CONTRACT_ID`; verify the issuer on Stellar Expert/Circle docs before setting `USDC_ISSUER`/`USDC_CONTRACT_ID`.
  - Verify `verifySplitDeployment` / split deployment checks support the mainnet passphrase/asset SAC (not hardcoded `Networks.TESTNET`).
- [ ] **Production Firebase project/config** ready (Firestore rules deployed, Auth providers/passkeys configured with production `WEBAUTHN_ORIGIN`/`APP_URL`, service account key in Vercel).
- [ ] **Pollar mainnet configuration** confirmed (production publishable key `VITE_POLLAR_PUBLIC_KEY` and server key `POLLAR_SECRET_KEY`; supported mainnet USDC off-ramp flows verified with Pollar).
- [ ] **Resend/email** production domain/API key configured; `ALLOWED_ORIGINS`, `APP_URL`, `INTERNAL_API_KEY` (fresh `openssl rand -hex 32`), and all Vercel env values prepared in a secure change record.
- [ ] **Backup/rollback plan** agreed: previous production deployment identified; contract deployment plan includes recording admin keys and verifying each step; incident contacts (`geral@aibora.pt`) and pause/cancel procedure reviewed (no global pause exists; `cancel_payment` is per pending payment).

## 2. Deployment commands (all 3 core contracts)

Run from repository root with `stellar` CLI configured. **Never paste secrets into shell history on shared machines**; use secure key storage / environment injection. Adjust constructor args if **#120** adds `split_bps` (shown in brackets below).

```bash
# 1. Build and test (from repo root)
rustup target add wasm32v1-none   # match the toolchain/Cargo target used by the release branch
cargo test --locked --workspace --manifest-path contracts/Cargo.toml

# Recommended Soroban build (verify WASM output names in contracts/target/deploy)
stellar contract build --locked --manifest-path contracts/Cargo.toml \
  --out-dir contracts/target/deploy

# Alternative from issue #131 (verify wasm path/target for the current Soroban SDK):
# (cd contracts/payment_splitter && cargo build --release --target wasm32-unknown-unknown)

# 2. Confirm mainnet network configuration / identities
#    Set PUBLIC keys / deployer source in your secure shell, e.g.:
#    DEPLOYER=<mainnet-deployer-key-or-secret-store-ref>
#    VENDOR_PUBLIC=<mainnet-vendor-public-key>
#    PROPOSAL_ADMIN_PUBLIC=<mainnet-proposal-admin-public-key>
#    AGENT_ADMIN_PUBLIC=<mainnet-agent-admin-public-key>
#    STELLAR_NETWORK=mainnet
#    Verify: stellar network ls (or --network mainnet on every command)

# 3. Deploy PaymentSplitter (admin = vendor account, consistent with backend signing)
PAYMENT_SPLITTER_CONTRACT=$(stellar contract deploy \
  --network mainnet \
  --source "$DEPLOYER" \
  --wasm contracts/target/deploy/payment_splitter.wasm \
  -- --admin "$VENDOR_PUBLIC")
#    If #120 changed the constructor, append the split bps argument, e.g.:
#    -- --admin "$VENDOR_PUBLIC" --split_bps 7000   # replace 7000 with approved bps

# 4. Deploy ProposalRegistry (admin = proposal anchoring admin public key)
PROPOSAL_REGISTRY_CONTRACT=$(stellar contract deploy \
  --network mainnet \
  --source "$DEPLOYER" \
  --wasm contracts/target/deploy/proposal_registry.wasm \
  -- --admin "$PROPOSAL_ADMIN_PUBLIC")

# 5. Deploy AgentRegistry (admin = agent registry admin public key)
AGENT_REGISTRY_CONTRACT=$(stellar contract deploy \
  --network mainnet \
  --source "$DEPLOYER" \
  --wasm contracts/target/deploy/agent_registry.wasm \
  -- --admin "$AGENT_ADMIN_PUBLIC")

# 6. Print and securely record the three contract IDs
printf 'PAYMENT_SPLITTER_CONTRACT=%s\nPROPOSAL_REGISTRY_CONTRACT=%s\nAGENT_REGISTRY_CONTRACT=%s\n' \
  "$PAYMENT_SPLITTER_CONTRACT" "$PROPOSAL_REGISTRY_CONTRACT" "$AGENT_REGISTRY_CONTRACT"
```

**Deployment verification before proceeding:**

- [ ] Each `stellar contract deploy` transaction succeeded on mainnet; record the deploy transaction hashes for all three contracts.
- [ ] Interfaces match the local WASM on mainnet (the existing `contracts/check-deployment.mjs` uses `--network testnet`; update it for #125 or run the equivalent manually):
  ```bash
  stellar contract info interface --network mainnet --contract-id "$PAYMENT_SPLITTER_CONTRACT"
  stellar contract info interface --network mainnet --contract-id "$PROPOSAL_REGISTRY_CONTRACT"
  stellar contract info interface --network mainnet --contract-id "$AGENT_REGISTRY_CONTRACT"
  # Compare each to: stellar contract info interface --wasm contracts/target/deploy/<name>.wasm
  ```
- [ ] Read contract instance storage / admin where possible to confirm `admin` equals the intended mainnet admin public key (e.g., PaymentSplitter admin == vendor; check via `stellar contract storage`/RPC or an admin `get_*`/simulation call).
- [ ] Record contract IDs and deploy tx hashes in issue #131 and the deployment change record. Do not put secrets in the issue.

## 3. Post-deploy configuration updates

### 3.1 Backend (`back/` → Vercel project `aibora-api` or production backend)

- [ ] Update Vercel **Production** env (and any Preview env intended to run mainnet; keep a separate testnet/staging config):
  - `STELLAR_NETWORK=mainnet` (per #125 exact env wiring)
  - `PAYMENT_SPLITTER_CONTRACT=$PAYMENT_SPLITTER_CONTRACT`
  - `PROPOSAL_REGISTRY_CONTRACT=$PROPOSAL_REGISTRY_CONTRACT`
  - `AGENT_REGISTRY_CONTRACT=$AGENT_REGISTRY_CONTRACT`
  - `USDC_ISSUER=<official Circle mainnet USDC issuer>`
  - `USDC_CONTRACT_ID=<mainnet USDC SAC contract ID>`
  - `VENDOR_PUBLIC` / `VENDOR_SECRET` = mainnet vendor keypair (secret only in Vercel; do not print)
  - `STELLAR_ADMIN_PUBLIC` / `STELLAR_ADMIN_SECRET` = mainnet proposal/admin keypair
  - `INTERNAL_API_KEY` = newly generated high-entropy secret (rotate from testnet value)
  - `FIREBASE_*`, `POLLAR_SECRET_KEY`, `RESEND_API_KEY`, `APP_URL`, `WEBAUTHN_ORIGIN`, `ALLOWED_ORIGINS` = production values
  - Remove/avoid testnet-only defaults where code expects explicit values (#125).
- [ ] Verify `back/api/_lib/splitDeployment.ts` and `stellar-pay.ts` use mainnet passphrase/RPC/USDC (not hardcoded testnet) after #125 merges; redeploy backend via CI (pinned Vercel CLI, #129) or `vercel --prod` with known-good version.
- [ ] Run backend health check `GET https://<production-api>/api/ping` → `{ "ok": true }`; verify authentication (`401` without token on `/api/stellar-pay`), no testnet URLs in logs/config.

### 3.2 Frontend (`front/` → Vercel project / `https://ai-bora-stellar.vercel.app`)

- [ ] Update Vercel **Production** build env (public values only — never secrets):
  - `VITE_STELLAR_NETWORK=mainnet` (or whichever build-time variable #125 defines)
  - `VITE_PAYMENT_SPLITTER_CONTRACT=$PAYMENT_SPLITTER_CONTRACT`
  - `VITE_PROPOSAL_REGISTRY_CONTRACT=$PROPOSAL_REGISTRY_CONTRACT`
  - `VITE_AGENT_REGISTRY_CONTRACT=$AGENT_REGISTRY_CONTRACT`
  - `VITE_USDC_ISSUER=<official Circle mainnet USDC issuer>`
  - `VITE_VENDOR_PUBLIC=<mainnet vendor public key>` (if used for demo/display)
  - `VITE_API_URL` / API rewrite destination points to production backend
  - `VITE_FIREBASE_*`, `VITE_POLLAR_PUBLIC_KEY` = production values
- [ ] Update `front/src/config/contracts.ts` defaults or ensure env vars override testnet defaults (#131 acceptance says update contract IDs; #125 requires mainnet IDs when mainnet). Do not leave testnet fallbacks active in mainnet production.
- [ ] Update `front/src/config/boveda.ts` / Bóveda deployment config only if Bóveda is also deployed to mainnet (outside the 3 core contracts; do not point at testnet).
- [ ] Rebuild and deploy frontend (CI or pinned Vercel CLI). Verify production bundle does not reference testnet Horizon/Soroban RPC/Friendbot/contract IDs in mainnet mode.
- [ ] Verify frontend loads `https://ai-bora-stellar.vercel.app`, `/agent-x402-demo`, `/services`, `/payment/<valid-link>` and API proxy works; CSP allows mainnet Horizon/RPC domains if they differ from testnet domains (update `connect-src` in `vercel.json` if needed).
- [ ] Update README contract-address table with mainnet addresses/Stellar Expert mainnet links and mark testnet vs mainnet clearly; update `.env.example` comments only if variable names changed (never commit real values).

## 4. Verify on Stellar Expert (mainnet)

- [ ] Open each contract on Stellar Expert **mainnet (“public”)**:
  - `https://stellar.expert/explorer/public/contract/$PAYMENT_SPLITTER_CONTRACT`
  - `https://stellar.expert/explorer/public/contract/$PROPOSAL_REGISTRY_CONTRACT`
  - `https://stellar.expert/explorer/public/contract/$AGENT_REGISTRY_CONTRACT`
- [ ] Confirm each shows the expected deployed WASM/interface, contract ID, creator/deployer, and recent deployment transaction.
- [ ] Confirm read-only calls succeed on mainnet (e.g., PaymentSplitter `calculate_split`/`get_payment` for a known/nonexistent ID, ProposalRegistry `proposal_exists`, AgentRegistry `get_agent`/`get_total_earned`).
- [ ] Confirm mainnet explorer account pages for vendor/proposal/agent admins show expected XLM balances and that no testnet-only Friendbot txs appear.
- [ ] Confirm the production app links to `/explorer/public/` (mainnet), not `/explorer/testnet/`.

## 5. Real end-to-end payment on mainnet

Use a small, controlled real amount first; involve both client and collaborator test accounts; do not use Friendbot or testnet USDC.

- [ ] **Configure a real invoice/payment link** in production Firestore with a mainnet USDC amount and (optionally) a collaborator address or Pollar mainnet wallet. Verify EUR conversion behavior if #124 applies.
- [ ] **Client payment:** sign in via magic link on production; open `/payment/:id`; connect Freighter on **mainnet**; confirm client account has mainnet USDC trustline and sufficient balance; sign the USDC payment. Verify backend submits/confirms and invoice becomes `status: paid` with `paymentTxHash` on mainnet Horizon.
- [ ] **Split:** verify `PaymentSplitter` `create_and_execute_split` executes on mainnet (or the #123 escrow flow if merged): invoice `splitStatus: succeeded`, `splitTxHash` present; check Horizon/mainnet Stellar Expert balances for vendor (70% or configured bps) and collaborator (30%/remainder) exactly match the invoice amount; Pollar wallet fields recorded if applicable.
- [ ] **Collaborator off-ramp (if in scope for launch):** collaborator opens `/collaborator/:id`, connects/verifies Pollar mainnet wallet, sees USDC balance, and completes/validates a Pollar SEP-24 off-ramp quote/flow (KYC as required) without errors. Record off-ramp ID/status (do not record PII publicly).
- [ ] **Explorer proof:** record the client payment tx hash and split tx hash; verify both on `https://stellar.expert/explorer/public/tx/<hash>` (successful, amounts/assets/memo/contract events correct).
- [ ] **Admin/ops verification:** confirm webhook/monitoring alerts fire appropriately (no false large-payment alert for the expected test amount, or documented threshold); run one synthetic alert test; confirm logs contain no secrets/PII; test fee/refund/cancel procedure on a tiny controlled escrow payment only if required and documented.
- [ ] **Record evidence:** add tx hashes, contract IDs, timestamp, operator, and confirmation screenshots/links to issue #131. Do **not** include seed phrases, private keys, or customer PII.

## 6. Acceptance criteria (#131 / #125)

- [ ] All 3 core contracts (`PaymentSplitter`, `ProposalRegistry`, `AgentRegistry`) live on Stellar mainnet with verified mainnet contract IDs published in README and configured in production backend/frontend.
- [ ] At least **1 real USDC payment** processed end-to-end through `PaymentSplitter` on mainnet (client payment + on-chain split confirmed and recorded; issue #131 acceptance; milestone Tranche #3 expands to 10+ transactions).
- [ ] Frontend mainnet mode (`STELLAR_NETWORK=mainnet` / build env) switches all endpoints to mainnet with no testnet URLs/defaults in production.
- [ ] [MAINNET_CHECKLIST.md](MAINNET_CHECKLIST.md) prerequisites and steps completed/signed; [THREAT_MODEL.md](THREAT_MODEL.md) updated with mainnet addresses/status; review by Jenny recorded.

## Sign-off

| Role | Name | Date | Signature/approval |
|---|---|---|---|
| Engineering lead | Rob Lopez (`r0bops`) | ________ | ________ |
| Founder / release approver | Jenny | ________ | ________ |

> **Current state:** Blocked — no mainnet deployment has been performed. Leave all boxes unchecked until the prerequisites are merged and a funded mainnet deployer executes section 2 with evidence recorded.

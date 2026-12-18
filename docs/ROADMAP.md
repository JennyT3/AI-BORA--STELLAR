# AI BORA — Public Release Roadmap (Issue #144)

> **Status snapshot:** 2026-12-18 · branch/worktree baseline `860ac21` + release-docs/toolchain changes. This roadmap tracks the three release phases from [issue #144](https://github.com/JennyT3/AI-BORA--STELLAR/issues/144).
>
> **Review status:** Reviewed and signed off by Jenny: **pending** (issue #144 acceptance).
>
> **How to read the boxes:** `[x]` = verified in the repository on the snapshot above with the stated command/evidence. `[ ]` = not complete or external verification pending/blocked; see the status line and owner. Do not treat unchecked items as shipped. Code and automated tests can be present while live testnet/mainnet evidence remains pending.
>
> **Related documents:** [Release checklist](RELEASE_CHECKLIST.md) · [Rust toolchain pin](RUST_TOOLCHAIN.md) · [Threat model](THREAT_MODEL.md) · [Mainnet checklist](MAINNET_CHECKLIST.md) · [Test checklist](TEST_CHECKLIST.md) · [Milestones](MILESTONES.md) · [Architecture](ARCHITECTURE.md) · [README](../README.md)

## At a glance

| Phase | Goal | Current status |
|---|---|---|
| **Phase 1 — Core** | Contracts pass tests; testnet client invoice → USDC → split flow; verifiable x402 agent transaction | Contracts/tests verified in repo. Live testnet redeploy + manual flow/hash evidence **pending/blocked** on stale deployed splitter ABI and manual smoke tests. |
| **Phase 2 — Testnet hardening** | Pollar payout end-to-end; threat model/monitoring plan; exchange-rate + access-control fixes; E2E suite in CI | Code, docs, and automated tests present/passing locally. Pollar live run, alert configuration/review, remote CI green run, and manual browser smoke **pending**. |
| **Phase 3 — Mainnet launch** | Contracts on mainnet; real mainnet payment; live on-chain metrics; use-case/Stellar explanation on site | **Blocked / not launched.** No mainnet deployment; mainnet payment pending; metrics and site sections implemented in source but production verification/review pending. |

---

## Phase 1 — Core

**Goal:** Prove the core loop on Stellar testnet: Soroban contracts compile and pass tests, a client invoice payment flows service → invoice → wallet → split, and the agent demo produces a verifiable transaction hash.

### Deliverables

- [x] **Core Soroban contracts compile and pass tests**
  - **Verification:** From `contracts/` (rustup selects the pinned Rust 1.95.0 toolchain from `contracts/rust-toolchain.toml`; see [RUST_TOOLCHAIN.md](RUST_TOOLCHAIN.md)):
    ```bash
    cd contracts
    cargo test --locked --workspace
    ```
    Expected evidence: **52 passed, 0 failed** — 24 `payment_splitter`, 14 `agent_registry`, 9 `boveda`, 5 `proposal_registry`. WASM release build: `stellar contract build --locked --out-dir target/deploy` with Stellar CLI **v30+** on target `wasm32v1-none` produces `payment_splitter.wasm`, `proposal_registry.wasm`, `agent_registry.wasm`, and `aibora_boveda.wasm`.
  - **Status:** **Verified in repo (2026-12-18).** Local run passed all 52 tests and built all four release WASMs with Rust 1.95.0 + Stellar CLI 30.1.0.
  - **Related:** [#149](https://github.com/JennyT3/AI-BORA--STELLAR/issues/149) (toolchain pin), [#120](https://github.com/JennyT3/AI-BORA--STELLAR/issues/120), [#123](https://github.com/JennyT3/AI-BORA--STELLAR/issues/123), [#128](https://github.com/JennyT3/AI-BORA--STELLAR/issues/128), [#131](https://github.com/JennyT3/AI-BORA--STELLAR/issues/131) (mainnet/testnet deploy tracking), [#137](https://github.com/JennyT3/AI-BORA--STELLAR/issues/137).

- [ ] **Client payment flow works on testnet: service → invoice → wallet → split**
  - **Verification:** Complete one documented testnet USDC invoice payment end-to-end: select service(s) → request quote/onboarding → invoice + payment link → magic-link sign-in → `/payment/:id` (EUR→USDC quote with live rate/drift check, or legacy USD 1:1) → connect Freighter and sign the USDC SAC transfer into `PaymentSplitter` escrow → backend verifies/submits → invoice `paid` with `paymentEscrow: true`/`payerAddress` → `record_received_and_split` → `splitStatus: succeeded`. Evidence must include Stellar Expert **testnet** links for the payment tx and split tx (70% vendor / 30% collaborator, or 100% to vendor with no collaborator), matching Firestore fields (`paymentTxHash`, `paymentEscrow`, `payerAddress`, `splitTxHash`, `splitStatus`), and a controlled refund check (`cancel_payment` returns funds to the stored `payerAddress` and writes `audit_logs/refund-<invoiceId>`).
  - **Status:** **Blocked / pending live testnet evidence.** The client escrow/split/refund code and automated tests are in the repo ([#123](https://github.com/JennyT3/AI-BORA--STELLAR/issues/123), [#124](https://github.com/JennyT3/AI-BORA--STELLAR/issues/124)), but the last deployed testnet `PaymentSplitter` (`CCP4JPWI…`) predates the current source ABI (constructor `(admin, split_bps)`, received-deposit/refund functions), so checkout intentionally returns `503 split_unavailable` until it is rebuilt/redeployed with the pinned toolchain and `PAYMENT_SPLITTER_CONTRACT`/`USDC_CONTRACT_ID`/`VENDOR_PUBLIC` env are updated. Manual browser verification ([#137](https://github.com/JennyT3/AI-BORA--STELLAR/issues/137)) is also pending. Owner: Rob (testnet redeploy); Rob/Jenny (manual verification).
  - **Related:** [#123](https://github.com/JennyT3/AI-BORA--STELLAR/issues/123), [#124](https://github.com/JennyT3/AI-BORA--STELLAR/issues/124), [#131](https://github.com/JennyT3/AI-BORA--STELLAR/issues/131), [#137](https://github.com/JennyT3/AI-BORA--STELLAR/issues/137), [#149](https://github.com/JennyT3/AI-BORA--STELLAR/issues/149).

- [ ] **Agent demo produces a verifiable transaction hash**
  - **Verification:** Run `/agent-x402-demo` or `npm --prefix ai start -- marketing-plan` against a live testnet backend with `VENDOR_PUBLIC` and Firebase Admin configured; observe `GET /api/x402/<service>` → **HTTP 402** with `X-Payment-*` headers → temporary testnet wallet funded by Friendbot → native XLM payment with hash memo → retry with `X-Payment: <txHash>` + `X-Payment-Order-Id` → **HTTP 200** with service content. Record the **64-hex transaction hash** and a working Stellar Expert testnet link (`https://stellar.expert/explorer/testnet/tx/<hash>`) showing successful payment, amount, destination, and memo hash; no secrets may appear in output.
  - **Status:** **Pending live testnet run.** The x402 provider (`back/handlers/x402-provider.ts`), browser demo (`/agent-x402-demo`), CLI (`ai/agent.ts`), and automated tests for 402 headers/retry/replay/outputs are implemented in source ([#139](https://github.com/JennyT3/AI-BORA--STELLAR/issues/139), [#143](https://github.com/JennyT3/AI-BORA--STELLAR/issues/143)); a manual browser/CLI run with live Horizon/Friendbot access and a recorded tx hash is still pending ([#137](https://github.com/JennyT3/AI-BORA--STELLAR/issues/137)), and that recorded hash feeds the demo video ([#130](https://github.com/JennyT3/AI-BORA--STELLAR/issues/130)). Owner: Rob/Jenny.
  - **Related:** [#139](https://github.com/JennyT3/AI-BORA--STELLAR/issues/139), [#143](https://github.com/JennyT3/AI-BORA--STELLAR/issues/143), [#137](https://github.com/JennyT3/AI-BORA--STELLAR/issues/137), [#130](https://github.com/JennyT3/AI-BORA--STELLAR/issues/130).

**Phase 1 exit criteria:** All three boxes checked with evidence linked in the issues above; testnet contracts redeployed with the current ABI and verified; Jenny has reviewed the MVP flow and README.

---

## Phase 2 — Testnet hardening

**Goal:** Harden security and complete the testnet product loop: collaborator fiat payout via Pollar, threat model + monitoring plan, exchange-rate and access-control fixes, and an end-to-end test suite passing in CI.

### Deliverables

- [ ] **Pollar collaborator payout works end-to-end**
  - **Verification:** One documented testnet/staging run: collaborator's 30% USDC split lands in a Pollar-provisioned custodial wallet; collaborator opens `/collaborator/:id`, signs in via Pollar email OTP, sees balance, requests an off-ramp quote, creates a SEP-24 off-ramp, completes KYC where required, and reaches a terminal status (`completed`; failures/expired/cancelled shown clearly). Record split tx hash + Pollar off-ramp transaction ID/status (no PII/public KYC data). Automated checks: `/api/pollar-register` and `/api/pollar-verify` reject unauthenticated callers (`401`) and enforce rate limits (`429`). If Pollar sandbox/provider limits block a full fiat payout, document the exact blocked step and obtain written acceptance from Jenny.
  - **Status:** **Pending live verification.** Pollar wallet provisioning, split destination, `Cash out with Pollar` modal, and server-side auth/rate-limit controls are implemented in source and covered in backend tests; a real Pollar testnet/staging off-ramp run requires `POLLAR_SECRET_KEY` + `VITE_POLLAR_PUBLIC_KEY`, a Pollar account/KYC flow, and a compatible redeployed splitter. Owner: Rob/Jenny.
  - **Related:** [#123](https://github.com/JennyT3/AI-BORA--STELLAR/issues/123), [#136](https://github.com/JennyT3/AI-BORA--STELLAR/issues/136), [#137](https://github.com/JennyT3/AI-BORA--STELLAR/issues/137).

- [x] **Threat model and monitoring plan exist**
  - **Verification:** `docs/THREAT_MODEL.md` contains: protected assets, threat actors, a threat matrix covering [#120](https://github.com/JennyT3/AI-BORA--STELLAR/issues/120)–[#129](https://github.com/JennyT3/AI-BORA--STELLAR/issues/129) plus [#139](https://github.com/JennyT3/AI-BORA--STELLAR/issues/139)/[#143](https://github.com/JennyT3/AI-BORA--STELLAR/issues/143) (25 entries, T1–T25), concrete monitoring rules **MON-01 through MON-09**, and incident response/key rotation runbooks (section 5).
  - **Status:** **Document exists in repo (2026-12-18).** Remaining: Jenny review/sign-off is pending, and the alerting infrastructure is documented but **not yet configured/tested** (rules still need to be implemented and synthetic-tested per [#136](https://github.com/JennyT3/AI-BORA--STELLAR/issues/136)).
  - **Related:** [#136](https://github.com/JennyT3/AI-BORA--STELLAR/issues/136), [#131](https://github.com/JennyT3/AI-BORA--STELLAR/issues/131), [#154](https://github.com/JennyT3/AI-BORA--STELLAR/issues/154).

- [x] **Exchange-rate and access-control fixes are merged**
  - **Verification:** Code and tests in the repository:
    - **EUR→USDC exchange rate ([#124](https://github.com/JennyT3/AI-BORA--STELLAR/issues/124)):** new invoices default to EUR; `/api/exchange-rate` proxies Coinbase spot; stores `amountEUR`/`amountUSDC`/`exchangeRate`/`rateTimestamp`/`rateSource`; checkout/payment re-fetch live rate and reject >2% drift (`409 exchange_rate_changed`), invalid data (`422 invalid_exchange_rate`), or feed outage (`503 exchange_rate_unavailable`); legacy USD stays 1:1. Tests: `npm --prefix back test` (exchange-rate/rounding/drift cases).
    - **Access controls ([#121](https://github.com/JennyT3/AI-BORA--STELLAR/issues/121), [#122](https://github.com/JennyT3/AI-BORA--STELLAR/issues/122), [#126](https://github.com/JennyT3/AI-BORA--STELLAR/issues/126)):** `set-admin-claim` requires `INTERNAL_API_KEY` **and** an existing admin Firebase ID token, 3/hour/IP rate limit, audit logging, self-demotion guard; Firestore rules scope `clients`/`invoices` per salesRep/admin and freeze server-owned payment fields; commissions are admin-only with `approvedBy`/`approvedAt` and `/api/commission-approve` audit logs. Verified locally 2026-12-18: backend tests **83 passed** and Firestore emulator rules tests **39 passed** (`npx firebase emulators:exec --only firestore --project demo-ai-bora "npm --prefix back run test:rules"`).
  - **Status:** **Merged in repo with automated tests passing locally.** Remaining: deployed/ops verification, Firestore rules review, manual testnet EUR invoice evidence, and closing the open issues after review. Owner: Rob/Jenny.
  - **Related:** [#124](https://github.com/JennyT3/AI-BORA--STELLAR/issues/124), [#121](https://github.com/JennyT3/AI-BORA--STELLAR/issues/121), [#122](https://github.com/JennyT3/AI-BORA--STELLAR/issues/122), [#126](https://github.com/JennyT3/AI-BORA--STELLAR/issues/126), [#136](https://github.com/JennyT3/AI-BORA--STELLAR/issues/136), [#137](https://github.com/JennyT3/AI-BORA--STELLAR/issues/137).

- [ ] **End-to-end test suite passes in CI**
  - **Verification:** CI run on the release PR/commit is green for `gitleaks`, `lint-front`, `lint-back`, `firestore-rules`, `lint-ai`, and `contracts` (`.github/workflows/ci.yml`), covering ≥20 automated E2E/API/rules/integration cases, and the manual browser smoke checklist ([TEST_CHECKLIST.md](TEST_CHECKLIST.md), [#137](https://github.com/JennyT3/AI-BORA--STELLAR/issues/137)) is completed with evidence.
  - **Status:** **Automated suites pass locally; remote CI green run and manual smoke pending.** Verified locally 2026-12-18: **52** Rust tests; backend **47 unit + 30 stellar + 6 local = 83**; Firestore emulator **39**; frontend `lint` + production `build` pass; AI `lint` passes. CI jobs run all of these and the final `summary` job links [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md). Remaining: green CI run on the release commit/PR and manual browser smoke [#137](https://github.com/JennyT3/AI-BORA--STELLAR/issues/137) (some `/services` pricing/sidebar/3-step quote UI items are not present in current source). Owner: Rob/Jenny.
  - **Related:** [#137](https://github.com/JennyT3/AI-BORA--STELLAR/issues/137), [#129](https://github.com/JennyT3/AI-BORA--STELLAR/issues/129), [#154](https://github.com/JennyT3/AI-BORA--STELLAR/issues/154).

**Phase 2 exit criteria:** All four boxes checked with evidence (test outputs, CI run link, Pollar run ID, monitoring/alert evidence); security issues [#122](https://github.com/JennyT3/AI-BORA--STELLAR/issues/122)/[#124](https://github.com/JennyT3/AI-BORA--STELLAR/issues/124)/[#126](https://github.com/JennyT3/AI-BORA--STELLAR/issues/126) closed or risk-accepted and [#121](https://github.com/JennyT3/AI-BORA--STELLAR/issues/121)/[#123](https://github.com/JennyT3/AI-BORA--STELLAR/issues/123)/[#125](https://github.com/JennyT3/AI-BORA--STELLAR/issues/125)/[#127](https://github.com/JennyT3/AI-BORA--STELLAR/issues/127)/[#129](https://github.com/JennyT3/AI-BORA--STELLAR/issues/129) status updated honestly; Jenny signs off.

---

## Phase 3 — Mainnet launch

**Goal:** Launch the current contracts on Stellar mainnet, record real USDC payments, expose live on-chain metrics, and explain the use cases and Stellar integration on the site.

### Deliverables

- [ ] **Contracts deployed and verified on mainnet**
  - **Verification:** Deploy current-source `PaymentSplitter(admin, split_bps)`, `ProposalRegistry(admin)`, and `AgentRegistry(admin)` (plus optional hardened Bóveda) to Stellar mainnet with a funded deployer wallet and dedicated mainnet admin keys. Record mainnet contract IDs, deploy tx hashes, and WASM hashes; verify interfaces match local `contracts/target/deploy/*.wasm` (`STELLAR_NETWORK=mainnet node contracts/check-deployment.mjs` and/or `stellar contract info interface --network mainnet`), verify stored admin and `DefaultSplitBps`, update README contract table and backend/frontend env, and complete [MAINNET_CHECKLIST.md](MAINNET_CHECKLIST.md).
  - **Status:** **Blocked / not performed.** No mainnet contracts are deployed; README contract IDs are stale **testnet** IDs. Blocked on testnet ABI redeploy, funded mainnet deployer/key custody, production env/monitoring, and Jenny review. Owner: Rob/Jenny.
  - **Related:** [#131](https://github.com/JennyT3/AI-BORA--STELLAR/issues/131), [#125](https://github.com/JennyT3/AI-BORA--STELLAR/issues/125), [#120](https://github.com/JennyT3/AI-BORA--STELLAR/issues/120), [#121](https://github.com/JennyT3/AI-BORA--STELLAR/issues/121), [#149](https://github.com/JennyT3/AI-BORA--STELLAR/issues/149), [#151](https://github.com/JennyT3/AI-BORA--STELLAR/issues/151).

- [ ] **Real end-to-end payment recorded on mainnet**
  - **Verification:** Execute at least one real mainnet USDC invoice payment through `PaymentSplitter` escrow + split (client USDC SAC transfer → backend verification → `record_received_and_split` → vendor/collaborator balances match; controlled refund verified on a tiny payment), reconcile Firestore invoice fields, and record mainnet Stellar Expert tx links/hashes in issue evidence. [MILESTONES.md](MILESTONES.md) expands the launch target to ≥10 mainnet transactions with reconciliation.
  - **Status:** **Blocked / not performed.** Requires mainnet contracts, funded mainnet keys, production env, and real USDC; no mainnet transaction exists. Owner: Rob/Jenny.
  - **Related:** [#131](https://github.com/JennyT3/AI-BORA--STELLAR/issues/131), [#123](https://github.com/JennyT3/AI-BORA--STELLAR/issues/123), [#124](https://github.com/JennyT3/AI-BORA--STELLAR/issues/124).

- [ ] **Onchain metrics are live**
  - **Verification:** Public `/metrics` page or landing metrics section shows ≥4 live values fetched from the active network's Horizon/Soroban/Firestore (not hardcoded) — e.g. USDC processed, XLM volume, confirmed payments/transactions, unique paying agents — with numbers matching Horizon/Stellar Expert spot checks and links to verifiable on-chain activity; UI reviewed by Jenny.
  - **Status:** **Implemented in source; live/mainnet verification pending.** `front/src/lib/onchainMetrics.ts`, `front/src/components/OnchainMetrics.tsx`, and `ProductMarketFit.tsx` fetch vendor payment metrics from Horizon at page load with no hardcoded fallback; production visibility, real mainnet/testnet data spot-check, and review are still pending after mainnet launch.
  - **Related:** [#138](https://github.com/JennyT3/AI-BORA--STELLAR/issues/138), [#140](https://github.com/JennyT3/AI-BORA--STELLAR/issues/140), [#142](https://github.com/JennyT3/AI-BORA--STELLAR/issues/142).

- [ ] **Site explains use cases and Stellar integration**
  - **Verification:** Landing page renders "Who is this for?" personas (#140), a "Built on Stellar" integration list (#140), and the "Why Stellar for AI agents?" comparison/AI-agent rationale (#142); every claim is factually accurate; Stellar Expert links resolve to real transactions on the active network; reviewed by Jenny.
  - **Status:** **Implemented in source; production/live verification pending.** `front/src/components/ProductMarketFit.tsx` (3 personas, live metrics, Built on Stellar list) and `front/src/components/WhyStellar.tsx` (Banks/Crypto/Stellar comparison + AI-agent reasons) exist and the frontend production build passes. Real mainnet transaction links, deployed production visibility, and Jenny review remain pending.
  - **Related:** [#140](https://github.com/JennyT3/AI-BORA--STELLAR/issues/140), [#142](https://github.com/JennyT3/AI-BORA--STELLAR/issues/142), [#131](https://github.com/JennyT3/AI-BORA--STELLAR/issues/131).

**Phase 3 exit criteria:** All four boxes checked; mainnet contracts deployed and verified; ≥1 real mainnet USDC transaction recorded (launch goal ≥10 in [MILESTONES.md](MILESTONES.md)); [MAINNET_CHECKLIST.md](MAINNET_CHECKLIST.md) complete and signed; monitoring active; Jenny signs off production launch.

---

## Roadmap acceptance

- [x] `docs/ROADMAP.md` exists with the three phases: **Phase 1 — Core**, **Phase 2 — Testnet hardening**, **Phase 3 — Mainnet launch**.
- [x] Each deliverable is specific, measurable, and verifiable, with verification commands/evidence criteria and related issue links (including [#131](https://github.com/JennyT3/AI-BORA--STELLAR/issues/131), [#123](https://github.com/JennyT3/AI-BORA--STELLAR/issues/123), [#136](https://github.com/JennyT3/AI-BORA--STELLAR/issues/136), [#124](https://github.com/JennyT3/AI-BORA--STELLAR/issues/124), [#121](https://github.com/JennyT3/AI-BORA--STELLAR/issues/121)/[#122](https://github.com/JennyT3/AI-BORA--STELLAR/issues/122)/[#126](https://github.com/JennyT3/AI-BORA--STELLAR/issues/126), [#137](https://github.com/JennyT3/AI-BORA--STELLAR/issues/137), [#138](https://github.com/JennyT3/AI-BORA--STELLAR/issues/138), [#140](https://github.com/JennyT3/AI-BORA--STELLAR/issues/140)/[#142](https://github.com/JennyT3/AI-BORA--STELLAR/issues/142), [#149](https://github.com/JennyT3/AI-BORA--STELLAR/issues/149), [#154](https://github.com/JennyT3/AI-BORA--STELLAR/issues/154)).
- [x] Current status is honest: code/test items verified in repo; testnet redeploy, live testnet payments, Pollar live verification, remote CI green run, manual browser smoke, demo video, mainnet launch, and Jenny review remain pending/blocked as called out above.
- [ ] Reviewed by Jenny — **pending**.

**Review sign-off:** Jenny (Founder): ______________________ Date: __________

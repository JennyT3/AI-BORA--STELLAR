# AI BORA — Internal Milestones

> **Internal planning document — not a public submission.** This file is the working release plan for the team (issue **#144** originally called this document `ROADMAP.md`). It is organized into three tranches with measurable, verifiable deliverables. Check a box only when the stated verification has been performed and evidence is linked; security/mainnet gates cannot be waived without a written risk acceptance from Jenny.
>
> Baseline snapshot: 2026-12-18 (merged working tree includes code for #120–#129, #139, #142–#154; mainnet deployment #131, manual browser verification, demo video #130, monitoring configuration, and Jenny review remain pending). Related: [Architecture](ARCHITECTURE.md) · [Contract interfaces](CONTRACT_INTERFACES.md) · [Threat model](THREAT_MODEL.md) · [Mainnet checklist](MAINNET_CHECKLIST.md) · [Test checklist](TEST_CHECKLIST.md) · [Roadmap](ROADMAP.md) · [Release checklist](RELEASE_CHECKLIST.md) · [Business model](BUSINESS_MODEL.md)

## Team

| Person | Role | Focus |
|---|---|---|
| **Jenny** (Founder) | Product, design, project management | Scope, UX/design review, milestone acceptance, release sign-off, user/customer validation |
| **Rob Lopez** (`r0bops`) | Engineering lead | Soroban contracts, backend API, security fixes, integrations, deployment |

## Budget allocation

| Area | Share | What it covers |
|---|---:|---|
| **Soroban contracts** | **40%** | PaymentSplitter (escrow, atomic split, configurable split ratio #120, refund path #123), ProposalRegistry, AgentRegistry, Bóveda hardening (#128), tests and audit follow-ups (#120–#123, #128) |
| **Frontend/UX** | **25%** | `/services` USDC pricing/detail/sidebar/quote UX, 3-step quote success, `/agent-x402-demo` x402 exchange display (#139), collaborator Pollar flow, Why Stellar section (#142), on-chain metrics UI (#138), demo video (#130) |
| **Backend API + security** | **20%** | `stellar-pay` escrow/split integration, EUR→USDC rate handling (#124), x402 provider endpoint (#139), `STELLAR_NETWORK` mainnet switch (#125), auth/claim hardening (#121), Firestore rules (#122/#126), key rotation and monitoring hooks (#136) |
| **Testing + documentation** | **10%** | Contract integration tests, backend Jest tests, Firestore emulator rules tests, 20+ E2E/API/rules tests (#137), frontend smoke checklist, README (#132), architecture (#135), threat model (#136), mainnet checklist (#131/#125) |
| **Deployment + monitoring** | **5%** | Vercel CI pinning/smoke checks (#129), testnet/mainnet deploys, Stellar Expert verification, Horizon/Firestore/Vercel alerting implementation (#136), incident response drills |
| **Total** | **100%** | |

---

## Tranche #1 — MVP

**Goal:** Prove the complete testnet loop: three core Soroban contracts, a working client invoice → USDC → split flow, a real x402 agent demo, an evaluator-ready README, and passing contract test suites.

### Deliverables

- [ ] **1.1 Deploy the 3 core contracts on Stellar testnet** — **#131 (testnet portion)**
  - Contracts: `PaymentSplitter`, `ProposalRegistry`, `AgentRegistry`.
  - Verification: three testnet contract IDs published in README with Stellar Expert links; `stellar contract info interface --network testnet --contract-id <ID>` matches the locally built WASM interface (`contracts/check-deployment.mjs` passes with all three env vars, plus `BOVEDA_CONTRACT_ID` if Bóveda is deployed); `node contracts/verify-expected-interface.mjs --all --wasm-dir contracts/target/deploy` passes on the release build; `PaymentSplitter` admin is the intended vendor/admin address; deployment tx hashes recorded in the issue.
  - Note: last deployed testnet addresses currently listed in README (`CCP4JPWI…`, `CBUTZRV7…`, `CCXDYLNI…`, plus legacy Bóveda) predate the merged source ABI (`PaymentSplitter(admin, split_bps)`, received-payment/refund ABI, `PaymentStatus`/`ProposalStatus` enums + `contract_version`/`contract_info`; AgentRegistry id-based API + `record_payment(admin, agent, amount, reference, tx_hash)`; Bóveda 32-byte voucher + off-chain scrypt flow, build output `aibora_boveda.wasm`). Rebuild/redeploy with current source and re-verify interfaces/ownership before checking; mainnet deployment remains blocked on funds/keys/checklist and Vercel secrets.

- [ ] **1.2 End-to-end client invoice payment flow works on testnet** — **#123**
  - Flow (implemented in source, #123): select service(s) → request quote/onboarding → invoice + payment link → sign in (magic link, URL fragment 5-min token) → `/payment/:id` (EUR default converted via `/api/exchange-rate` with 2% drift check; legacy USD 1:1) → connect Freighter → sign USDC SAC transfer to `PaymentSplitter` escrow → backend verifies/submits → invoice `paid`/`paymentEscrow: true`/`payerAddress` → `record_received_and_split` → `splitStatus: succeeded` and UI links both tx hashes; admin refund path (`EscrowRefunds` / `POST /api/stellar-pay {action:"refund"}`) cancels pending/unrecorded escrow via `cancel_payment` to stored client payer.
  - Verification: at least one documented testnet USDC invoice payment + one documented split transaction (70% vendor / 30% collaborator; or 100% vendor when no collaborator) with Stellar Expert transaction links, matching balances, and Firestore fields `paymentTxHash`, `paymentEscrow`, `payerAddress`, `splitTxHash`, `splitStatus == "succeeded"`; if collaborator is Pollar-provisioned, `pollarWalletAddress`/`pollarSplitTxHash` recorded. A controlled refund test should verify `cancel_payment` returns funds to stored client payer and writes `audit_logs/refund-<invoiceId>`.
  - Note: the currently deployed testnet `PaymentSplitter` predates the new ABI and causes `503 split_unavailable` until rebuilt/redeployed with the current source and env IDs updated; live testnet evidence is still pending.

- [ ] **1.3 Real x402 agent demo end-to-end** — **#139** (depends on **#143** for CLI/output)
  - Backend exposes a real x402 provider endpoint (`/api/x402/:service`) that returns **HTTP 402 Payment Required** with payment headers (`X-Payment-Amount`, `X-Payment-Asset`, `X-Payment-Destination`, `X-Payment-Memo-Hash`, `X-Payment-Order-Id`, `X-Payment-Network`) and returns `200 OK` with actual service content after a valid `X-Payment: <txHash>` retry + order ID (implemented in source).
  - `/agent-x402-demo` performs request → 402 → Stellar payment → retry → 200, displays the HTTP exchange log and confirmed content, and links the transaction on Stellar Expert (implemented in source; testnet-only).
  - CLI `npx tsx ai/agent.ts marketing-plan` (or `npm --prefix ai start -- marketing-plan`) runs end-to-end and prints the service output (5-bullet marketing brief / 10-line sales script / contract draft) with no hardcoded secrets (implemented in source).
  - Verification: recorded testnet tx hash + Stellar Expert link; automated tests for 402 headers, successful retry, replay rejection, outputs pass in backend tests, but manual browser/CLI run and README example evidence are still pending.

- [ ] **1.4 README overhaul** — **#132**
  - README includes: hero with project name, one-sentence description, live demo link/badge (`https://ai-bora-stellar.vercel.app`) and testnet explorer badge; architecture diagram clearly showing money flow; tech stack table; quick start that a new developer can complete in **under 10 minutes**; all 3 contract addresses with Stellar Expert links; test commands for contracts/backend/Firestore emulator/frontend lint+build; docs links; x402 overview + CLI example; mainnet checklist summary; security/admin bootstrap/magic-link notes.
  - Verification: renders on GitHub with no broken local image/link; fresh-clone quick-start timed by someone other than the author (<10 min); reviewer checklist signed by Jenny (pending). README now documents implemented x402/escrow/EUR/Bóveda/security/CI behavior and links the supporting docs.

- [ ] **1.5 Five passing tests per contract**
  - `(cd contracts && cargo test --locked --workspace)` passes with **0 failures**, and each of the three core contracts has **≥5 tests** covering its critical paths (PaymentSplitter: escrow/atomic split/cancel/auth/double-execute/H1 guard; ProposalRegistry: store/update transitions/verify/auth/TTL; AgentRegistry: register/rates/payment/admin checks/deactivate/service prices).
  - Current workspace inventory: **65 tests** — PaymentSplitter 29 (incl. 70/30 precision, configurable bps/update future-only, escrow/atomic split/cancel/refund-to-payer/received-deposit solvency/concurrency, H1 create-only guard, `PaymentStatus` enum/`get_payment_status`/metadata #152), ProposalRegistry 9 (lifecycle transitions, strict lowercase `update_status`, `ProposalStatus`/metadata #152), AgentRegistry 18 (legacy profile plus id-based register/verify/owner-only deactivate, plus `record_payment(admin, agent, amount, reference, tx_hash)` unique reference/validation/authorization/event/overflow/views #153), Bóveda 9 (32-byte min/errors/claim/cancel/init). Verification: command output + CI `contracts` job green on the release commit including release WASM build + expected-interface check (re-run/recheck on merged main).

### Tranche #1 acceptance criteria

- [ ] All five deliverables checked with evidence (contract IDs, tx hashes, CI run, README commit) linked in issues and summarized in the Tranche #1 review.
- [ ] No critical open security regression introduced by Tranche #1 work; known open audit items (#120–#129) remain documented in [THREAT_MODEL.md](THREAT_MODEL.md).
- [ ] Jenny has reviewed and signed off on the MVP demo and README.

---

## Tranche #2 — Testnet expansion

**Goal:** Harden security and complete the testnet product loop, including collaborator fiat off-ramp, monitoring, EUR conversion, Firestore access controls, and a real E2E/API/rules test suite.

### Deliverables

- [ ] **2.1 Pollar off-ramp end-to-end** — **#123 (Pollar split), #136**
  - Collaborator receives the 30% USDC split in a Pollar custodial wallet, opens `/collaborator/:id`, signs in with Pollar email OTP, sees the balance, requests an off-ramp quote, creates an off-ramp, completes required KYC (where applicable), and reaches a terminal status (`completed`; failures/expired/cancelled handled visibly).
  - Verification: one documented end-to-end testnet/staging run with split tx hash + Pollar off-ramp transaction ID/status; `/api/pollar-register` and `/api/pollar-verify` reject unauthenticated requests (401) and rate-limit abuse (429); if Pollar sandbox/provider limits block a full fiat payout, document the exact blocked step and obtain written acceptance from Jenny rather than marking it silently.

- [ ] **2.2 Threat model and security baseline** — **#136**
  - `docs/THREAT_MODEL.md` contains assets, threat actors, threat matrix covering **#120–#129**, #139/#143, and **#145–#154** (T1–T34, including CSP, wallet UX, Firestore schemas, network overrides, toolchain, signing/reconcile, ABI/metadata, agent accounting, release process) with honest status, **MON-01–MON-10** monitoring rules (including reconcile cron/signing audit), and incident response/key rotation procedures (incl. `CRON_SECRET`).
  - Verification: reviewed and signed off by Jenny (pending box in the document checked); all audit items (#120–#129, #139, #143, #145–#154) linked with honest implementation status; external deployment/monitoring/manual items still marked pending.

- [ ] **2.3 Monitoring plan implemented**
  - At least **3 concrete alerting rules from `docs/THREAT_MODEL.md`** are actually configured (not just documented): Horizon large/unexpected payment alert, split failure/pending alert, Firebase/auth anomaly alert, Vercel error-rate/smoke alert, plus weekly Firestore payments review scheduled.
  - Verification: alert configuration files/screenshots or runbook links recorded; each rule tested with a synthetic trigger or dry-run and alert received at `geral@aibora.pt`; weekly review checklist created and first review completed.

- [ ] **2.4 EUR→USDC exchange-rate fix** — **#124**
  - Implemented in source: new invoices default to `currency: "EUR"`; `/api/exchange-rate` proxies Coinbase spot (no new env); invoice stores `amountEUR`, `amountUSDC`, `exchangeRate`, `rateTimestamp`, `rateSource`; checkout/payment re-fetch live rate and reject >2% drift (`409`), missing/inconsistent data (`422`), upstream failures (`503`); frontend shows both EUR and converted USDC with rate source/time; legacy USD/missing currency remain 1:1.
  - Verification: unit/stellar-pay tests for conversion/rounding/2% rejection exist; one manual testnet invoice demonstrating stored fields and UI display is still pending (document in issue evidence). Rate source documented in [EXCHANGE_RATE.md](EXCHANGE_RATE.md)/README.

- [ ] **2.5 `salesRep` security fixes** — **#122, #126**
  - Implemented in source/tests: #122 Firestore rules restrict client reads to admin/assigned owner/client owner with admin-only writes, invoice updates require admin or creator and freeze server fields (emulator tests cover cross-rep read/amount mutation); #126 commission writes admin-only and `paid` requires admin `approvedBy`/`approvedAt` (emulator tests cover self-edit denied + approval audit); `/api/commission-approve` writes audit logs.
  - Verification: CI emulator test suite (`firestore-rules` job) and rules diff reviewed/signed off (manual review pending).

- [ ] **2.6 20+ end-to-end tests** — **#137**
  - **Soroban integration tests (Rust):** present in workspace (**65 total tests**: 29 `payment_splitter`, 18 `agent_registry`, 9 `boveda`, 9 `proposal_registry`) including `full_lifecycle_create_split_verify`, `concurrent_payments_do_not_interfere`, `split_ratio_update_affects_next_payment_only`, received-deposit escrow/refund/solvency/guard tests, status-enum/metadata tests (#152), and AgentRegistry reference/tx-hash accounting tests (#153).
  - **Backend API tests (Jest/Node):** present in workspace (last local run **47 unit + 58 stellar + 6 local = 111**) covering `/api/stellar-pay` GET/POST/ownership/unauth, quote-request success/validation/rate-limit, x402 402/retry/replay/output, EUR conversion/drift, refund eligibility/audit, admin-claim two-factor, Bóveda claim, network config defaults/overrides/cross-network/mainnet strict validation (#148), sign-and-submit mainnet opt-in/rate-limit/audit hygiene (#150), and reconcile-splits auth/metrics/alerts/webhook/guarded-retry (#150).
  - **Firestore rules tests (emulator):** present in workspace (**59 tests / 5 suites** at last run) covering salesRep cross-rep client/invoice isolation, commission self-edit denial/paid approval metadata, `payment.create` requires `payerId == request.auth.uid`, magic-link 5-min fragment token reuse 401, backend-write-only audit/job collections, and schema validation for `stellar_wallets`/`payments`/`delegation_requests` (#147).
  - **Frontend smoke checklist:** `docs/TEST_CHECKLIST.md` documents all 7 items but is **not yet manually verified in a browser**; `/services` USDC prices/detail/sidebar USDC total and 3-step quote success UI are still absent from the current source (items 1, 2, 3, 5 blocked), while `/agent-x402-demo` x402 exchange log/content is implemented in source. New wallet UX/CSP preview checks are also documented as manual pending (#145/#146).
  - Verification: **≥20 automated E2E/API/rules/integration cases** are present and passing locally at last run; CI runs all suites on every PR (`contracts` incl. expected-interface check, `lint-back`/backend tests, `firestore-rules`, `lint-front`, `lint-ai`, `gitleaks`, `commit-quality`); manual browser smoke checklist and CI green re-check remain pending.
  - Baseline inventory note: automated case counts exceed the ≥20 target, but acceptance also requires the completed manual smoke checklist.

- [ ] **2.7 Release hardening batch (#145–#154)** — **#144, #145, #146, #147, #148, #149, #150, #151, #152, #153, #154**
  - Implemented in source with automated tests/docs: single CSP source + removed meta/`unsafe-eval` and exact origins (#145, [CSP.md](CSP.md)); Freighter disconnect no-reload/network mismatch/XLM balance states (#146); Firestore schema validation for wallets/payments/delegation requests (#147); validated network overrides + strict mainnet requirements (#148); pinned Rust 1.95.0/`wasm32v1-none` + Stellar CLI 30.0.1 in CI (#149, [RUST_TOOLCHAIN.md](RUST_TOOLCHAIN.md)); hardened signing endpoint + scheduled split reconciliation cron with metrics/alerts/webhook (#150, [SIGNING_ENDPOINT.md](SIGNING_ENDPOINT.md), [SPLIT_RECONCILIATION_RUNBOOK.md](SPLIT_RECONCILIATION_RUNBOOK.md)); optional Bóveda `check-deployment.mjs` + expected-interface manifest/CI check (#151, [CONTRACT_INTERFACES.md](CONTRACT_INTERFACES.md)); status enums + `contract_version`/`contract_info` metadata (#152); AgentRegistry unique reference/tx-hash accounting (#153); roadmap/release checklist (#144/#154, [ROADMAP.md](ROADMAP.md), [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md)).
  - Verification: local suites pass (65 Rust / 111 backend / 59 emulator); remaining blockers are **external/manual**: contract redeploy with current ABI, Vercel secrets/deployed preview, production cron/webhook/alert config, deployed-preview CSP/wallet checks, mainnet deployment, manual browser smoke (#137), demo video (#130), internal MILESTONES note decision, and Jenny review.

### Tranche #2 acceptance criteria

- [ ] All seven deliverables checked with evidence (test outputs, CI run links, screenshots/alert configs, Pollar run IDs, review sign-offs).
- [ ] Security issues #122, #124, #126 (and #136 docs/monitoring) closed or explicitly accepted; #121/#123/#125/#127/#129 and #145–#153 status updated honestly in [THREAT_MODEL.md](THREAT_MODEL.md).
- [ ] CI required checks pass on `main`; no critical open security issue without a written mainnet block.
- [ ] Jenny has reviewed and signed off on Tranche #2.

---

## Tranche #3 — Mainnet launch

**Goal:** Launch the three contracts on Stellar mainnet with real USDC payments, live on-chain metrics, real users, and a public explanation of the Stellar value proposition.

### Deliverables

- [ ] **3.1 All 3 core contracts live on Stellar mainnet** — **#131**, prerequisite **#125** (`STELLAR_NETWORK`), **#121**, **#120**
  - Prerequisites: #125/#148 mainnet mode merged and verified (single `STELLAR_NETWORK`, validated overrides, no hardcoded testnet paths in production, Friendbot disabled, mainnet contract IDs required); #121 admin-claim second factor/rate limit/audit logs merged and verified; #120 configurable split ratio decided and tested; release WASM build + `verify-expected-interface.mjs --all --wasm-dir contracts/target/deploy` green on the release commit (#149/#151); #145–#153 hardening fixes deployed/verified as applicable; other #120–#129 items closed or risk-accepted; [MAINNET_CHECKLIST.md](MAINNET_CHECKLIST.md) completed and signed.
  - Deployment: `PaymentSplitter`, `ProposalRegistry`, `AgentRegistry` deployed on Stellar mainnet with funded deployer/admin wallets at the current ABI (`PaymentStatus`/`ProposalStatus` enums + `contract_version`/`contract_info`, AgentRegistry `record_payment(admin, agent, amount, reference, tx_hash)`; optional hardened Bóveda from `aibora_boveda.wasm`); all mainnet contract IDs added to README, backend Vercel env, and frontend config; mainnet interfaces verified on Stellar Expert and with `check-deployment.mjs` (+ `BOVEDA_CONTRACT_ID` if used).
  - Verification: Stellar Expert mainnet links (`https://stellar.expert/explorer/public/contract/<ID>`) show deployed contracts and expected admin/interface/status enums/metadata; `STELLAR_NETWORK=mainnet` production build points all endpoints to mainnet; `MAINNET_CHECKLIST.md` all required boxes checked.

- [ ] **3.2 Record 10+ real USDC transactions on mainnet**
  - At least **10 confirmed real USDC payment transactions** processed through `PaymentSplitter` on Stellar mainnet (including at least one 70/30 or configured-bps collaborator split), each with tx hash recorded and reconciled to Firestore invoices and on-chain balances.
  - Verification: table of ≥10 mainnet tx hashes with Stellar Expert links, amounts, invoice IDs and split outcomes; totals reconcile between Horizon/Soroban and Firestore; no stuck `pending`/`failed` splits.

- [ ] **3.3 On-chain metrics dashboard** — **#138**
  - Public `/metrics` page or expanded landing metrics section displays at least **4 live metrics** sourced from actual Horizon/Soroban/Firestore data (e.g., total USDC processed through PaymentSplitter, number of unique paying agents, registered agents in AgentRegistry, proposals anchored in ProposalRegistry, confirmed split transactions) — not hardcoded.
  - Verification: metrics update on page load/refresh from live sources; numbers match Stellar Expert/Horizon/Firestore spot checks; each metric links to verifiable on-chain activity; UI reviewed by Jenny.

- [ ] **3.4 Three real users**
  - At least **3 distinct real users** (outside the core team) complete a real production flow (client invoice payment and/or collaborator Pollar payout) on mainnet, with consent to record anonymized evidence and feedback.
  - Verification: user IDs/names recorded privately (not necessarily in public repo), transaction hashes and flow completed, feedback collected; support incidents (if any) resolved.

- [ ] **3.5 “Why Stellar” section on the site** — **#142**
  - Landing page has a “Why Stellar?” section between “How it works” and “Live activity” explaining banks vs generic crypto vs Stellar, including: settlement in 5 seconds/finality, near-zero fees, native USDC via Circle, programmable Soroban escrow, AI-native agent wallets/payments, and Pollar SEP-24 global off-ramps; explains why AI agents specifically need this.
  - Verification: section exists in source (`WhyStellar.tsx`) with comparison and AI-agent rationale; real mainnet transaction links, production visibility, and Jenny review remain pending after mainnet deployment.

### Tranche #3 acceptance criteria

- [ ] Stellar mainnet contracts deployed and verified for all 3 core contracts; production frontend/backend configured for mainnet (`STELLAR_NETWORK=mainnet`) and smoke-tested.
- [ ] ≥10 real mainnet USDC transactions recorded/reconciled, ≥3 real users onboarded, metrics dashboard live with ≥4 real metrics, Why Stellar section live with real transaction links.
- [ ] [MAINNET_CHECKLIST.md](MAINNET_CHECKLIST.md) complete; all #120–#129 audit items and #145–#153 hardening items closed or signed risk-accepted; incident response/monitoring active (incl. reconcile cron/signing audit alerts); Vercel secrets/deployed preview/CI green, manual smoke (#137), demo video (#130), internal MILESTONES note decision, and Jenny sign-off completed.
- [ ] Any follow-up issues (e.g., new ABI/docs updates, post-launch monitoring findings) logged and assigned.

---

## Overall acceptance criteria for this plan

- [ ] Three tranches defined with specific, measurable, verifiable deliverables and checkbox gates (this document).
- [ ] Links to related issues present: **#120–#132, #135–#144, #145–#154**.
- [ ] Budget percentages match the approved allocation (40/25/20/10/5 = 100%).
- [ ] Reviewed by Jenny before use as the public/internal working plan (pending).

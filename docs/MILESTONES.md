# AI BORA — Internal Milestones

> **Internal planning document — not a public submission.** This file is the working release plan for the team (issue **#144** originally called this document `ROADMAP.md`). It is organized into three tranches with measurable, verifiable deliverables. Check a box only when the stated verification has been performed and evidence is linked; security/mainnet gates cannot be waived without a written risk acceptance from Jenny.
>
> Baseline snapshot: 2026-12-18. Related: [Architecture](ARCHITECTURE.md) · [Threat model](THREAT_MODEL.md) · [Mainnet checklist](MAINNET_CHECKLIST.md) · [Test checklist](TEST_CHECKLIST.md)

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
  - Verification: three testnet contract IDs published in README with Stellar Expert links; `stellar contract info interface --network testnet --contract-id <ID>` matches the locally built WASM interface (`contracts/check-deployment.mjs` passes with all three env vars); `PaymentSplitter` admin is the intended vendor/admin address; deployment tx hashes recorded in the issue.
  - Baseline note: testnet IDs currently listed in README (`CCP4JPWI…`, `CBUTZRV7…`, `CCXDYLNI…`); re-verify interface/ownership before checking.

- [ ] **1.2 End-to-end client invoice payment flow works on testnet** — **#123**
  - Flow: select service(s) → request quote/onboarding → invoice + payment link → sign in (magic link) → `/payment/:id` → connect Freighter → sign USDC payment → backend confirms → invoice `paid` → collaborator split via `PaymentSplitter` → `splitStatus: succeeded` and UI links both tx hashes.
  - Verification: at least one documented testnet USDC invoice payment + one documented split transaction (70% vendor / 30% collaborator) with Stellar Expert transaction links, matching balances, and Firestore fields `paymentTxHash`, `splitTxHash`, `splitStatus == "succeeded"`; if collaborator is Pollar-provisioned, `pollarWalletAddress`/`pollarSplitTxHash` recorded.
  - Note: current main's checkout pays the vendor then executes `create_and_execute_split`; if #123 escrow changes the flow before sign-off, verify the updated flow and update acceptance evidence.

- [ ] **1.3 Real x402 agent demo end-to-end** — **#139** (depends on **#143** for CLI/output)
  - Backend exposes a real x402 provider endpoint (`/api/x402/:service`) that returns **HTTP 402 Payment Required** with payment headers (`X-Payment-Amount`, `X-Payment-Asset`, `X-Payment-Destination`, `X-Payment-Memo-Hash`) and returns `200 OK` with actual service content after a valid `X-Payment: <txHash>` retry.
  - `/agent-x402-demo` performs request → 402 → Stellar payment → retry → 200, displays the HTTP exchange log and confirmed content, and links the transaction on Stellar Expert.
  - CLI `npx tsx ai/agent.ts marketing-plan` runs end-to-end and prints the service output (e.g., 5-bullet marketing brief) with no hardcoded secrets.
  - Verification: recorded testnet tx hash + Stellar Expert link; automated/manual test showing 402 headers, successful retry, and replay rejection; README includes expected CLI output.

- [ ] **1.4 README overhaul** — **#132**
  - README includes: hero with project name, one-sentence description, live demo link/badge (`https://ai-bora-stellar.vercel.app`) and testnet explorer badge; architecture diagram clearly showing money flow; tech stack table; quick start that a new developer can complete in **under 10 minutes**; all 3 contract addresses with Stellar Expert links; test commands for contracts/backend/Firestore emulator/frontend lint+build; docs links; x402 overview + CLI example; mainnet checklist summary; security/admin bootstrap/magic-link notes.
  - Verification: renders on GitHub with no broken local image/link; fresh-clone quick-start timed by someone other than the author (<10 min); reviewer checklist signed by Jenny.

- [ ] **1.5 Five passing tests per contract**
  - `cargo test --workspace --manifest-path contracts/Cargo.toml` passes with **0 failures**, and each of the three core contracts has **≥5 tests** covering its critical paths (PaymentSplitter: escrow/atomic split/cancel/auth/double-execute/H1 guard; ProposalRegistry: store/update transitions/verify/auth/TTL; AgentRegistry: register/rates/payment/admin checks/deactivate/service prices).
  - Baseline inventory in current main: PaymentSplitter 9 tests, ProposalRegistry 5 tests, AgentRegistry 7 tests, Bóveda 7 tests. Verification: command output + CI `contracts` job green on the release commit.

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
  - `docs/THREAT_MODEL.md` contains assets, threat actors, threat matrix covering **#120–#129** (including #128 Bóveda, #121 admin claim, #122/#126 salesRep, #123 vendor key, #124 EUR, #125 mainnet mode, #127 magic link, #129 CI) with honest status, ≥3 concrete monitoring rules, and incident response/key rotation procedures.
  - Verification: reviewed and signed off by Jenny (pending box in the document checked); all open items linked to tracking issues.

- [ ] **2.3 Monitoring plan implemented**
  - At least **3 concrete alerting rules from `docs/THREAT_MODEL.md`** are actually configured (not just documented): Horizon large/unexpected payment alert, split failure/pending alert, Firebase/auth anomaly alert, Vercel error-rate/smoke alert, plus weekly Firestore payments review scheduled.
  - Verification: alert configuration files/screenshots or runbook links recorded; each rule tested with a synthetic trigger or dry-run and alert received at `geral@aibora.pt`; weekly review checklist created and first review completed.

- [ ] **2.4 EUR→USDC exchange-rate fix** — **#124**
  - At payment time the backend fetches an auditable EUR/USD rate from a documented source, converts the invoice amount, and stores `amountEUR`, `amountUSDC`, `exchangeRate`, and `rateTimestamp` on the invoice record.
  - Frontend shows both original EUR and converted USDC (e.g., “€100.00 (≈ 109.00 USDC)”) before client confirmation; backend rejects payment if the rate moved more than **2%** from invoice creation (tolerance/slippage check).
  - Verification: unit tests for conversion, rounding and >2% rejection; one testnet invoice demonstrating stored fields and UI display; rate source documented in README/architecture.

- [ ] **2.5 `salesRep` security fixes** — **#122, #126**
  - #122: Firestore rules restrict `clients` read to admins, assigned owner, or client owner; client writes admin-only; invoice updates require creator or admin; emulator tests prove a rep cannot read another rep's clients or mutate another rep's invoice `totalAmount`/`clientId`/assignment.
  - #126: Firestore rules allow commission writes only by admin (never the `salesRep` subject), require explicit admin approval field, and audit-log who approved each payout; emulator test proves a rep self-edit gets `permission-denied`.
  - Verification: Firestore emulator test suite passes in CI (`firestore-rules` job) with the new tests; diff reviewed and linked to issues.

- [ ] **2.6 20+ end-to-end tests** — **#137**
  - **Soroban integration tests (Rust):** `full_lifecycle_create_split_verify`, `concurrent_payments_do_not_interfere`, `split_ratio_update_affects_next_payment_only` (plus existing unit tests).
  - **Backend API tests (Jest/Node):** `/api/stellar-pay` GET invoice details for valid paymentLinkId, POST valid XDR returns confirming/paid, POST rejects unauthenticated; `quote-request` POST creates Firestore record and returns success, duplicate/rate-limit behavior; auth/security cases.
  - **Firestore rules tests (emulator):** salesRep cannot read clients outside own scope, cannot edit another rep's invoice, cannot edit own commission, `payment.create` requires `payerId == request.auth.uid`.
  - **Frontend smoke checklist:** `docs/TEST_CHECKLIST.md` has all 7 items manually verified and signed with commit/date/browser/evidence.
  - Verification: **≥20 automated E2E/API/rules/integration test cases** passing in CI with 0 failures; CI runs all suites on every PR (`contracts`, `lint-back`/backend tests, `firestore-rules`, `lint-front`, `lint-ai`, `gitleaks`); smoke checklist completed.
  - Baseline inventory note: counts of current suites exist; the acceptance target is ≥20 **automated** cases added/covering the listed scenarios plus completed manual checklist.

### Tranche #2 acceptance criteria

- [ ] All six deliverables checked with evidence (test outputs, CI run links, screenshots/alert configs, Pollar run IDs, review sign-offs).
- [ ] Security issues #122, #124, #126 (and #136 docs/monitoring) closed or explicitly accepted; #121/#123/#125/#127/#129 status updated honestly in [THREAT_MODEL.md](THREAT_MODEL.md).
- [ ] CI required checks pass on `main`; no critical open security issue without a written mainnet block.
- [ ] Jenny has reviewed and signed off on Tranche #2.

---

## Tranche #3 — Mainnet launch

**Goal:** Launch the three contracts on Stellar mainnet with real USDC payments, live on-chain metrics, real users, and a public explanation of the Stellar value proposition.

### Deliverables

- [ ] **3.1 All 3 core contracts live on Stellar mainnet** — **#131**, prerequisite **#125** (`STELLAR_NETWORK`), **#121**, **#120**
  - Prerequisites: #125 mainnet mode merged and verified (single `STELLAR_NETWORK`, no hardcoded testnet paths in production, Friendbot disabled, mainnet contract IDs required); #121 admin-claim second factor/rate limit/audit logs merged and verified; #120 configurable split ratio decided and tested; other #120–#129 items closed or risk-accepted; [MAINNET_CHECKLIST.md](MAINNET_CHECKLIST.md) completed and signed.
  - Deployment: `PaymentSplitter`, `ProposalRegistry`, `AgentRegistry` deployed on Stellar mainnet with funded deployer/admin wallets; all three mainnet contract IDs added to README, backend Vercel env, and frontend config; mainnet interfaces verified on Stellar Expert.
  - Verification: Stellar Expert mainnet links (`https://stellar.expert/explorer/public/contract/<ID>`) show deployed contracts and expected admin/interface; `STELLAR_NETWORK=mainnet` production build points all endpoints to mainnet; `MAINNET_CHECKLIST.md` all required boxes checked.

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
  - Verification: section visible on production landing page; every factual claim checked against source/docs; includes Stellar Expert link(s) to **real mainnet transactions** proving it works; reviewed by Jenny.

### Tranche #3 acceptance criteria

- [ ] Stellar mainnet contracts deployed and verified for all 3 core contracts; production frontend/backend configured for mainnet (`STELLAR_NETWORK=mainnet`) and smoke-tested.
- [ ] ≥10 real mainnet USDC transactions recorded/reconciled, ≥3 real users onboarded, metrics dashboard live with ≥4 real metrics, Why Stellar section live with real transaction links.
- [ ] [MAINNET_CHECKLIST.md](MAINNET_CHECKLIST.md) complete; all #120–#129 audit items closed or signed risk-accepted; incident response/monitoring active; Jenny signs off production launch.
- [ ] Any follow-up issues (e.g., new ABI/docs updates, post-launch monitoring findings) logged and assigned.

---

## Overall acceptance criteria for this plan

- [ ] Three tranches defined with specific, measurable, verifiable deliverables and checkbox gates (this document).
- [ ] Links to related issues present: **#120–#132, #135–#139, #142–#144**.
- [ ] Budget percentages match the approved allocation (40/25/20/10/5 = 100%).
- [ ] Reviewed by Jenny before use as the public/internal working plan (pending).

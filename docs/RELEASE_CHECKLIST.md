# AI BORA — Release Checklist (Issue #154)

> **Purpose:** Single pre-release verification checklist to confirm a release is usable from a clean clone before publishing. This file should be re-run on the exact release commit; record evidence in the table below and link the CI run. The `summary` job in `.github/workflows/ci.yml` links to this checklist and prints every CI job result.
>
> **Status snapshot:** 2026-12-18 · merged working tree through #144–#154 and technical fixes #166–#189 plus #53 (release docs/toolchain pin + CSP, wallet UX, Firestore schemas/indexes/TTL config validation, network env validation, signing/reconcile hardening, deployment/ABI verification, contract status enums/metadata, agent accounting, API security headers, cancelable agent demo, landing/UI/accessibility responsive fixes, optional x402 LLM fallback, testnet legacy ProposalRegistry compatibility, repo hygiene, secret-history audit, business-model doc). Local automated runs below were executed on this working tree; they must be re-run on the final release commit.
>
> **Legend:** `[x]` verified with evidence · `[ ]` not verified / blocked / partial — do **not** check a box without recording evidence (date + command/output/link). Owners: **Rob** = engineering lead; **Jenny** = founder/release approver; **Ops** = repository/Vercel admin.
>
> **Related:** [Roadmap](ROADMAP.md) · [Rust toolchain](RUST_TOOLCHAIN.md) · [Repo hygiene](REPO_HYGIENE.md) · [Firestore operations](FIRESTORE_OPERATIONS.md) · [Business model](BUSINESS_MODEL.md) · [Secret history audit](SECRET_HISTORY_AUDIT.md) · [Test checklist](TEST_CHECKLIST.md) · [Mainnet checklist](MAINNET_CHECKLIST.md) · [Threat model](THREAT_MODEL.md) · [CI deploy](CI_DEPLOY.md) · [README](../README.md)

## Release checklist status

| # | Required item | Status | Verified evidence (2026-12-18) / current blocker | Owner |
|---|---|---|---|---|
| 1 | `cargo test --workspace` passes | `[x]` | **Tests + local pinned build verified:** Rust `1.95.0` / `wasm32v1-none` from `contracts/rust-toolchain.toml` and `soroban-sdk = "=30.0.0"`; `cd contracts && cargo test --locked --workspace` → **65 passed, 0 failed** (29 `payment_splitter`, 18 `agent_registry`, 9 `boveda`, 9 `proposal_registry`). Local `stellar contract build --locked --out-dir target/deploy` with exact Stellar CLI **30.0.1** + `node contracts/verify-expected-interface.mjs --all --wasm-dir contracts/target/deploy` passed. CI re-runs build + expected-interface check on the release commit; live deployment verification remains pending (#167). | Rob |
| 2 | Backend tests and Firestore emulator tests pass | `[x]` | **Verified locally:** `npm --prefix back run lint && npm --prefix back test` → **53 unit + 74 stellar + 6 local = 133 passed**; `npx firebase emulators:exec --only firestore --project demo-ai-bora "npm --prefix back run test:rules"` → **59 passed** (5 suites; CI uses Java 21). `node scripts/validate-firestore-config.mjs` → **14 composite indexes, 0 field overrides**; CI runs this validation before emulator tests. Includes #170/#176/#178/#186 coverage plus network/signing/reconcile (#148/#150) and schema hardening (#147). | Rob |
| 3 | Frontend build and lint pass | `[x]` | **Verified locally:** `npm --prefix front run lint` (`tsc --noEmit`) clean; `npm --prefix front run build` (Vite production build) succeeded (only large-chunk warnings); `npm --prefix ai run lint` clean. CSP local check: `front/index.html` has no `Content-Security-Policy` meta tag; single policy is in `front/vercel.json` with no `'unsafe-eval'` and includes `https://sdk.api.pollar.xyz` (#145). API security headers verified by backend/local tests and configured in `back/vercel.json` (#178); responsive layout verified at 375/800/1280 px (#184); modal accessibility focus trap/Escape/restore implemented (#53). Deployed-preview CSP/API-header/browser checks remain manual/pending (#137/#167). | Rob |
| 4 | Clean-clone setup works with documented environment variables | `[ ]` | **Partial / docs only:** `README.md` quick start and `front/.env.example`, `back/.env.example`, `ai/.env.example` document all required env vars/templates; README/docs index links all supporting docs including `CONTRACT_INTERFACES.md`, `SIGNING_ENDPOINT.md`, `SPLIT_RECONCILIATION_RUNBOOK.md`, `FIRESTORE_OPERATIONS.md`, `BUSINESS_MODEL.md`, `REPO_HYGIENE.md`, `SECRET_HISTORY_AUDIT.md`, `LLM_GENERATION.md`, `PROPOSAL_REGISTRY_STATUS.md`, `CSP.md`, `AGENT_ACCOUNTING.md`, `BOVEDA_DEPLOYMENT.md`, `ROADMAP.md`, `RELEASE_CHECKLIST.md`, `RUST_TOOLCHAIN.md`. A timed fresh clone → install → copy env → run dev servers flow was **not executed** in this pass (needs test credentials/services). Must be run and timed (<10 min goal) before release. | Rob / Jenny |
| 5 | `/api/ping` returns 200 in deployed preview | `[ ]` | **BLOCKED (#167):** not verified in a deployed preview. Local `/api/ping` handler passes `test:local`, but the CI `deploy` job requires repository secrets `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_FRONT_PROJECT_ID`, `VERCEL_BACK_PROJECT_ID`, which are missing/not configured in GitHub Actions (#129/#167). No verified production/preview smoke run exists from this pass. | Rob / Ops (#129/#167) |
| 6 | Full service → quote → invoice → wallet → split flow works on testnet | `[ ]` | **BLOCKED:** code + automated tests exist (#123/#124), the landing USDC card is marked **redeploy pending/not live** (#162/#189), but the last deployed testnet `PaymentSplitter` (`CCP4JPWI…`) predates the current source ABI (constructor `(admin, split_bps)`, received-deposit/refund functions, `PaymentStatus` enum + `contract_version`/`contract_info`) and checkout returns `503 split_unavailable`. ProposalRegistry anchoring works on testnet only via permissionless legacy compatibility (#170; best-effort, open-write) and still needs a current-ABI redeploy for admin-gated writes/mainnet; Bóveda v2 funded deploy is also pending (#171/#172). Contracts must be rebuilt/redeployed with the pinned toolchain + Stellar CLI 30.0.1 (and expected-interface/manifest + `check-deployment.mjs` verified) and backend/frontend env IDs updated before a live flow can run. Manual browser verification (#137) is also pending/unverified. | Rob / Jenny (#123, #131, #137, #170, #171, #172) |
| 7 | Agent demo produces a verifiable transaction hash | `[ ]` | **Code complete; live run pending/blocked:** x402 provider (`/api/x402/:service`), `/agent-x402-demo`, and CLI are implemented in source (#139/#143) with automated 402/retry/replay/output tests passing; the demo now has a 30 s per-request/overall timeout, Cancel button, dynamic network label, exact timeout/cancel messages (#181), and optional server-side LLM fallback with deterministic templates (#176). No live testnet tx hash has been recorded in this pass; requires deployed/local backend with `VENDOR_PUBLIC` + Firebase Admin credentials + Horizon/Friendbot access, and manual browser verification (#137). Record the 64-hex tx hash + Stellar Expert testnet link. | Rob / Jenny (#137, #130) |
| 8 | Demo video and README links are current | `[ ]` | **PENDING/BLOCKED:** no demo video has been recorded or uploaded yet (#130; [DEMO_VIDEO_SCRIPT.md](DEMO_VIDEO_SCRIPT.md) is script only, README says pending upload). README docs links were updated for all supporting docs (including `FIRESTORE_OPERATIONS.md`, `BUSINESS_MODEL.md`, `REPO_HYGIENE.md`, `SECRET_HISTORY_AUDIT.md`, `LLM_GENERATION.md`, `PROPOSAL_REGISTRY_STATUS.md`), but the item cannot pass until the video URL is added and README/repo links are verified current on the release commit. | Jenny / Rob (#130) |
| 9 | No secrets, private keys, or internal notes in tracked files | `[ ]` | **Partial:** tracked files contain no real secrets/private keys — local `gitleaks 8.30.1` snapshot scan of tracked files found no leaks; historical commit `f8674ef` test placeholder classified as a non-credential test fixture with exact `.gitleaksignore` fingerprint, no history rewrite/rotation required (#177, [SECRET_HISTORY_AUDIT.md](SECRET_HISTORY_AUDIT.md)); tracked env files are only `front/.env.example`, `back/.env.example`, `ai/.env.example` with placeholder values; no `.env`/`.env.local`/key files tracked. **Internal notes blocker:** `docs/MILESTONES.md` is explicitly marked "Internal planning document — not a public submission" and includes team/budget details in the tracked public repo; Jenny/Rob must confirm whether to publish it, move it, or scrub it before release. | Jenny / Rob |

## Verification commands

Run from the repository root on the release commit (record outputs/links in the evidence table below):

```bash
# 0. Toolchain pin (Node 22.12.0 exact; Rust 1.95.0 + wasm32v1-none;
#    Stellar CLI 30.0.1; @stellar/stellar-sdk 17.4.0; soroban-sdk = "=30.0.0")
node --version
cd contracts
rustup show active-toolchain
rustc --version
stellar --version
# Expected: Node 22.12.0 (CI/.nvmrc), rustc 1.95.0 overridden by contracts/rust-toolchain.toml, stellar 30.0.1

# 1. Soroban contract tests (workspace: 4 crates; expected 65 passed, 0 failed)
cargo test --locked --workspace

# WASM release build (needs exact Stellar CLI 30.0.1; v30+ required)
stellar contract build --locked --out-dir target/deploy
ls -l target/deploy/*.wasm   # payment_splitter, proposal_registry, agent_registry, aibora_boveda
cd ..
# Expected-interface check (same command CI runs after the release build;
# verifies ProposalRegistry/PaymentSplitter typed signatures, status enums,
# structs, and events against contracts/expected-interfaces.json)
node contracts/verify-expected-interface.mjs --all --wasm-dir contracts/target/deploy

# 2. Backend lint + tests (expected 53 unit + 74 stellar + 6 local = 133)
#    + Firestore config validation + emulator rules tests (59 tests / 5 suites)
npm --prefix back run lint
npm --prefix back test
node scripts/validate-firestore-config.mjs
npm ci
npx firebase emulators:exec --only firestore --project demo-ai-bora \
  "npm --prefix back run test:rules"

# 3. Frontend typecheck + production build; AI agent typecheck; CSP/API-header checks
npm --prefix front run lint
npm --prefix front run build
npm --prefix ai run lint
! grep -i 'Content-Security-Policy' front/dist/index.html
node -e "const v=require('./front/vercel.json'); console.log(v.headers[0].headers.find(h=>h.key==='Content-Security-Policy').value)"
curl -sI http://127.0.0.1:3001/api/ping   # expect API security headers (#178) after starting back dev server

# 4. Clean clone / documented env verification (manual; record time + commit)
#    git clone <repo> /tmp/aibora-release && cd /tmp/aibora-release
#    npm --prefix front install && npm --prefix back install && npm --prefix ai install
#    cp front/.env.example front/.env.local && cp back/.env.example back/.env.local && cp ai/.env.example ai/.env
#    Fill Firebase/Stellar values; run `npm --prefix back run dev` and `npm --prefix front run dev`
#    Verify landing `/`, `/agent-x402-demo`, `/services`, `/payment/:id` and `/api/ping`.

# 5. Deployed preview health check (after CI deploy with all Vercel secrets configured)
curl -i https://<deployed-backend-preview-or-prod>/api/ping
# Expected: HTTP/2 200 and {"ok":true} (blocked #167 until Vercel secrets exist)
# Also check API security headers (#178) and frontend CSP/network badge.
# CI smoke script: scripts/vercel-smoke-test.sh <front-url> and <back-url> /api/ping

# 6. Testnet full flow (manual/Stellar Expert evidence; see TEST_CHECKLIST.md #137)
#    - Rebuild/redeploy current contracts with pinned toolchain + Stellar CLI 30.0.1;
#      run expected-interface check + check-deployment.mjs (BOVEDA_CONTRACT_ID if used);
#      update PAYMENT_SPLITTER_CONTRACT, PROPOSAL_REGISTRY_CONTRACT, AGENT_REGISTRY_CONTRACT,
#      USDC_CONTRACT_ID, VENDOR_PUBLIC, VENDOR_SECRET and frontend VITE_*_CONTRACT values;
#      confirm deployed status enums/metadata. ProposalRegistry testnet legacy compatibility
#      works now but remains permissionless/best-effort until current-ABI redeploy (#170).
#    - Bóveda v2: fresh hardened deploy + funding is pending (#171/#172); legacy testnet v1
#      UI notice says already claimed/0 XLM.
#    - Complete service selection → quote → invoice → magic link → Freighter USDC SAC transfer
#      to PaymentSplitter → record_received_and_split → splitStatus == "succeeded".
#    - Record payment tx hash + split tx hash (or refund tx) and link on
#      https://stellar.expert/explorer/testnet/tx/<hash>.
#    - Configure CRON_SECRET/ALLOW_MAINNET_SIGNING=false/split thresholds and verify
#      /api/reconcile-splits returns 200 as vercel-cron or 503 if intentionally disabled.
#    - Deploy Firestore indexes / enable TTL policies per docs/FIRESTORE_OPERATIONS.md
#      (project-level ops; validation covered by CI).

# 7. Agent demo verifiable tx hash (manual; live backend + testnet Horizon/Friendbot)
npm --prefix ai start -- marketing-plan
#    or run /agent-x402-demo in a browser; record the X-Payment/tx hash and open
#    https://stellar.expert/explorer/testnet/tx/<hash> (successful, exact XLM amount + memo hash).

# 8. Demo video + README links (manual)
#    Publish 90–120s video (#130), add URL to README/repo description, check all docs links
#    and image paths; record URL and commit.

# 9. Secret/internal-note scan
#    CI runs gitleaks on every push/PR (.github/workflows/ci.yml); historical placeholder audit in [SECRET_HISTORY_AUDIT.md](SECRET_HISTORY_AUDIT.md); local equivalent:
#    gitleaks git . --redact --no-banner   (or snapshot scan of tracked files)
git ls-files | grep -E '(^|/)\.env($|\.)|\.key$|\.pem$|credentials\.json|firebase-key\.json'
#    Only *.env.example templates (placeholder values) should be tracked; no .env/.env.local/keys.
#    Review tracked docs for internal-only notes (see item 9 above).
```

## Current local verification details (2026-12-18)

- **Environment:** Linux x86_64; Node.js **22.12.0** exact pin in `.nvmrc` and CI (`back/package.json` engines `>=22.12.0`); `@stellar/stellar-sdk` **17.4.0** exact across `front`/`back`/`ai` (no caret); Rust **1.95.0** (`59807616e 2026-04-14`) selected via `contracts/rust-toolchain.toml`; exact Stellar CLI **30.0.1** (checksum-verified asset) used for WASM build; `soroban-sdk = "=30.0.0"` locked; Java 21 required by CI/docs for Firestore emulator (local audit used OpenJDK 25).
- **Contracts:** `cargo test --locked --workspace` (2026-12-18 local run) → **65 passed, 0 failed** (29 `payment_splitter`, 18 `agent_registry`, 9 `boveda`, 9 `proposal_registry`). Local pinned release build `stellar contract build --locked --out-dir target/deploy` (Stellar CLI 30.0.1, `wasm32v1-none`) + `node contracts/verify-expected-interface.mjs --all --wasm-dir contracts/target/deploy` passed; actual Bóveda output is `aibora_boveda.wasm`. Raw `cargo build --workspace --release --target wasm32v1-none` fails in `soroban-sdk` v30 because the build script requires Stellar CLI v30+ (`STELLAR_CLI_VERSION`); use `stellar contract build`. CI re-runs release build + expected-interface check on the release commit.
- **Backend:** `npm --prefix back run lint` passed; `npm --prefix back test` → **53 unit + 74 stellar + 6 local = 133 passed**; `node scripts/validate-firestore-config.mjs` → `firebase.json -> 14 composite indexes, 0 field overrides`; Firestore emulator rules tests → **59 passed, 5/5 suites**. New coverage: API security headers/CORS/local dispatch (#178), Firestore config/index validation (#186), ProposalRegistry legacy/current/mainnet-no-fallback (#170), optional x402 LLM success/fallback/env toggling (#176), network overrides/cross-network rejection/mainnet strict validation (#148), signing endpoint mainnet opt-in/rate-limit/audit secret hygiene (#150), reconcile auth/metrics/alerts/webhook/guarded retry (#150), Firestore schema validation for wallets/payments/delegation requests (#147).
- **Frontend/AI:** `npm --prefix front run lint` passed; `npm --prefix front run build` succeeded; `npm --prefix ai run lint` passed. CSP single-source local check passed (`front/index.html` has no CSP meta tag; `front/vercel.json` header has no `unsafe-eval` and exact origins including `https://sdk.api.pollar.xyz`). UI/accessibility fixes implemented (#53/#162/#171–#175/#181/#184/#187/#189); responsive layout verified at 375/800/1280 px; wallet UX/CSP/API header browser checks remain manual (#137/#145/#146/#178).
- **Secrets scan:** `gitleaks 8.30.1` snapshot scan over tracked files found **no leaks** (exit 0). Historical commit `f8674ef` placeholder classified as a non-credential synthetic test fixture with exact `.gitleaksignore` fingerprint; no rotation/history rewrite/force-push required (#177, [SECRET_HISTORY_AUDIT.md](SECRET_HISTORY_AUDIT.md)). `git ls-files` shows only `ai/.env.example`, `back/.env.example`, `front/.env.example` env templates (placeholders only). Tracked `docs/MILESTONES.md` still needs an internal-notes publication decision (item 9).
- **Release blockers (external):** missing GitHub Actions Vercel secrets (#167/#129) block deployed preview `/api/ping`; stale deployed testnet `PaymentSplitter`/`ProposalRegistry`/`AgentRegistry`/Bóveda ABIs block live invoice split flow (#123/#131/#152/#153/#170), and Bóveda v2 funded deploy (#171/#172) is pending; project-level Firestore index deploy/TTL policy enablement remains an ops step (#186); manual browser smoke (#137), external user testing (#183), social submissions (#155–#159), Stellar Passport (#165), and demo video (#130) pending; internal MILESTONES note decision pending; Jenny review pending (#144/#136/#131/#154).

## Release evidence & sign-off

Fill this table for the actual release commit; attach CI run URL and tx links (never include secrets, private keys, or customer PII):

| Field | Value |
|---|---|
| Release commit / tag | ______________________ |
| Branch / PR / issue | ______________________ |
| Verification date | ______________________ |
| Verifier(s) | ______________________ |
| CI run URL (all jobs green; `summary` job linked checklist) | ______________________ |
| Rust toolchain (`rustc --version`) / Stellar CLI version | ______________________ |
| Contract tests (`cargo test --locked --workspace`) result | ______________________ |
| Contract WASM build (`stellar contract build`) + hashes + expected-interface result | ______________________ |
| Backend lint/tests result (unit / stellar / local) | ______________________ |
| Firestore emulator rules tests result | ______________________ |
| Frontend lint/build + AI lint result | ______________________ |
| Firestore config validation + emulator rules tests result | ______________________ |
| Clean-clone setup time + environment notes | ______________________ |
| Deployed preview URL + `/api/ping` HTTP status | ______________________ |
| Testnet payment tx hash + split (or refund) tx hash | ______________________ |
| Agent demo transaction hash + Stellar Expert URL | ______________________ |
| Demo video URL added to README/repo description | ______________________ |
| Secret scan (gitleaks CI / local) + internal-notes decision | ______________________ |
| Jenny release sign-off (approve / block + date) | ______________________ |

**Current release readiness:** **NOT READY TO PUBLISH** — automated local checks pass (65 Rust / 53 unit + 74 stellar + 6 local = 133 backend / 59 emulator / 14 Firestore indexes validated / front lint+build / AI lint / pinned local WASM + expected-interface), but items 4–9 still require clean-clone verification, deployed preview `/api/ping` (Vercel secrets #167), testnet contract redeploy with current ABI + full flow, Bóveda v2 deploy/fund (#171/#172), project-level Firestore TTL/index enablement, live agent demo tx hash, demo video upload (#130), external user testing (#183), social submissions (#155–#159), Stellar Passport (#165), internal-notes decision, and Jenny release sign-off.

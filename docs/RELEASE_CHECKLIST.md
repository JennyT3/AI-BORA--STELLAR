# AI BORA — Release Checklist (Issue #154)

> **Purpose:** Single pre-release verification checklist to confirm a release is usable from a clean clone before publishing. This file should be re-run on the exact release commit; record evidence in the table below and link the CI run. The `summary` job in `.github/workflows/ci.yml` links to this checklist and prints every CI job result.
>
> **Status snapshot:** 2026-12-18 · merged working tree through #144–#154 (release docs/toolchain pin + CSP, wallet UX, Firestore schemas, network env validation, signing/reconcile hardening, deployment/ABI verification, contract status enums/metadata, agent accounting). Local automated runs below were executed on this working tree; they must be re-run on the final release commit.
>
> **Legend:** `[x]` verified with evidence · `[ ]` not verified / blocked / partial — do **not** check a box without recording evidence (date + command/output/link). Owners: **Rob** = engineering lead; **Jenny** = founder/release approver; **Ops** = repository/Vercel admin.
>
> **Related:** [Roadmap](ROADMAP.md) · [Rust toolchain](RUST_TOOLCHAIN.md) · [Test checklist](TEST_CHECKLIST.md) · [Mainnet checklist](MAINNET_CHECKLIST.md) · [Threat model](THREAT_MODEL.md) · [CI deploy](CI_DEPLOY.md) · [README](../README.md)

## Release checklist status

| # | Required item | Status | Verified evidence (2026-12-18) / current blocker | Owner |
|---|---|---|---|---|
| 1 | `cargo test --workspace` passes | `[x]` | **Tests verified locally:** Rust `1.95.0` from `contracts/rust-toolchain.toml`; `cd contracts && cargo test --locked --workspace` → **65 passed, 0 failed** (29 `payment_splitter`, 18 `agent_registry`, 9 `boveda`, 9 `proposal_registry`). Release WASM rebuild + expected-interface check still required on the release commit: CI runs `stellar contract build --locked --out-dir target/deploy` then `node contracts/verify-expected-interface.mjs --all --wasm-dir contracts/target/deploy` (the local `contracts/target/deploy` files in this tree predate the current source and fail the manifest until rebuilt with Stellar CLI v30+). | Rob |
| 2 | Backend tests and Firestore emulator tests pass | `[x]` | **Verified locally:** `npm --prefix back run lint && npm --prefix back test` → **47 unit + 58 stellar + 6 local = 111 passed**; `npx firebase emulators:exec --only firestore --project demo-ai-bora "npm --prefix back run test:rules"` → **59 passed** (5 suites; local OpenJDK 25). Includes new network config/signing/reconcile tests (#148/#150) and schema hardening for `stellar_wallets`/`payments`/`delegation_requests` (#147). | Rob |
| 3 | Frontend build and lint pass | `[x]` | **Verified locally:** `npm --prefix front run lint` (`tsc --noEmit`) clean; `npm --prefix front run build` (Vite production build) succeeded (only large-chunk warnings). `npm --prefix ai run lint` also clean. CSP local check: `front/index.html` has no `Content-Security-Policy` meta tag; single policy is in `front/vercel.json` with no `'unsafe-eval'` and includes `https://sdk.api.pollar.xyz` (#145). Deployed-preview header/console check remains manual/pending. | Rob |
| 4 | Clean-clone setup works with documented environment variables | `[ ]` | **Partial / docs only:** `README.md` quick start and `front/.env.example`, `back/.env.example`, `ai/.env.example` document all required env vars/templates; README/docs index now links `CONTRACT_INTERFACES.md`, `SIGNING_ENDPOINT.md`, `SPLIT_RECONCILIATION_RUNBOOK.md`, plus `CSP.md`, `AGENT_ACCOUNTING.md`, `BOVEDA_DEPLOYMENT.md`, `ROADMAP.md`, `RELEASE_CHECKLIST.md`, `RUST_TOOLCHAIN.md`. A timed fresh clone → install → copy env → run dev servers flow was **not executed** in this pass (needs test credentials/services). Must be run and timed (<10 min goal) before release. | Rob / Jenny |
| 5 | `/api/ping` returns 200 in deployed preview | `[ ]` | **BLOCKED:** not verified in a deployed preview. Local `/api/ping` handler passes `test:local`, but the CI `deploy` job requires repository secrets `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_FRONT_PROJECT_ID`, `VERCEL_BACK_PROJECT_ID`, which are missing/not configured in GitHub Actions (#129). No verified production/preview smoke run exists from this pass. | Rob / Ops (#129) |
| 6 | Full service → quote → invoice → wallet → split flow works on testnet | `[ ]` | **BLOCKED:** code + automated tests exist (#123/#124), but the last deployed testnet `PaymentSplitter` (`CCP4JPWI…`) predates the current source ABI (constructor `(admin, split_bps)`, received-deposit/refund functions, `PaymentStatus` enum + `contract_version`/`contract_info`) and checkout returns `503 split_unavailable`. Contracts must be rebuilt/redeployed with the pinned toolchain + Stellar CLI v30+ (and expected-interface/manifest + `check-deployment.mjs` verified) and backend/frontend env IDs updated before a live flow can run. Manual browser verification (#137) is also still pending/unverified. | Rob / Jenny (#123, #131, #137) |
| 7 | Agent demo produces a verifiable transaction hash | `[ ]` | **Code complete; live run pending/blocked:** x402 provider (`/api/x402/:service`), `/agent-x402-demo`, and CLI are implemented in source (#139/#143) with automated 402/retry/replay/output tests passing. No live testnet tx hash has been recorded in this pass; requires deployed/local backend with `VENDOR_PUBLIC` + Firebase Admin credentials + Horizon/Friendbot access, and manual browser verification (#137). Record the 64-hex tx hash + Stellar Expert testnet link. | Rob / Jenny (#137, #130) |
| 8 | Demo video and README links are current | `[ ]` | **PENDING/BLOCKED:** no demo video has been recorded or uploaded yet (#130; [DEMO_VIDEO_SCRIPT.md](DEMO_VIDEO_SCRIPT.md) is script only, README says pending upload). README docs links were updated (adds `CONTRACT_INTERFACES.md`, `SIGNING_ENDPOINT.md`, `SPLIT_RECONCILIATION_RUNBOOK.md`; keeps `ROADMAP.md`, `RELEASE_CHECKLIST.md`, `RUST_TOOLCHAIN.md`, `CSP.md`, `AGENT_ACCOUNTING.md`, `BOVEDA_DEPLOYMENT.md`), but the item cannot pass until the video URL is added and README/repo links are verified current on the release commit. | Jenny / Rob (#130) |
| 9 | No secrets, private keys, or internal notes in tracked files | `[ ]` | **Partial:** tracked files contain no real secrets/private keys — local `gitleaks 8.30.1` snapshot scan of tracked files found no leaks; tracked env files are only `front/.env.example`, `back/.env.example`, `ai/.env.example` with placeholder values; no `.env`/`.env.local`/key files tracked; `CRON_SECRET`/`ALLOW_MAINNET_SIGNING`/sensitive signing audit rules documented with no secrets logged. **Internal notes blocker:** `docs/MILESTONES.md` is explicitly marked "Internal planning document — not a public submission" and includes team/budget details in the tracked public repo; Jenny/Rob must confirm whether to publish it, move it, or scrub it before release. | Jenny / Rob |

## Verification commands

Run from the repository root on the release commit (record outputs/links in the evidence table below):

```bash
# 0. Toolchain pin (Rust 1.95.0 + wasm32v1-none; Stellar CLI v30+ required for WASM)
cd contracts
rustup show active-toolchain
rustc --version
# Expected: 1.95.0-x86_64-unknown-linux-gnu (overridden by contracts/rust-toolchain.toml)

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

# 2. Backend lint + tests (unit/stellar/local) and Firestore emulator rules tests
npm --prefix back run lint
npm --prefix back test
npm ci
npx firebase emulators:exec --only firestore --project demo-ai-bora \
  "npm --prefix back run test:rules"

# 3. Frontend typecheck + production build; AI agent typecheck; CSP single-source checks
npm --prefix front run lint
npm --prefix front run build
npm --prefix ai run lint
! grep -i 'Content-Security-Policy' front/dist/index.html
node -e "const v=require('./front/vercel.json'); console.log(v.headers[0].headers.find(h=>h.key==='Content-Security-Policy').value)"

# 4. Clean clone / documented env verification (manual; record time + commit)
#    git clone <repo> /tmp/aibora-release && cd /tmp/aibora-release
#    npm --prefix front install && npm --prefix back install && npm --prefix ai install
#    cp front/.env.example front/.env.local && cp back/.env.example back/.env.local && cp ai/.env.example ai/.env
#    Fill Firebase/Stellar values; run `npm --prefix back run dev` and `npm --prefix front run dev`
#    Verify landing `/`, `/agent-x402-demo`, `/services`, `/payment/:id` and `/api/ping`.

# 5. Deployed preview health check (after CI deploy with all Vercel secrets configured)
curl -i https://<deployed-backend-preview-or-prod>/api/ping
# Expected: HTTP/2 200 and {"ok":true}
# CI smoke script: scripts/vercel-smoke-test.sh <front-url> and <back-url> /api/ping

# 6. Testnet full flow (manual/Stellar Expert evidence; see TEST_CHECKLIST.md #137)
#    - Rebuild/redeploy current contracts with pinned toolchain + Stellar CLI v30+;
#      run expected-interface check + check-deployment.mjs (BOVEDA_CONTRACT_ID if used);
#      update PAYMENT_SPLITTER_CONTRACT, USDC_CONTRACT_ID, VENDOR_PUBLIC, VENDOR_SECRET
#      and frontend VITE_*_CONTRACT values; confirm deployed status enums/metadata.
#    - Complete service selection → quote → invoice → magic link → Freighter USDC SAC transfer
#      to PaymentSplitter → record_received_and_split → splitStatus == "succeeded".
#    - Record payment tx hash + split tx hash (or refund tx) and link on
#      https://stellar.expert/explorer/testnet/tx/<hash>.
#    - Configure CRON_SECRET/ALLOW_MAINNET_SIGNING=false/split thresholds and verify
#      /api/reconcile-splits returns 200 as vercel-cron or 503 if intentionally disabled.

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

- **Environment:** Linux x86_64; Node `v24.16.0` local (CI and `.nvmrc` pin exact `22.12.0`; project requires Node ≥22.12.0); Rust `1.95.0 (59807616e 2026-04-14)` selected via `contracts/rust-toolchain.toml`; exact Stellar CLI `30.0.1` (checksum-verified asset) used for WASM build; `soroban-sdk = "=30.0.0"` locked; OpenJDK 25 for Firestore emulator (project docs require Java 21).
- **Contracts:** `cargo test --locked --workspace` (2026-12-18 local run) → **65 passed, 0 failed** (29 `payment_splitter`, 18 `agent_registry`, 9 `boveda`, 9 `proposal_registry`). Release WASM build command is `stellar contract build --locked --out-dir target/deploy` (Stellar CLI v30+, `wasm32v1-none`); actual Bóveda output is `aibora_boveda.wasm`; then run `node contracts/verify-expected-interface.mjs --all --wasm-dir contracts/target/deploy`. Note: `contracts/target/deploy` files present in this tree predate the current source and must be rebuilt before the expected-interface/check-deployment checks; raw `cargo build --workspace --release --target wasm32v1-none` fails in `soroban-sdk` v30 because the build script requires Stellar CLI v30+ (`STELLAR_CLI_VERSION`); use `stellar contract build`. CI runs the release build + expected-interface check.
- **Backend:** `npm --prefix back run lint` passed; `npm --prefix back test` → **47 unit + 58 stellar + 6 local = 111 passed**; Firestore emulator rules tests → **59 passed, 5/5 suites**. New coverage: network overrides/cross-network rejection/mainnet strict validation (#148), signing endpoint mainnet opt-in/rate-limit/audit secret hygiene (#150), reconcile auth/metrics/alerts/webhook/guarded retry (#150), Firestore schema validation for wallets/payments/delegation requests (#147).
- **Frontend/AI:** `npm --prefix front run lint` passed; `npm --prefix front run build` succeeded; `npm --prefix ai run lint` passed. CSP single-source local check passed (`front/index.html` has no CSP meta tag; `front/vercel.json` header has no `unsafe-eval` and exact origins including `https://sdk.api.pollar.xyz`). Wallet UX/CSP browser checks remain manual (#137/#145/#146).
- **Secrets scan:** `gitleaks 8.30.1` snapshot scan over tracked files found **no leaks** (exit 0). `git ls-files` shows only `ai/.env.example`, `back/.env.example`, `front/.env.example` env templates (placeholders only). Tracked `docs/MILESTONES.md` still needs an internal-notes publication decision (item 9).
- **Release blockers (external):** missing GitHub Actions Vercel secrets (#129) block deployed preview `/api/ping`; stale deployed testnet `PaymentSplitter`/`ProposalRegistry`/`AgentRegistry`/Bóveda ABIs block live invoice split flow (#123/#131/#152/#153); release WASM rebuild + expected-interface verification must run on the release commit; manual browser smoke (#137) and demo video (#130) pending; internal MILESTONES note decision pending; Jenny review pending (#144/#136/#131/#154).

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
| Clean-clone setup time + environment notes | ______________________ |
| Deployed preview URL + `/api/ping` HTTP status | ______________________ |
| Testnet payment tx hash + split (or refund) tx hash | ______________________ |
| Agent demo transaction hash + Stellar Expert URL | ______________________ |
| Demo video URL added to README/repo description | ______________________ |
| Secret scan (gitleaks CI / local) + internal-notes decision | ______________________ |
| Jenny release sign-off (approve / block + date) | ______________________ |

**Current release readiness:** **NOT READY TO PUBLISH** — automated contracts/backend/rules/frontend checks pass locally (65 Rust / 111 backend / 59 emulator), but items 4–9 still require clean-clone verification, deployed preview `/api/ping` (Vercel secrets), release WASM rebuild + expected-interface verification, testnet contract redeploy + full flow, live agent demo tx hash, demo video upload, internal-notes decision, and Jenny release sign-off.

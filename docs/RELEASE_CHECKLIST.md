# AI BORA — Release Checklist (Issue #154)

> **Purpose:** Single pre-release verification checklist to confirm a release is usable from a clean clone before publishing. This file should be re-run on the exact release commit; record evidence in the table below and link the CI run. The `summary` job in `.github/workflows/ci.yml` links to this checklist and prints every CI job result.
>
> **Status snapshot:** 2026-12-18 · branch `docs/release-roadmap-toolchain` (baseline `860ac21` + release docs/toolchain pin). Local automated runs below were executed on this working tree; they must be re-run on the final release commit.
>
> **Legend:** `[x]` verified with evidence · `[ ]` not verified / blocked / partial — do **not** check a box without recording evidence (date + command/output/link). Owners: **Rob** = engineering lead; **Jenny** = founder/release approver; **Ops** = repository/Vercel admin.
>
> **Related:** [Roadmap](ROADMAP.md) · [Rust toolchain](RUST_TOOLCHAIN.md) · [Test checklist](TEST_CHECKLIST.md) · [Mainnet checklist](MAINNET_CHECKLIST.md) · [Threat model](THREAT_MODEL.md) · [CI deploy](CI_DEPLOY.md) · [README](../README.md)

## Release checklist status

| # | Required item | Status | Verified evidence (2026-12-18) / current blocker | Owner |
|---|---|---|---|---|
| 1 | `cargo test --workspace` passes | `[x]` | **Verified locally:** Rust `1.95.0` from `contracts/rust-toolchain.toml`; `cd contracts && CARGO_TARGET_DIR=/tmp/opencode/target-release-toolchain cargo test --locked --workspace` → **52 passed, 0 failed** (24 `payment_splitter`, 14 `agent_registry`, 9 `boveda`, 5 `proposal_registry`). Release WASM build also verified with Stellar CLI `30.1.0` on `wasm32v1-none` (`stellar contract build --locked --out-dir ...`) producing all 4 `.wasm` files. | Rob |
| 2 | Backend tests and Firestore emulator tests pass | `[x]` | **Verified locally:** `npm --prefix back run lint && npm --prefix back test` → **47 unit + 30 stellar + 6 local = 83 passed**; `npx firebase emulators:exec --only firestore --project demo-ai-bora "npm --prefix back run test:rules"` → **39 passed** (4 suites; local OpenJDK 25). | Rob |
| 3 | Frontend build and lint pass | `[x]` | **Verified locally:** `npm --prefix front run lint` (`tsc --noEmit`) clean; `npm --prefix front run build` (Vite production build) succeeded (only large-chunk warnings). `npm --prefix ai run lint` also clean. | Rob |
| 4 | Clean-clone setup works with documented environment variables | `[ ]` | **Partial / docs only:** `README.md` quick start and `front/.env.example`, `back/.env.example`, `ai/.env.example` document all required env vars/templates. A timed fresh clone → install → copy env → run dev servers flow was **not executed** in this pass (needs test credentials/services). Must be run and timed (<10 min goal) before release. | Rob / Jenny |
| 5 | `/api/ping` returns 200 in deployed preview | `[ ]` | **BLOCKED:** not verified in a deployed preview. Local `/api/ping` handler passes `test:local`, but the CI `deploy` job requires repository secrets `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_FRONT_PROJECT_ID`, `VERCEL_BACK_PROJECT_ID`, which are missing/not configured in GitHub Actions (#129). No verified production/preview smoke run exists from this pass. | Rob / Ops (#129) |
| 6 | Full service → quote → invoice → wallet → split flow works on testnet | `[ ]` | **BLOCKED:** code + automated tests exist (#123/#124), but the last deployed testnet `PaymentSplitter` (`CCP4JPWI…`) predates the current source ABI and checkout returns `503 split_unavailable`. Contracts must be rebuilt/redeployed with the pinned toolchain + Stellar CLI v30+ and backend/frontend env IDs updated before a live flow can run. Manual browser verification (#137) is also still pending/unverified. | Rob / Jenny (#123, #131, #137) |
| 7 | Agent demo produces a verifiable transaction hash | `[ ]` | **Code complete; live run pending/blocked:** x402 provider (`/api/x402/:service`), `/agent-x402-demo`, and CLI are implemented in source (#139/#143) with automated 402/retry/replay/output tests passing. No live testnet tx hash has been recorded in this pass; requires deployed/local backend with `VENDOR_PUBLIC` + Firebase Admin credentials + Horizon/Friendbot access, and manual browser verification (#137). Record the 64-hex tx hash + Stellar Expert testnet link. | Rob / Jenny (#137, #130) |
| 8 | Demo video and README links are current | `[ ]` | **PENDING/BLOCKED:** no demo video has been recorded or uploaded yet (#130; [DEMO_VIDEO_SCRIPT.md](DEMO_VIDEO_SCRIPT.md) is script only, README says pending upload). README docs links were updated for this change (adds ROADMAP/RELEASE_CHECKLIST/RUST_TOOLCHAIN), but the item cannot pass until the video URL is added and README/repo links are verified current. | Jenny / Rob (#130) |
| 9 | No secrets, private keys, or internal notes in tracked files | `[ ]` | **Partial:** tracked files contain no real secrets/private keys — local `gitleaks 8.30.1` scan of tracked/new files (11.66 MB) found **no leaks**; tracked env files are only `front/.env.example`, `back/.env.example`, `ai/.env.example` with placeholder values; no `.env`/`.env.local`/key files tracked. **Internal notes blocker:** `docs/MILESTONES.md` is explicitly marked "Internal planning document — not a public submission" and includes team/budget details in the tracked public repo; Jenny/Rob must confirm whether to publish it, move it, or scrub it before release. | Jenny / Rob |

## Verification commands

Run from the repository root on the release commit (record outputs/links in the evidence table below):

```bash
# 0. Toolchain pin (Rust 1.95.0 + wasm32v1-none; Stellar CLI v30+ required for WASM)
cd contracts
rustup show active-toolchain
rustc --version
# Expected: 1.95.0-x86_64-unknown-linux-gnu (overridden by contracts/rust-toolchain.toml)

# 1. Soroban contract tests (workspace: 4 crates; expected 52 passed, 0 failed)
cargo test --locked --workspace

# WASM release build (needs Stellar CLI v30+, e.g. v30.1.0)
stellar contract build --locked --out-dir target/deploy
ls -l target/deploy/*.wasm
cd ..

# 2. Backend lint + tests (unit/stellar/local) and Firestore emulator rules tests
npm --prefix back run lint
npm --prefix back test
npm ci
npx firebase emulators:exec --only firestore --project demo-ai-bora \
  "npm --prefix back run test:rules"

# 3. Frontend typecheck + production build; AI agent typecheck
npm --prefix front run lint
npm --prefix front run build
npm --prefix ai run lint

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
#    - Redeploy/verify current contracts; update PAYMENT_SPLITTER_CONTRACT, USDC_CONTRACT_ID,
#      VENDOR_PUBLIC, VENDOR_SECRET and frontend VITE_*_CONTRACT values.
#    - Complete service selection → quote → invoice → magic link → Freighter USDC SAC transfer
#      to PaymentSplitter → record_received_and_split → splitStatus == "succeeded".
#    - Record payment tx hash + split tx hash (or refund tx) and link on
#      https://stellar.expert/explorer/testnet/tx/<hash>.

# 7. Agent demo verifiable tx hash (manual; live backend + testnet Horizon/Friendbot)
npm --prefix ai start -- marketing-plan
#    or run /agent-x402-demo in a browser; record the X-Payment/tx hash and open
#    https://stellar.expert/explorer/testnet/tx/<hash> (successful, exact XLM amount + memo hash).

# 8. Demo video + README links (manual)
#    Publish 90–120s video (#130), add URL to README/repo description, check all docs links
#    and image paths; record URL and commit.

# 9. Secret/internal-note scan
#    CI runs gitleaks on every push/PR (.github/workflows/ci.yml); local equivalent:
#    gitleaks git . --redact --no-banner   (or snapshot scan of tracked files)
git ls-files | grep -E '(^|/)\.env($|\.)|\.key$|\.pem$|credentials\.json|firebase-key\.json'
#    Only *.env.example templates (placeholder values) should be tracked; no .env/.env.local/keys.
#    Review tracked docs for internal-only notes (see item 9 above).
```

## Current local verification details (2026-12-18)

- **Environment:** Linux x86_64; Node `v24.16.0` (project requires Node ≥22.12); Rust `1.95.0 (59807616e 2026-04-14)` selected via `contracts/rust-toolchain.toml`; Stellar CLI `30.1.0` used for WASM build; OpenJDK 25 for Firestore emulator (project docs require Java 21).
- **Contracts:** `cargo test --locked --workspace` with `CARGO_TARGET_DIR=/tmp/opencode/target-release-toolchain` → 52 passed, 0 failed. `stellar contract build --locked --out-dir ...` → built `payment_splitter.wasm` (14,720 bytes), `proposal_registry.wasm` (5.5 KB), `agent_registry.wasm` (8,740 bytes), `aibora_boveda.wasm` (3,877 bytes) on `wasm32v1-none`. Note: raw `cargo build --workspace --release --target wasm32v1-none` fails in `soroban-sdk` v30 because the build script requires Stellar CLI v30+ (`STELLAR_CLI_VERSION`); use `stellar contract build`.
- **Backend:** `npm --prefix back run lint` passed; `npm --prefix back test` → 47 unit + 30 stellar + 6 local = 83 passed; Firestore emulator rules tests → 39 passed, 4/4 suites.
- **Frontend/AI:** `npm --prefix front run lint` passed; `npm --prefix front run build` succeeded; `npm --prefix ai run lint` passed.
- **Secrets scan:** `gitleaks 8.30.1` (`gitleaks dir` over a snapshot of all tracked files plus the new docs/toolchain files) scanned ~11.66 MB → **no leaks found** (exit 0). `git ls-files` shows only `ai/.env.example`, `back/.env.example`, `front/.env.example` env templates (placeholders only). Tracked `docs/MILESTONES.md` still needs an internal-notes publication decision (item 9).
- **Release blockers (external):** missing GitHub Actions Vercel secrets (#129) block deployed preview `/api/ping`; stale deployed testnet `PaymentSplitter` ABI blocks live invoice split flow (#123/#131); manual browser smoke (#137) and demo video (#130) pending; Jenny review pending (#144/#136/#131/#154).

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
| Contract WASM build (`stellar contract build`) + hashes recorded | ______________________ |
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

**Current release readiness:** **NOT READY TO PUBLISH** — automated contracts/backend/rules/frontend checks pass locally, but items 4–9 still require clean-clone verification, deployed preview `/api/ping` (Vercel secrets), testnet contract redeploy + full flow, live agent demo tx hash, demo video upload, and internal-notes/secrets sign-off.

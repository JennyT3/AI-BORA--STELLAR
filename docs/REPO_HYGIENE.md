# Repository Hygiene & Toolchain Pin Audit (#180/#185/#179/#166/#168/#169/#188)

> **Audit date:** 2026-12-18 · base `main` `7103de4` · work on branch `fix/compliance-toolchain-repo`.
> This document records verification evidence for repository cleanliness and exact toolchain pins. Re-run the commands after any dependency or workflow change.

## 1. Tracked junk files (#180/#185)

**Question:** Are `.DS_Store` files or `.vercel/output` artifacts tracked or committed?

**Verification:**

```bash
git ls-files | grep -E 'DS_Store|\.vercel/output'
# (no output)

git check-ignore -v .vercel/output/index.html foo/.DS_Store
# .gitignore:...:**/.vercel/  .vercel/output/index.html
# .gitignore:...:**/.DS_Store foo/.DS_Store
```

**Result:** No `.DS_Store` or `.vercel/output` files are tracked on `main` or in this branch. The root `.gitignore` now explicitly ignores nested variants:

- `**/.DS_Store` and `**/Thumbs.db` (in addition to the root entries)
- `.vercel/` and `**/.vercel/`
- `node_modules` (matches both directories and local symlinks at any depth, so harness/local symlinks cannot be staged accidentally)

No tracked files needed removal for #180/#185; the rules were hardened proactively.

## 2. Duplicate Cargo lockfile removed (#179)

- Removed the tracked standalone member lockfile `contracts/boveda/Cargo.lock` (`git rm`).
- Added root `.gitignore` rule `contracts/*/Cargo.lock` so member crates use the workspace lockfile `contracts/Cargo.lock`.
- Verified:

```bash
git check-ignore -v contracts/Cargo.lock
# (no output — workspace lockfile remains tracked)

git check-ignore -v contracts/boveda/Cargo.lock
# .gitignore:...:contracts/*/Cargo.lock  contracts/boveda/Cargo.lock

git ls-files contracts | grep Cargo.lock
# contracts/Cargo.lock
```

- `cd contracts && cargo test --locked --workspace` passes with the workspace lockfile; no member-local lockfile is generated or needed.

## 3. Exact toolchain and dependency pins

| Area | Pin | Evidence |
|---|---|---|
| Stellar CLI | **30.0.1** (exact) | CI downloads `stellar-cli-30.0.1-x86_64-unknown-linux-gnu.tar.gz` from the official `v30.0.1` GitHub release, verifies SHA-256 `48c70074020e09af0a3ebbd2bf62d53c9aec47935e49a112d3cd90fb4e37658f`, and asserts `stellar --version` reports `30.0.1`. |
| Node.js | **22.12.0** (exact in CI and `.nvmrc`) | All `actions/setup-node` steps in `.github/workflows/ci.yml` use `node-version: '22.12.0'`; `.nvmrc` contains `22.12.0`; README prerequisites pin Node.js 22.12.0 (`back/package.json` engines require `>=22.12.0`). |
| JS SDK | **@stellar/stellar-sdk 17.4.0** (exact) | `front/package.json`, `back/package.json`, `ai/package.json` use `"17.4.0"` (no caret); each lockfile resolves `node_modules/@stellar/stellar-sdk` to `17.4.0` with tarball `stellar-sdk-17.4.0.tgz`. All APIs used (including `TransactionBuilder.addSacTransferOperation` and Soroban RPC/contract helpers) exist in 17.4.0; no compatibility rewrite was required. |
| Soroban SDK | **`=30.0.0`** | `contracts/Cargo.toml` workspace dependency is `soroban-sdk = "=30.0.0"`; all four member crates use `workspace = true`; `contracts/Cargo.lock` contains `soroban-sdk 30.0.0`. |
| Rust | **1.95.0** + `wasm32v1-none` | `contracts/rust-toolchain.toml`; CI asserts `rustc --version` is `1.95.0` and target installed. |

### Verification commands run

```bash
# Node / JS SDK / Firestore config
npm --prefix front run lint && npm --prefix front run build
npm --prefix back run lint && npm --prefix back test
node scripts/validate-firestore-config.mjs
npm --prefix ai run lint
grep -n 'node_modules/@stellar/stellar-sdk' front/package-lock.json back/package-lock.json ai/package-lock.json
# CI also runs Firestore emulator rules tests: 59 tests / 5 suites

# Contracts (pinned Rust 1.95.0, soroban-sdk =30.0.0)
cd contracts && cargo test --locked --workspace        # 65 passed, 0 failed
stellar --version                                       # stellar 30.0.1
stellar contract build --locked --out-dir target/deploy
node contracts/verify-expected-interface.mjs --all --wasm-dir contracts/target/deploy
```

**Local results (2026-12-18):** front lint + production build passed; back lint + **53 unit / 74 stellar / 6 local = 133 tests** passed; Firestore config validation passed (`firebase.json -> 14 composite indexes, 0 field overrides`) and emulator rules tests passed (**59 tests / 5 suites**); AI lint passed; contract workspace tests passed (**65**); Stellar CLI 30.0.1 release WASM build + expected-interface check passed. Exact dependency pins remain Node **22.12.0**, Stellar CLI **30.0.1**, `@stellar/stellar-sdk` **17.4.0**, Rust **1.95.0** / `wasm32v1-none`, and `soroban-sdk = "=30.0.0"`. Local `node_modules` directories/symlinks are ignored and not tracked.

## 4. Secret-history audit

See [SECRET_HISTORY_AUDIT.md](SECRET_HISTORY_AUDIT.md) for the non-sensitive review of historical commit `f8674ef` and the `.gitleaksignore` fingerprint for the test placeholder.

# AI BORA — Pinned Rust Toolchain & Reproducible Soroban Builds (#149)

> **Status:** Toolchain pin added in `contracts/rust-toolchain.toml` and mirrored in the `contracts` job of `.github/workflows/ci.yml`. Verified locally on 2026-12-18 with `rustc 1.95.0` and Stellar CLI `30.1.0`.
>
> Related: [Roadmap](ROADMAP.md) · [Release checklist](RELEASE_CHECKLIST.md) · [Mainnet checklist](MAINNET_CHECKLIST.md) · [Architecture](ARCHITECTURE.md) · [Contract interfaces](CONTRACT_INTERFACES.md) · issue **#149** · issue **#131**

## 1. The pin

`contracts/rust-toolchain.toml` is the single source of truth for local Cargo/rustup invocations inside `contracts/`:

```toml
[toolchain]
channel = "1.95.0"
profile = "minimal"
targets = ["wasm32v1-none"]
```

| Setting | Value | Why |
|---|---|---|
| `channel` | `1.95.0` (exact; rustc `1.95.0 (59807616e 2026-04-14)`) | Stable moves; an exact release keeps contract tests and WASM output reproducible. |
| `profile` | `minimal` | Contract tests/builds only need `rustc`, `cargo` and `rust-std`; rustfmt/clippy are not used in CI. |
| `targets` | `wasm32v1-none` | The only WASM target supported by `soroban-sdk` v30 on Rust 1.82+. |

**Do not add `wasm32-unknown-unknown`.** `soroban-sdk` v30's build script panics for Rust ≥ 1.82 with `wasm32-unknown-unknown` and instructs builds to use `wasm32v1-none` (available since Rust 1.84).

The CI `contracts` job installs the same exact version and target with `dtolnay/rust-toolchain@stable` (`toolchain: "1.95.0"`, `targets: wasm32v1-none`), then asserts `rustc --version` reports `1.95.0` and that `wasm32v1-none` is installed for the `1.95.0` toolchain.

## 2. Installation and activation

Rustup discovers `contracts/rust-toolchain.toml` when the current directory is `contracts/` (or any subdirectory such as `contracts/payment_splitter/`) and automatically installs the pinned toolchain/target if needed (requires network on first use). Manual pre-install:

```bash
rustup toolchain install 1.95.0 --profile minimal --target wasm32v1-none
```

Verify activation from `contracts/`:

```bash
cd contracts
rustup show active-toolchain
# 1.95.0-x86_64-unknown-linux-gnu (overridden by '.../contracts/rust-toolchain.toml')
rustc --version
# rustc 1.95.0 (59807616e 2026-04-14)
rustup target list --installed --toolchain 1.95.0
# wasm32v1-none
# x86_64-unknown-linux-gnu
```

**Important:** rustup selects a toolchain from the **current working directory**, not from `--manifest-path`. Run Cargo/Stellar from `contracts/` (e.g. `cd contracts && cargo test --locked --workspace`). Running `cargo test --workspace --manifest-path contracts/Cargo.toml` from the repository root uses whatever default toolchain is active there and bypasses this pin. The root `npm run test:contracts` script runs inside `contracts/` for this reason.

## 3. Tests

```bash
cd contracts
cargo test --locked --workspace
```

Verified 2026-12-18 with the pinned toolchain: **65 passed, 0 failed** — 29 `payment_splitter`, 18 `agent_registry`, 9 `boveda`, 9 `proposal_registry`. `--locked` keeps `contracts/Cargo.lock` unchanged.

## 4. Reproducible WASM build (Stellar CLI v30+)

`soroban-sdk` v30 requires the build to come from **Stellar CLI v30.0.0+** (the SDK checks `STELLAR_CLI_VERSION` on WASM targets and its build system performs Soroban spec shaking). A raw command such as:

```bash
# Expected to FAIL for soroban-sdk v30:
cargo build --workspace --release --target wasm32v1-none
```

fails in `soroban-sdk`'s build script with:

```text
error: soroban-sdk requires stellar-cli v30.0.0+ to build a contract

To fix, build with `stellar contract build` using stellar-cli v30.0.0+.
```

Use Stellar CLI v30+ instead (locally verified with **v30.1.0**, release asset `stellar-cli-30.1.0-x86_64-unknown-linux-gnu.tar.gz`, SHA-256 `3b63e324c205273d06bced9a629b8b797b39bd160c75badfc261cebf0fcba67b`; CI installs and checksum-verifies this exact asset):

```bash
cd contracts
stellar contract build --locked --out-dir target/deploy
```

Real WASM build output (verified locally, Rust 1.95.0 + Stellar CLI 30.1.0, optimized with `overflow-checks = true` from the workspace release profile and `--locked`):

| Contract | Output file (`contracts/target/deploy/`) |
|---|---|
| PaymentSplitter | `payment_splitter.wasm` |
| ProposalRegistry | `proposal_registry.wasm` |
| AgentRegistry | `agent_registry.wasm` |
| Bóveda (auxiliary) | `aibora_boveda.wasm` |

`stellar contract build` prints each WASM hash and exported function list; record the release-commit hashes in issue #131 / release evidence. CI then runs `node contracts/verify-expected-interface.mjs --all --wasm-dir contracts/target/deploy` to check the compiled ProposalRegistry/PaymentSplitter Wasm specs (typed signatures, status enums, structs, events) against `contracts/expected-interfaces.json`; see [CONTRACT_INTERFACES.md](CONTRACT_INTERFACES.md). `contracts/check-deployment.mjs` compares the local `contracts/target/deploy/*.wasm` interfaces against deployed contracts for the three core contracts plus optional Bóveda (`BOVEDA_CONTRACT_ID`/`BOVEDA_CONTRACT`, actual Bóveda output `aibora_boveda.wasm` with `boveda.wasm` fallback) and honors `STELLAR_NETWORK` (`testnet`/`mainnet`).

### Reproducibility checklist

- [x] Exact Rust channel pinned in `contracts/rust-toolchain.toml` (`1.95.0`) and matched in CI.
- [x] Only `wasm32v1-none` declared/installed (no rejected `wasm32-unknown-unknown`).
- [x] `contracts/Cargo.lock` committed and builds/tests run with `--locked`.
- [x] Release profile (`opt-level = "z"`, `overflow-checks = true`, `lto = true`, `strip = "symbols"`, `panic = "abort"`) in `contracts/Cargo.toml`.
- [x] Stellar CLI version pinned in CI (`v30.1.0` with SHA-256 verification); local `stellar contract build` verified.
- [x] Expected-interface manifest (`contracts/expected-interfaces.json` + `contracts/verify-expected-interface.mjs`) wired into CI after the release WASM build (`--all --wasm-dir contracts/target/deploy`).
- [ ] CI green run on the release commit and deployed-interface checks recorded in issue #131 (external/CI verification pending).

## 5. Upgrading the toolchain

Keep toolchain, CLI, and SDK upgrades in one reviewed PR:

1. Change `channel` in `contracts/rust-toolchain.toml` (and `targets` only if Soroban support changes).
2. Update the CI `contracts` job: `toolchain` input, the `Verify pinned Rust toolchain` version assertion, and (if needed) the Stellar CLI version/checksum if a newer CLI is required by the SDK.
3. Install and verify locally from `contracts/`: `rustup toolchain install <version> --profile minimal --target wasm32v1-none`, `rustup show active-toolchain`, `cargo test --locked --workspace`, and `stellar contract build --locked --out-dir target/deploy`.
4. Check `soroban-sdk` / `stellar-cli` major compatibility — SDK v30 requires Stellar CLI v30+. Update `contracts/Cargo.lock` intentionally if dependencies change.
5. Update this document, `README.md`, and `docs/MAINNET_CHECKLIST.md` if any command or target changes; record WASM hashes/interface output in the PR and issue #149.
6. Do not claim deployment/CI verification without a green CI run and updated release evidence in [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md).

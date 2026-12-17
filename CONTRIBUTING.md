# Contributing to AI BORA

Thanks for helping. This guide gets you from clone to pull request.

## Repository layout

| Folder | What it is |
|---|---|
| `front/` | React 19 + Vite 6 web app |
| `back/` | Vercel serverless API (`back/api/*.ts`) + Firestore rules |
| `contracts/` | Soroban smart contracts (Rust workspace) |
| `ai/` | Autonomous payment agent (Node + Stellar SDK) |
| `docs/` | Project documentation, including [environment variables](docs/environment.md) |

## Prerequisites

- Node.js 20 or newer (CI uses Node 22)
- Rust stable (for `contracts/`)
- A Stellar **testnet** account funded with Friendbot for anything that touches the chain

## Setup

```bash
npm --prefix front ci
npm --prefix back ci
npm --prefix ai ci
cp front/.env.example front/.env.local
cp back/.env.example back/.env.local
cp ai/.env.example ai/.env
```

See [docs/environment.md](docs/environment.md) for what each variable does.

## Checks to run before opening a PR

These are the same checks CI runs:

```bash
npm --prefix front run lint && npm --prefix front run build
npm --prefix back run lint
npm --prefix ai run lint
cargo test --workspace --manifest-path contracts/Cargo.toml
```

## Pull requests

- Branch from `main`; one topic per PR, kept small.
- Use [Conventional Commits](https://www.conventionalcommits.org/) for titles: `fix(api): …`, `feat(contracts): …`, `docs: …`.
- Link the issue you are solving with `Closes #<number>` in the description.
- Describe how you tested the change.
- PRs are merged with **Rebase and merge**, so keep each commit meaningful.

## Security

- Never commit secrets, private keys or real `.env` files. CI runs gitleaks on every push.
- Only `VITE_*` variables are exposed to the browser: never put a secret in one.
- Everything here targets the Stellar **testnet**. Do not point the code at mainnet.
- Report vulnerabilities privately to the maintainer instead of opening a public issue.

## Good first issues

Look for the [`good first issue`](https://github.com/JennyT3/AI-BORA--STELLAR/labels/good%20first%20issue) label.

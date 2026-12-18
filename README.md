# AI BORA — Agentic Payments on Stellar

**AI agents pay service providers on Stellar, automatically.** Autonomous agent payments in XLM and client invoice payments in USDC with an on-chain 70/30 split, on Stellar testnet.

Live app: https://ai-bora-stellar.vercel.app

## Screenshots

![AI BORA landing page](docs/screenshots/desktop-home.png)

![Live demo: agent payment confirmed on Stellar testnet](docs/screenshots/demo.gif)

| Live demo, payment confirmed | Landing on mobile |
|---|---|
| ![Live demo with a confirmed payment](docs/screenshots/desktop-demo-confirmed.png) | <img src="docs/screenshots/mobile-home.png" alt="Landing page on mobile" width="300"> |

## What it does

- **Agent payments (XLM).** An AI agent pays a provider a fixed price per service: marketing plan 0.05, sales script 0.03, contract draft 0.10 XLM. Each purchase gets a unique order ID; the CLI verifies the confirmed on-chain payment against its memo.
- **Client invoices (USDC).** An authenticated client pays an invoice in testnet USDC from the Freighter wallet. The API records the confirmed payment and calls `PaymentSplitter` for invoices with a collaborator: 70% to the company, 30% to the collaborator.
- **Proposals.** The API anchors a proposal PDF hash on `ProposalRegistry`; `/verify/:hash` reads it back to authenticate a document.
- **Bóveda.** A code-secured vault contract that releases locked tokens once to whoever presents the matching code.
- **Pollar.** Provisions a custodial wallet for collaborators so they can receive their 30% share.

## Architecture

```mermaid
flowchart LR
  User([User]) --> Front["front/ · React + Vite"]
  User -. signs invoice payment .-> Freighter[Freighter wallet]
  Freighter -. signed USDC tx .-> Front

  Front -- "live demo: fund agent wallet" --> Friendbot[Friendbot]
  Front -- "live demo: XLM payment" --> Horizon["Stellar testnet Horizon"]
  Front -- "invoice: signed USDC tx / proposals / verification" --> API["back/ · Serverless API"]

  Agent["ai/agent.ts"] -- "XLM payment" --> Horizon

  API -- "submit client USDC payment" --> Horizon
  API -- "70/30 split / anchor / read proposal" --> RPC["Soroban RPC (testnet)"]
  RPC --> Contracts["PaymentSplitter · ProposalRegistry · AgentRegistry · Boveda"]
```

```
front/       React 19 + Vite 6
back/        Vercel serverless API + Firestore
contracts/   Soroban smart contracts (Rust, SDK v30)
ai/          Autonomous payment agent (Node.js)
```

## Deployed contracts (testnet)

| Contract | Address |
|---|---|
| PaymentSplitter | [`CCP4JPWI…`](https://stellar.expert/explorer/testnet/contract/CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P) |
| ProposalRegistry | [`CBUTZRV7…`](https://stellar.expert/explorer/testnet/contract/CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5) |
| AgentRegistry | [`CCXDYLNI…`](https://stellar.expert/explorer/testnet/contract/CCXDYLNIWJJB7VNTUWBWJOH26LUZOXKE24JWOPE7Y2E3MOTX2TC66T7M) |

## Local setup

**Prerequisites:** Node.js 22+, npm, stable Rust.

```bash
git clone https://github.com/JennyT3/AI-BORA--STELLAR.git
cd AI-BORA--STELLAR
npm --prefix front install
npm --prefix back install
npm --prefix ai install
cp front/.env.example front/.env.local
cp back/.env.example back/.env.local
cp ai/.env.example ai/.env
npm --prefix front run dev   # http://localhost:5173
npm --prefix back run dev    # http://localhost:3001
```

The landing page and agent demo work without Firebase. Set Firebase variables in `front/.env.local` and `back/.env.local` to use authenticated features (invoices, admin panel).

## Environment variables

### Frontend (`VITE_*` — public)

| Variable | Purpose |
|---|---|
| `VITE_FIREBASE_API_KEY` … `VITE_FIREBASE_MEASUREMENT_ID` | Firebase web app config |
| `VITE_API_URL` | Backend origin. Leave empty to proxy `/api` via Vite |
| `VITE_POLLAR_PUBLIC_KEY` | Pollar publishable key |
| `VITE_USDC_ISSUER` | Testnet USDC issuer override |
| `VITE_VENDOR_PUBLIC` | Vendor address override for the browser demo |

### Backend (secrets — never commit)

| Variable | Purpose |
|---|---|
| `VENDOR_SECRET`, `VENDOR_PUBLIC` | Invoice signer and recipient |
| `STELLAR_ADMIN_SECRET`, `STELLAR_ADMIN_PUBLIC` | Proposal anchoring signer |
| `USDC_ISSUER`, `USDC_CONTRACT_ID` | Testnet USDC asset and SAC |
| `PROPOSAL_REGISTRY_CONTRACT`, `PAYMENT_SPLITTER_CONTRACT`, `AGENT_REGISTRY_CONTRACT` | Deployed Soroban contract IDs |
| `INTERNAL_API_KEY` | Shared secret for privileged routes (`openssl rand -hex 32`) |
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | Firebase Admin |
| `RESEND_API_KEY` | Transactional email |
| `POLLAR_SECRET_KEY` | Collaborator wallet provisioning |
| `APP_URL` | Public app origin for magic links |
| `WEBAUTHN_ORIGIN` | Staff passkey origin (use `http://localhost:5173` locally) |
| `ALLOWED_ORIGINS` | Extra CORS origins (comma-separated) |

### AI agent (`ai/.env`)

| Variable | Purpose |
|---|---|
| `CLIENT_SECRET` | Agent signer (funded testnet account) |
| `VENDOR_PUBLIC` | Payment recipient |
| `API_URL` | Backend origin for verification |

## Run the demo

**Browser:** open `/agent-x402-demo`. The page creates a temporary testnet wallet, funds it with Friendbot, and pays the provider in XLM.

**CLI agent:**
```bash
# Set CLIENT_SECRET, VENDOR_PUBLIC, API_URL in ai/.env
npm --prefix ai start
```

## Deploy contracts

```bash
rustup target add wasm32v1-none
cargo test --locked --workspace --manifest-path contracts/Cargo.toml
stellar contract build --locked --manifest-path contracts/Cargo.toml --out-dir contracts/target/deploy

PROPOSAL_REGISTRY_CONTRACT=$(stellar contract deploy --network testnet \
  --source "$DEPLOYER" --wasm contracts/target/deploy/proposal_registry.wasm \
  -- --admin "$PROPOSAL_ADMIN_PUBLIC")

PAYMENT_SPLITTER_CONTRACT=$(stellar contract deploy --network testnet \
  --source "$DEPLOYER" --wasm contracts/target/deploy/payment_splitter.wasm \
  -- --admin "$VENDOR_PUBLIC")

AGENT_REGISTRY_CONTRACT=$(stellar contract deploy --network testnet \
  --source "$DEPLOYER" --wasm contracts/target/deploy/agent_registry.wasm \
  -- --admin "$AGENT_ADMIN_PUBLIC")

node contracts/check-deployment.mjs
```

Update the three contract IDs in `back/.env.local` and `front/src/config/contracts.ts` after each redeployment.

## API routes

| Route | Purpose |
|---|---|
| `GET /api/ping` | Health check |
| `POST /api/client-magic-link`, `POST /api/client-login-validate` | Client sign-in |
| `POST /api/staff-passkey` | Staff passkey enrollment and assertion |
| `GET /api/stellar-pay`, `POST /api/stellar-pay` | Invoice checkout and confirmation |
| `POST /api/verify-payment` | Validate agent payment |
| `POST /api/public-proposal` | Open and respond to a proposal |
| `POST /api/quote-request` | Submit a service quote |
| `POST /api/anchor-proposal`, `GET /api/verify-proposal` | Anchor and verify proposal hashes |
| `POST /api/pollar-register`, `POST /api/pollar-verify` | Collaborator wallet provisioning |
| `POST /api/send-email`, `POST /api/task-approve` | Notifications and task decisions |
| `POST /api/sign-and-submit`, `POST /api/set-admin-claim` | Privileged: contract signing and admin roles |

## Common commands

```bash
npm run lint                 # Typecheck front + back + ai
npm run test:contracts       # Soroban contract tests
npm --prefix back test       # Backend unit tests
npx firebase emulators:exec --only firestore --project demo-ai-bora \
  "npm --prefix back run test:rules"   # Firestore rules tests
```

## Contributing

1. Create a branch from `main` named for the change, e.g. `fix/invoice-checkout`.
2. Run the checks for the areas you changed (see commands above).
3. Open a pull request and link the related issue.

Staff passkeys: set `WEBAUTHN_ORIGIN=http://localhost:5173` in `back/.env.local`. Sign in with a staff account and start passkey setup within five minutes. Passkeys are bound to the enrollment hostname.

The root `.firebaserc` defaults to `stellar-7ce04`. Run Firebase CLI commands from the repository root.

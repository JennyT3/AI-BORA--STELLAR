# AI BORA — Agentic Payments on Stellar

**AI agents pay service providers on Stellar, automatically.** AI BORA runs autonomous agent payments in XLM and client invoice payments in USDC with an on-chain 70/30 split, on Stellar testnet.

Live app: https://ai-bora-stellar.vercel.app

## Screenshots

![AI BORA landing page](docs/screenshots/desktop-home.png)

![Live demo: agent payment confirmed on Stellar testnet](docs/screenshots/demo.gif)

| Live demo, payment confirmed | Landing on mobile |
|---|---|
| ![Live demo with a confirmed payment](docs/screenshots/desktop-demo-confirmed.png) | <img src="docs/screenshots/mobile-home.png" alt="Landing page on mobile" width="300"> |

## What it does

- **Agent payments (XLM).** An AI agent pays a provider a fixed price per service: marketing plan 0.05, sales script 0.03, contract draft 0.10 XLM. The CLI creates an order ID per purchase and verifies the on-chain payment against its order memo. The browser demo uses service memos to display recent payments.
- **Client invoices (USDC).** An authenticated client pays an invoice in testnet USDC from the Freighter wallet. The API records the confirmed payment and calls `PaymentSplitter` for invoices with a collaborator. The contract sends 70% to the company and 30% to the collaborator. The company retains the full amount when there is no collaborator.
- **Proposals.** The API anchors a proposal PDF hash on `ProposalRegistry`; `/verify/:hash` reads it back to check a document.
- **Pollar.** Provisions a custodial wallet for collaborators so they can receive their 30% share.

## How it connects to Stellar

```mermaid
flowchart LR
  User([User]) --> Front["front/ · React + Vite"]
  User -. signs invoice payment .-> Freighter[Freighter wallet]
  Freighter -. signed USDC tx .-> Front

  Front -- "live demo: fund agent wallet" --> Friendbot[Friendbot]
  Front -- "live demo: XLM payment,<br/>read recent payments" --> Horizon["Stellar testnet<br/>Horizon"]
  Front -- "invoice: signed USDC tx<br/>proposals, verification" --> API["back/ · Serverless API"]

  Agent["ai/agent.ts<br/>AI agent"] -- "XLM payment" --> Horizon

  API -- "submit client USDC payment" --> Horizon
  API -- "70/30 split,<br/>anchor / read proposal" --> RPC["Stellar testnet<br/>Soroban RPC"]
  RPC --> Contracts["Soroban contracts<br/>PaymentSplitter<br/>ProposalRegistry<br/>AgentRegistry"]
```

Horizon: `https://horizon-testnet.stellar.org` · Soroban RPC: `https://soroban-testnet.stellar.org`

### Existing testnet deployments

Use the [contract deployment guide](docs/deploy-contracts.md) to deploy and verify the current interfaces before enabling contract writes. The published legacy instances below are useful for inspecting historical transactions.

| Contract | Purpose | Address |
|---|---|---|
| PaymentSplitter | 70/30 split of client USDC payments | [`CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P`](https://stellar.expert/explorer/testnet/contract/CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P) |
| ProposalRegistry | Anchors proposal PDF hashes | [`CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5`](https://stellar.expert/explorer/testnet/contract/CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5) |
| AgentRegistry | On-chain AI agent registry | [`CCXDYLNIWJJB7VNTUWBWJOH26LUZOXKE24JWOPE7Y2E3MOTX2TC66T7M`](https://stellar.expert/explorer/testnet/contract/CCXDYLNIWJJB7VNTUWBWJOH26LUZOXKE24JWOPE7Y2E3MOTX2TC66T7M) |

## Project structure

```
front/       React 19 + Vite 6 + Tailwind 4
back/        Vercel serverless API (back/api) + Firestore
contracts/   Soroban smart contracts (Rust)
ai/          Autonomous payment agent (ai/agent.ts)
docs/        Contract notes and screenshots
```

## Run locally

**Prerequisites** are Node.js 22.12 or later, npm, and stable Rust for contract tests. CI uses Node 22.

1. **Clone**
   ```bash
   git clone https://github.com/JennyT3/AI-BORA--STELLAR.git
   cd AI-BORA--STELLAR
   ```

2. **Install each package**
   ```bash
   npm --prefix front install
   npm --prefix back install
   npm --prefix ai install
   ```

3. **Configure environment variables** (names only; see each `.env.example`)
   ```bash
   cp front/.env.example front/.env.local
   cp back/.env.example back/.env.local
   cp ai/.env.example ai/.env
   ```

   | File | Variables |
   |---|---|
   | [`front/.env.example`](front/.env.example) | `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_MEASUREMENT_ID`, `VITE_API_URL`, `VITE_POLLAR_PUBLIC_KEY`, `VITE_USDC_ISSUER`, `VITE_VENDOR_PUBLIC` |
   | [`back/.env.example`](back/.env.example) | `VENDOR_SECRET`, `VENDOR_PUBLIC`, `STELLAR_ADMIN_SECRET`, `STELLAR_ADMIN_PUBLIC`, `USDC_ISSUER`, `PROPOSAL_REGISTRY_CONTRACT`, `PAYMENT_SPLITTER_CONTRACT`, `USDC_CONTRACT_ID`, `AGENT_REGISTRY_CONTRACT`, `INTERNAL_API_KEY`, `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `RESEND_API_KEY`, `POLLAR_SECRET_KEY`, `APP_URL`, `ALLOWED_ORIGINS` |
   | [`ai/.env.example`](ai/.env.example) | `CLIENT_SECRET`, `VENDOR_PUBLIC`, `API_URL` |

   You can open the landing page and agent demo without Firebase configuration. Visit `/quote` to create a demo proposal and open its link in the same browser. Demo proposals and responses are stored in that browser. Add a valid Firebase web config to `front/.env.local` to use Firebase-backed features such as invoices and the admin panel.

   Leave `VITE_API_URL` empty locally so Vite proxies `/api` to `http://127.0.0.1:3001`.

4. **Start the front**
   ```bash
   npm --prefix front run dev
   ```
   Open the local URL printed by Vite. It defaults to `http://localhost:5173` and tries the next available port if needed. To choose a port, run `npm --prefix front run dev -- --port 5180`.

5. **Start the API** (needed for invoices, proposals and verification)
   ```bash
   npm --prefix back run dev
   ```
   The local server runs the checked-in API handlers and reads `back/.env.local` when present. Open `/api/ping` on the Vite URL to check the proxy. Set `BACKEND_PORT` in both shells if port 3001 is busy.

## Get a funded testnet account

Create a keypair in [Stellar Laboratory](https://laboratory.stellar.org/#account-creator?network=test), then fund it with Friendbot:

```bash
curl "https://friendbot.stellar.org/?addr=YOUR_PUBLIC_KEY"
```

Use testnet accounts only. Never commit secret keys.

## Run the demo

**In the browser**, open `/agent-x402-demo` on the local URL Vite prints. Pick a service and run the agent payment. The page creates a temporary agent wallet, funds it with Friendbot, pays the provider in XLM and shows the confirmed transaction with a link to Stellar Expert.

**From the command line** (`ai/agent.ts` pays the three services in XLM on testnet):
```bash
# Set CLIENT_SECRET, VENDOR_PUBLIC and API_URL in ai/.env.
npm --prefix ai start
```

## API and deployment

| Route | Purpose |
| --- | --- |
| `GET /api/ping`, `GET /api/bare` | Health checks |
| `POST /api/client-magic-link`, `POST /api/client-login-validate` | Client sign-in |
| `POST /api/staff-passkey` | Enroll staff passkeys and verify assertions for Firebase staff sign-in |
| `GET /api/stellar-pay`, `POST /api/stellar-pay` | Authenticated invoice checkout, submission and confirmation |
| `POST /api/verify-payment` | Validate a confirmed agent payment for a service and order |
| `POST /api/public-proposal` | Open and respond to a proposal via its active access token |
| `POST /api/quote-request` | Submit a service quote request from the public simulator |
| `POST /api/anchor-proposal`, `GET /api/verify-proposal` | Anchor proposal hashes and verify documents |
| `POST /api/pollar-register`, `POST /api/pollar-verify` | Register and verify collaborator wallets |
| `POST /api/send-email`, `POST /api/task-approve` | Notifications and task decisions |
| `POST /api/set-admin-claim`, `POST /api/sign-and-submit` | Privileged administration and contract signing |

The API builds three functions from `back/api/`. One function routes requests to the handlers in `back/handlers/`, and staff passkeys and invoice settlement have dedicated functions. The existing `/api/*` URLs work with the local API server as well.

Set the API project's Vercel Root Directory to `back` and use `back/vercel.json` with the Other framework preset. The function durations in that file assume [Fluid compute](https://vercel.com/docs/functions/configuring-functions/duration). For the web project, use `front` as the Root Directory with its Vite preset and `front/vercel.json`. The repository-root `vercel.json` supports a web project configured with the repository itself as root.

After deploying, check `/api/ping` on the API origin and then on the web origin. Both should return the API's JSON response. Install [Freighter](https://www.freighter.app/) before paying an invoice and switch it to Stellar testnet.

See the [environment reference](docs/environment.md) and [contribution guide](CONTRIBUTING.md) for configuration and local checks.

## Other commands

| Command | Purpose |
|---|---|
| `npm run lint` | Typecheck front, back and ai |
| `npm --prefix front run build` | Production build of the front |
| `npm run test:contracts` | Soroban contract tests (Rust) |

## Links

- Source: https://github.com/JennyT3/AI-BORA--STELLAR
- Stellar testnet explorer: https://stellar.expert/explorer/testnet
- ProposalRegistry notes: [docs/proposal-registry.md](docs/proposal-registry.md)

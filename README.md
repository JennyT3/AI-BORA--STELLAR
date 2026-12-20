# AI BORA — Automatic Payments on Stellar

[![Live demo](https://img.shields.io/badge/Live%20demo-ai--bora--stellar.vercel.app-ff6f2e?style=for-the-badge)](https://ai-bora-stellar.vercel.app)
[![Stellar testnet](https://img.shields.io/badge/Stellar-testnet-08b6e6?style=for-the-badge)](https://stellar.expert/explorer/testnet/contract/CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P)

Submitted to: [BAF Ship It](https://thebafnetwork.com) · [DoraHacks Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit) · [Build Your Bridge — Stellar Chile](https://demo.stellarpassport.xyz/events/stellar-chile/build-your-bridge-hackathon)

---

## The Problem

Marketing agencies waste time chasing payments and manually paying freelancers. International transfers are slow, expensive, and unpredictable. A client in Argentina, a collaborator in Nigeria, and a company in Portugal — today that means three bank wires, three sets of fees, and days of waiting.

## The Solution

AI BORA automates the entire payment flow on Stellar:

- A client reviews a proposal and pays in **USDC** (one click with Freighter wallet)
- A Soroban smart contract (`PaymentSplitter`) splits the payment instantly on-chain:
  - **70% → Collaborator** (direct to their Stellar wallet)
  - **30% → Company**
- Collaborators cash out USDC to local currency (Mobile Money, PIX, bank transfer) via Pollar
- Every proposal PDF is anchored on-chain for verification (`ProposalRegistry`)
- **AI agents** can buy services autonomously using the x402 HTTP payment protocol — paying in XLM on Stellar testnet with no human interaction

---

## Live Demo

**Try it now:** [ai-bora-stellar.vercel.app/agent-x402-demo](https://ai-bora-stellar.vercel.app/agent-x402-demo)

Watch an AI agent:
1. Request a service (marketing brief, sales script, or contract draft)
2. Receive an HTTP 402 Payment Required response with the price
3. Create a temporary Stellar wallet, fund it via Friendbot
4. Pay in XLM on testnet
5. Get the service delivered — all in seconds, no wallet extension needed

---

## Service Catalog (16 services, priced in USDC)

| Category | Service | Price |
|---|---|---|
| Photography | Product photos | 149 USDC |
| Photography | Lifestyle photos | 299 USDC |
| Photography | Before/After comparison | 199 USDC |
| Photography | Studio session | 399 USDC |
| Video | Reel 15 sec | 299 USDC |
| Video | Product demo | 499 USDC |
| Video | Brand story | 799 USDC |
| Video | Tutorial | 599 USDC |
| AI Content | AI Marketing brief | 49 USDC |
| AI Content | AI Sales script | 79 USDC |
| AI Content | AI Copy pack | 149 USDC |
| AI Content | AI Social plan | 99 USDC |
| Design | Logo & identity | 499 USDC |
| Design | Social media kit | 299 USDC |
| Design | Packaging design | 799 USDC |
| Design | Brand guidelines | 1,299 USDC |

x402 agent services (testnet XLM, delivered instantly): `marketing-brief` · `sales-script` · `contract-draft`

---

## How It Works

```
Client pays USDC (Freighter wallet)
        ↓
  PaymentSplitter contract (Soroban)
        ↓
  70% → Collaborator wallet  |  30% → Company wallet
        ↓
  Collaborator cashes out locally via Pollar SEP-24
```

```
AI agent → GET /api/x402/:service
        ↓  HTTP 402 — price + payment instructions
  Agent pays XLM on Stellar testnet
        ↓  HTTP 200 — service content delivered
```

---

## Architecture

```
front/       React 19 + Vite + TypeScript  (Vercel)
back/        Node.js serverless API + Firestore  (Vercel)
contracts/   Soroban smart contracts  (Rust)
ai/          Autonomous payment agent CLI  (TypeScript, x402)
docs/        Architecture, threat model, runbooks
```

### Smart Contracts (Stellar testnet)

| Contract | Testnet address | Purpose |
|---|---|---|
| **PaymentSplitter** | `CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P` | Receives USDC, splits 70/30 |
| **ProposalRegistry** | `CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5` | Anchors proposal PDF hashes |
| **AgentRegistry** | `CBXGU5BXKIGCAM53AA6L2DZZIKK6FLRQVMLM3BXOQFZAKLLUGFAUVDMU` | Registers and verifies AI agents |
| **Bóveda** | `CCQPCPWS2QY33QC62XFLIX66ZB24SYG6CQZGDRGDOMNDLRPSBSQOWWKV` | Demo vault (v1 legacy — redeploy pending) |

### Tech Stack

| Layer | Stack |
|---|---|
| **Smart contracts** | Rust + Soroban SDK v30 |
| **Frontend** | React 19, Vite 6, TypeScript, Wouter, Framer Motion |
| **Backend** | Node.js serverless on Vercel, Firebase Admin SDK |
| **Auth** | Firebase Auth + WebAuthn passkeys + magic-link client login |
| **Payments** | USDC on Stellar testnet via Freighter, Coinbase EUR/USD rate proxy |
| **Collaborator payout** | Pollar SEP-24 fiat off-ramp |
| **Agent payments** | HTTP 402 x402 protocol on Stellar (XLM testnet) |
| **Database** | Firebase Firestore |

---

## Status

| Feature | Status |
|---|---|
| AI agent x402 payments (XLM testnet) | ✅ Live |
| Client USDC invoices via Freighter | ⚠️ Pending contract redeploy |
| Proposal PDF anchoring on-chain | ✅ Live (legacy registry) |
| Pollar SEP-24 cash-out | 🔄 Planned |
| Mainnet deployment | 🔒 Not yet deployed |

> All transactions run on **Stellar testnet**. No real funds are used.

---

## Screenshots

![AI BORA landing page](docs/screenshots/desktop-home.png)

![Agent payment confirmed on Stellar testnet](docs/screenshots/demo.gif)

---

## Run Locally

```bash
git clone https://github.com/JennyT3/AI-BORA--STELLAR.git
cd AI-BORA--STELLAR

npm --prefix front install
npm --prefix back install

cp back/.env.example back/.env.local   # fill in Stellar keys + Firebase credentials
cp front/.env.example front/.env.local # fill in VITE_FIREBASE_* values

npm --prefix front run dev   # http://localhost:5173
npm --prefix back run dev    # http://localhost:3001
```

Requires Node.js 22+. The landing page and `/agent-x402-demo` work without Firebase. All other routes (`/services`, `/payment/:id`, `/admin`) require Firebase web config.

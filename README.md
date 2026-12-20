# AI BORA — Automatic Payments on Stellar

[![Live demo](https://img.shields.io/badge/Live%20demo-ai--bora--stellar.vercel.app-ff6f2e?style=for-the-badge)](https://ai-bora-stellar.vercel.app)
[![Stellar testnet](https://img.shields.io/badge/Stellar-testnet-08b6e6?style=for-the-badge)](https://stellar.expert/explorer/testnet/contract/CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P)

## What is this?

AI BORA is a marketing agency platform where **clients pay in USDC on Stellar** and the money is automatically split between the collaborator (70%) and the company (30%) — no manual transfers, no bank delays.

It also lets **AI agents buy services autonomously** using the x402 payment protocol over HTTP.

---

## The Problem

Marketing agencies waste time chasing payments and manually paying freelancers. International transfers are slow and expensive. Clients in one country, collaborators in another — payments get stuck.

## The Solution

- Client receives a proposal → reviews it → pays with one click (Freighter wallet, USDC)
- A Soroban smart contract (`PaymentSplitter`) splits the payment instantly on-chain:
  - **70% → Collaborator** (direct to their Stellar wallet)
  - **30% → Company**
- Collaborators can cash out USDC to local currency (Mobile Money, PIX, bank transfer) via Pollar
- Every proposal PDF is anchored on-chain for verification (`ProposalRegistry`)

---

## Live Demo

**Try it now:** [ai-bora-stellar.vercel.app/agent-x402-demo](https://ai-bora-stellar.vercel.app/agent-x402-demo)

Watch an AI agent:
1. Request a service (marketing brief, sales script, or contract draft)
2. Receive an HTTP 402 Payment Required response with the price
3. Create a temporary wallet, fund it via Friendbot
4. Pay in XLM on Stellar testnet
5. Get the service delivered — all in seconds

No wallet extension needed. No real money used.

---

## Services (USDC prices)

| Service | Price |
|---|---|
| Marketing brief | 1.00 USDC |
| Sales script | 0.50 USDC |
| Contract draft | 2.00 USDC |
| Social media management | 299 USDC/month |
| Logo design | 299 USDC |
| Website / landing page | 799 USDC |
| Facebook/Instagram Ads | 399 USDC/month |
| WhatsApp chatbot | 349 USDC |
| AI & automation | 499 USDC |
| Professional photography | 299 USDC |
| Strategic consulting | 199 USDC/session |

---

## Architecture

```
Client pays USDC (Freighter)
        ↓
  PaymentSplitter (Soroban)
        ↓
  70% → Collaborator wallet
  30% → Company wallet
        ↓
  Collaborator cashes out locally via Pollar SEP-24
```

```
AI agent calls GET /api/x402/:service
        ↓
  HTTP 402 Payment Required (price + payment instructions)
        ↓
  Agent pays XLM on Stellar testnet
        ↓
  HTTP 200 — service delivered
```

### Stack

```
front/       React 19 + Vite + TypeScript (Vercel)
back/        Node.js serverless API + Firestore (Vercel)
contracts/   Soroban smart contracts (Rust)
ai/          Autonomous payment agent CLI (TypeScript, x402)
```

### Smart Contracts (Stellar testnet)

| Contract | Purpose |
|---|---|
| `PaymentSplitter` | Receives USDC, splits 70/30 collaborator/company |
| `ProposalRegistry` | Anchors proposal PDF hashes on-chain |
| `AgentRegistry` | Registers and verifies AI agents |

---

## Status

| Feature | Status |
|---|---|
| AI agent x402 payments (XLM testnet) | Live |
| Client USDC invoices via Freighter | Pending contract redeploy |
| Pollar SEP-24 cash-out | Planned |
| Mainnet | Not deployed |

> Everything runs on **Stellar testnet**. No real funds are used.

---

## Screenshots

![AI BORA landing](docs/screenshots/desktop-home.png)

![Agent payment confirmed](docs/screenshots/demo.gif)

---

## Run locally

```bash
# Frontend
cd front && npm install && npm run dev

# Backend
cd back && npm install && npm run dev
```

Requires Node.js 22+. Copy `back/.env.example` to `back/.env` and fill in the Stellar keys.

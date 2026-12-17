# AI BORA — Agentic Sales on Stellar

[![Stellar](https://img.shields.io/badge/Stellar-Soroban%20Testnet-orange)](https://stellar.org)
[![Ship It](https://img.shields.io/badge/BAF-Ship%20It%20Hackathon-blue)](https://www.thebafnetwork.com/hackathons/ar/ship-it/)

**On-chain proposals, autonomous AI payments, and instant 70/30 profit sharing on Stellar.**

Built for the **BAF Ship It Hackathon (Dec 2026)**.

---

## What it does

AI BORA automates the full B2B sales cycle on Stellar:

1. **Proposals** are generated as PDFs, SHA-256 hash anchored on-chain via `ProposalRegistry`
2. **Clients** accept via magic-link; acceptance triggers status update on-chain
3. **Collaborators** pick tasks; completion triggers payment
4. **Payments** settle in USDC on Stellar → `PaymentSplitter` executes 70/30 split on-chain
5. **Autonomous AI agents** pay for services directly using x402 (memo-based replay protection)
6. **Pollar** moves the collaborator 30% from Stellar USDC to local fiat (Africa ↔ LatAm)

---

## Smart Contracts (Stellar Testnet)

| Contract | Address | Explorer |
|----------|---------|---------|
| **ProposalRegistry** | `CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5` | [view](https://stellar.expert/explorer/testnet/contract/CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5) |
| **PaymentSplitter** | `CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P` | [view](https://stellar.expert/explorer/testnet/contract/CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P) |
| **AgentRegistry** | `CCXDYLNIWJJB7VNTUWBWJOH26LUZOXKE24JWOPE7Y2E3MOTX2TC66T7M` | [view](https://stellar.expert/explorer/testnet/contract/CCXDYLNIWJJB7VNTUWBWJOH26LUZOXKE24JWOPE7Y2E3MOTX2TC66T7M) |

- **ProposalRegistry** — stores PDF hash + status (`pending → accepted → paid`)
- **PaymentSplitter** — 70% company / 30% collaborator, on every payment
- **AgentRegistry** — registers AI agent identities, tracks per-agent earnings

---

## Repository Structure

```
.
├── front/       React + Vite + TypeScript (Vercel)
├── back/        Vercel Serverless Functions + Firestore
├── contracts/   Soroban smart contracts (Rust)
└── ai/          Autonomous payment agent (x402)
```

| Package | Stack | Key commands |
|---------|-------|--------------|
| `front` | React 19, Vite 6, Tailwind 4 | `npm --prefix front run dev` |
| `back` | Vercel Functions, firebase-admin | `npm --prefix back run lint` |
| `contracts` | Soroban SDK (Rust) | `cargo test --workspace --manifest-path contracts/Cargo.toml` |
| `ai` | TypeScript, Stellar SDK | `npm --prefix ai start` |

---

## Quick Start (2 min)

```bash
# 1. Install
npm --prefix front install && npm --prefix back install && npm --prefix ai install

# 2. Configure
cp front/.env.example front/.env.local
cp back/.env.example back/.env.local

# 3. Run
npm --prefix front run dev        # → http://localhost:3000
npx vercel dev --cwd back --listen 3001
```

---

## API Routes

| Route | Purpose |
|-------|---------|
| `stellar-pay.ts` | USDC payment → PaymentSplitter 70/30 |
| `anchor-proposal.ts` | Anchors PDF hash on ProposalRegistry |
| `sign-and-submit.ts` | Signs and submits Soroban contract calls |
| `verify-payment.ts` | Webhook: validates Stellar payment memo, blocks replay |
| `register-agent.ts` | Registers an AI agent in AgentRegistry |
| `agent-earnings.ts` | Reads per-agent earnings from contract |
| `task-approve.ts` | Admin: approve / reject / request revision |
| `pollar-register.ts` | Provisions collaborator Pollar custodial wallet |
| `pollar-fund.ts` | Funds collaborator Pollar wallet on-chain |
| `client-magic-link.ts` | Issues single-use login link |
| `client-login-validate.ts` | Validates magic-link token |

---

## Payment Flows

### Human client
```
Admin creates proposal → PDF + hash anchored on-chain (ProposalRegistry)
Client accepts via magic-link → on-chain status update
Collaborator completes task → task-approve marks done
Client pays USDC → /api/stellar-pay → PaymentSplitter 70/30
Collaborator 30% → Pollar wallet → off-ramp to Mobile Money / PIX / SPEI
```

### Autonomous AI agent
```
ai/agent.ts self-registers in AgentRegistry (on-chain)
Builds USDC payment tx with memo: AI-BORA:<serviceId>
Submits to Horizon
/api/verify-payment validates memo, prevents replay
Service delivered
```

---

## Pollar Integration

Collaborator 30% moves from Stellar USDC to local fiat across Africa ↔ LatAm (Mobile Money, PIX, SPEI, PSE, ACH, bank) via SEP-24.

```
PaymentSplitter 30% → Pollar custodial Stellar wallet (auto-funded via /api/pollar-fund)
Collaborator → "Cash out" in dashboard → browser SDK → getRampsQuote → createOffRamp
```

| Key | Where | Env var |
|-----|-------|---------|
| Secret (`sec_…`) | Server only | `POLLAR_SECRET_KEY` |
| Publishable (`pk_…`) | Browser only | `VITE_POLLAR_PUBLIC_KEY` |

---

## Security

- `require_auth()` on all state-changing contract functions
- Firebase admin credentials and Stellar secrets stay server-side
- Magic-link tokens are single-use
- Memo-based replay protection on AI agent payments
- Server-side hash verification before anchoring (tamper-proof)

See `SECURITY_NOTES.md` for details.

---

## Links

- **Live App**: https://ai-bora-stellar.vercel.app
- **Source**: https://github.com/JennyT3/AI-BORA--STELLAR
- **Stellar Explorer**: https://stellar.expert/explorer/testnet
- **Pollar Docs**: https://docs.pollar.xyz
- **BAF Ship It**: https://www.thebafnetwork.com/hackathons/ar/ship-it/

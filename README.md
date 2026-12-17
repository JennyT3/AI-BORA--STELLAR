# AI BORA — Agentic Sales on Stellar

[![Stellar](https://img.shields.io/badge/Stellar-Soroban%20Testnet-orange)](https://stellar.org)
[![BAF Ship It](https://img.shields.io/badge/BAF-Ship%20It%20Hackathon-blue)](https://www.thebafnetwork.com/hackathons/ar/ship-it/)

**On-chain proposals, autonomous AI payments, and 70/30 profit sharing on Stellar.**

---

## What it does

1. **Proposals** — PDF generated, SHA-256 hash anchored on `ProposalRegistry`
2. **Clients** accept via magic-link; status updated on-chain
3. **Collaborators** pick tasks; completion triggers payment
4. **Payments** in USDC → `PaymentSplitter` executes 70/30 split on-chain
5. **AI agents** pay for services via x402 (memo-based replay protection)
6. **Pollar** moves the collaborator 30% from Stellar USDC to local fiat (Africa ↔ LatAm)

---

## Smart Contracts (Stellar Testnet)

| Contract | Address | Explorer |
|----------|---------|---------|
| **ProposalRegistry** | `CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5` | [view](https://stellar.expert/explorer/testnet/contract/CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5) |
| **PaymentSplitter** | `CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P` | [view](https://stellar.expert/explorer/testnet/contract/CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P) |
| **AgentRegistry** | `CCXDYLNIWJJB7VNTUWBWJOH26LUZOXKE24JWOPE7Y2E3MOTX2TC66T7M` | [view](https://stellar.expert/explorer/testnet/contract/CCXDYLNIWJJB7VNTUWBWJOH26LUZOXKE24JWOPE7Y2E3MOTX2TC66T7M) |

---

## Structure

```
front/       React 19 + Vite 6 + Tailwind 4 (Vercel)
back/        Vercel Serverless Functions + Firestore
contracts/   Soroban smart contracts (Rust)
ai/          Autonomous payment agent (x402)
```

| Package | Key commands |
|---------|--------------|
| `front` | `npm --prefix front run dev` / `build` / `lint` |
| `back` | `npm --prefix back run lint` |
| `contracts` | `cargo test --workspace --manifest-path contracts/Cargo.toml` |
| `ai` | `npm --prefix ai start` |

---

## Quick Start

```bash
npm --prefix front install && npm --prefix back install
cp front/.env.example front/.env.local && cp back/.env.example back/.env.local
npm --prefix front run dev        # → http://localhost:3000
npx vercel dev --cwd back --listen 3001
```

---

## API Routes

| Route | Purpose |
|-------|---------|
| `stellar-pay.ts` | USDC payment → PaymentSplitter 70/30 |
| `anchor-proposal.ts` | Anchors PDF hash on ProposalRegistry |
| `sign-and-submit.ts` | Signs + submits Soroban contract calls |
| `verify-payment.ts` | Validates Stellar payment memo, blocks replay |
| `register-agent.ts` | Registers AI agent in AgentRegistry |
| `agent-earnings.ts` | Reads per-agent earnings from contract |
| `task-approve.ts` | Admin: approve / reject / request revision |
| `pollar-register.ts` | Provisions collaborator Pollar custodial wallet |
| `pollar-fund.ts` | Funds collaborator Pollar wallet on-chain |
| `client-magic-link.ts` | Issues single-use login link |
| `client-login-validate.ts` | Validates magic-link token |

---

## Security

- `require_auth()` on all state-changing contract functions
- Firebase admin credentials and Stellar secrets stay server-side only
- Magic-link tokens are single-use
- Memo-based replay protection on AI agent payments
- Server-side hash verification before anchoring

---

## Links

- **Live App**: https://ai-bora-stellar.vercel.app
- **Source**: https://github.com/JennyT3/AI-BORA--STELLAR
- **Stellar Explorer**: https://stellar.expert/explorer/testnet
- **BAF Ship It**: https://www.thebafnetwork.com/hackathons/ar/ship-it/
- **Pollar**: https://docs.pollar.xyz

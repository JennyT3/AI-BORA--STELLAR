# AI BORA — Business Model & Sustainability (#187)

> **Status:** Pre-revenue, planning only (as of 2026-12-18). The project is in testnet/demo stage: **no paying customers, no revenue collected to date, and no mainnet deployment**. The pricing below is proposed and **not enabled** in the contracts, backend, frontend, or any billing system. Do not treat these numbers as live pricing, bookings, or traction.

## Current state (what is free today)

- The public testnet demo and repository are **free to use**. No invoice platform fee, agent subscription, or usage billing is charged anywhere in the current codebase. The landing page displays a planned-business-model note linking to this document and states that the testnet demo is free, AI BORA generates no revenue today, and client USDC invoicing is pending the hardened PaymentSplitter redeploy.
- `PaymentSplitter` splits received USDC between the vendor and collaborator (default 70/30) and has **no protocol/platform fee parameter**. The backend creates and verifies invoices without creating fee invoices or collecting payment for itself.
- There are **no paying customers and zero revenue to date**. Any public description that implies live revenue would be inaccurate until billing is implemented, enabled, and verified.

## Planned revenue mechanisms (not yet enabled)

### 1. Platform fee on processed invoice volume — proposed **1.0%**

- **Proposed rate:** **1.0% (100 basis points)** of **successfully settled invoice volume**, charged to the vendor. This is a **proposed, not-yet-enabled** rate.
- **Chargeable event:** only invoices that are paid and fully settled through the escrow/split flow. Failed, cancelled, refunded, or expired invoices would not incur a fee.
- **How it could be collected (undecided):** either as a fee deducted at settlement (requires a contract/ABI change or a separate fee-collection step) or as a monthly invoice based on reconciled settled volume (backend/Firestore reporting plus billing provider). Neither path is implemented.
- **Formula for validation (not a forecast):** `fee revenue = settled invoice volume × 1.0% × collection rate − refunds/chargebacks − payment-processing costs`.
- **Honest caveat:** Stellar settlement fees are near-zero, so the platform fee has to be justified by invoicing workflow, escrow/refund safety, reconciliation, and reconciliation-backed reporting rather than by blockchain fees. A 1.0% rate may be too high or too low for small vendors; it must be tested with real users before being enabled.

### 2. SaaS subscription for the agent tier — proposed **US$49/month per workspace**

- **Proposed price:** **US$49 per workspace per month**, clearly **planned and not yet enabled/billed**.
- **Target customer:** teams and developers using the x402 agent-payment API/CLI at higher volume who need hosted analytics, higher rate limits/quotas, API-key management, and priority support.
- **Free tier:** the current testnet demo and basic x402 agent flow remain free; a paid tier would only be introduced after a working hosted agent product and usage limits exist.
- **Implementation status:** no subscription checkout, entitlement checks, API-key billing, or Stripe/Pollar billing integration exists yet. The current backend is serverless with Firestore-backed rate limits and has no paid-plan concept.

## What remains free / testnet-only

The testnet demo, local development, smart-contract tests, and documentation are free. Mainnet deployment is blocked on technical, security, and operational gates (see [MAINNET_CHECKLIST.md](MAINNET_CHECKLIST.md) and [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md)); no production pricing should be published as live until billing and legal/terms review are complete.

## Cost drivers to measure

Actual unit economics have **not been measured in production**; these are the expected ongoing cost drivers:

| Cost driver | Why it matters | What to measure |
|---|---|---|
| Stellar Horizon / Soroban RPC | Transaction submission, simulation, and reconciliation calls; public RPC can be rate-limited, so a dedicated provider may be needed at volume | Requests per invoice/agent payment, RPC provider bill, retry/error volume |
| Vercel hosting (front + back + cron) | Serverless function invocations, bandwidth, build minutes, scheduled split reconciliation | Monthly Vercel bill, invocation/function duration per 1,000 invoices, cold-start/error rate |
| Firebase (Firestore + Auth) | Invoice, payment, audit, rate-limit, and auth documents; reads/writes during reconciliation | Daily reads/writes, storage, auth MAU, bill per 1,000 invoices |
| Resend / transactional email | Invoice/payment notifications | Emails sent and delivery/bounce cost per invoice |
| Pollar / off-ramp provider | Collaborator fiat payout flow (provider fees/limits to be confirmed) | Off-ramp volume, provider fees, failure/retry rate |
| Security & maintenance | Dependency updates, secret rotation, monitoring, contract audits, support | Engineering hours per month, audit/security spend, support tickets |
| Monitoring/alerting | Uptime, failed splits, large/unexpected payments, signing audit review | Tooling cost and response time per incident |

## Metrics needed to validate the model

Before claiming product-market fit or enabling billing, measure real (non-fabricated) numbers:

1. **Invoice volume & take rate:** total settled USDC/EUR invoice volume, number of paid invoices, average invoice size, refund/cancellation rate, and fee collection rate if a 1.0% fee were applied.
2. **Vendor adoption:** active paying vendors, repeat vendors, time from signup to first paid invoice, and willingness-to-pay interviews / signed pilot agreements.
3. **Agent tier demand:** paid x402 requests per day/week, unique agent/developer workspaces, free-to-paid conversion, retention/churn, and support requests per workspace.
4. **Unit economics:** infrastructure cost per 1,000 invoices and per 1,000 agent requests, gross margin at the proposed 1.0% fee and US$49/month subscription, and support cost per account.
5. **Risk/quality:** failed splits, reconciliation incidents, fraud/dispute/chargeback losses, and refund turnaround.

Validation rule of thumb: the model is only credible when observed fee/subscription revenue per cohort exceeds variable infrastructure + support cost with a margin that can fund security/maintenance, and when at least a small cohort of real users has paid or signed a paid pilot. No such cohort or revenue exists today.

## Gating checklist before enabling any charge

- [ ] Write and review public pricing terms, refund/cancellation policy, and invoice/tax handling.
- [ ] Implement and test billing (platform fee accounting and/or subscription entitlements) with reconciliation to Firestore and on-chain data.
- [ ] Decide and audit any contract/ABI change needed to collect a platform fee; do not silently alter the 70/30 split semantics without a redeploy and tests.
- [ ] Run a consent-based paid pilot on testnet/staging or mainnet with real users and recorded metrics; do not claim live revenue before it exists.
- [ ] Measure infrastructure/support costs and confirm the proposed 1.0% fee and US$49/month tier are sustainable or revise them openly.
- [ ] Update README, landing copy, and this document with actual pricing/status only after billing is enabled and verified.

## Related

- [README — Business Model & Sustainability](../README.md#business-model--sustainability)
- [ROADMAP.md](ROADMAP.md) · [MILESTONES.md](MILESTONES.md) · [MAINNET_CHECKLIST.md](MAINNET_CHECKLIST.md) · [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md)

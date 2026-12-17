# Environment variables

Every variable read by the code, where it is read, and whether it is a secret.
Templates live in `front/.env.example`, `back/.env.example` and `ai/.env.example`.

> Never commit real values. Secrets belong in the Vercel project settings (API)
> or in a local, git-ignored `.env.local` / `.env` file.

## API (`back/`, Vercel serverless functions)

| Variable | Secret | Required | Used in | Notes |
|---|---|---|---|---|
| `FIREBASE_PROJECT_ID` | no | yes | all routes using Firestore / Auth | firebase-admin service account |
| `FIREBASE_CLIENT_EMAIL` | no | yes | same | firebase-admin service account |
| `FIREBASE_PRIVATE_KEY` | **yes** | yes | same | keep the `\n` escapes; they are converted at runtime |
| `VENDOR_SECRET` | **yes** | yes | `stellar-pay`, `anchor-proposal`, `sign-and-submit` | signs contract calls |
| `VENDOR_PUBLIC` | no | yes | `stellar-pay`, `sign-and-submit` | must be the public key of `VENDOR_SECRET` |
| `STELLAR_ADMIN_SECRET` | **yes** | no | `anchor-proposal`, `sign-and-submit` | fallback when `VENDOR_SECRET` is unset |
| `STELLAR_ADMIN_PUBLIC` | no | no | `sign-and-submit` | fallback when `VENDOR_PUBLIC` is unset |
| `USDC_ISSUER` | no | no | `stellar-pay` | defaults to the testnet issuer `GBBD47IF…LFLA5` |
| `USDC_CONTRACT_ID` | no | for splits | `stellar-pay` | Soroban token contract for USDC; without it the 70/30 split is skipped |
| `PAYMENT_SPLITTER_CONTRACT` | no | no | `stellar-pay` | defaults to the testnet deployment |
| `PROPOSAL_REGISTRY_CONTRACT` | no | no | `anchor-proposal`, `verify-proposal`, `sign-and-submit` | defaults to the testnet deployment |
| `INTERNAL_API_KEY` | **yes** | for server-to-server | `set-admin-claim`, `sign-and-submit`, `anchor-proposal`, `send-email` | generate with `openssl rand -hex 32`; endpoints that need it return 503 when unset |
| `RESEND_API_KEY` | **yes** | for email | `send-email`, `client-magic-link` | |
| `POLLAR_SECRET_KEY` | **yes** | for Pollar | `services/pollar.ts` | must start with `sec_` |
| `APP_URL` | no | no | `client-magic-link` | base URL for magic links, default `https://aibora.pt` |
| `ALLOWED_ORIGINS` | no | no | `_lib/security.ts` | comma-separated extra CORS origins |

## Front (`front/`, Vite)

Only `VITE_*` variables reach the browser, so none of them may hold a secret.

| Variable | Required | Used in | Notes |
|---|---|---|---|
| `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_MEASUREMENT_ID` | yes | `services/firebase.ts` | Firebase web config (public by design) |
| `VITE_API_URL` | no | API calls | empty in production (Vercel rewrite); `http://localhost:3001` in development |
| `VITE_POLLAR_PUBLIC_KEY` | for Pollar | `services/pollar.ts` | publishable key (`pk_…`) |
| `VITE_USDC_ISSUER` | no | `config/contracts.ts`, `pages/Payment.tsx` | defaults to the testnet issuer |
| `VITE_VENDOR_PUBLIC` | yes for payments | `pages/Payment.tsx` | must match the API's `VENDOR_PUBLIC` |

## Agent (`ai/`)

| Variable | Secret | Required | Notes |
|---|---|---|---|
| `CLIENT_SECRET` | **yes** | yes | testnet account that pays for services (`STELLAR_CLIENT_SECRET` is accepted as an alias) |
| `VENDOR_PUBLIC` | no | yes | account that receives the agent's payments |

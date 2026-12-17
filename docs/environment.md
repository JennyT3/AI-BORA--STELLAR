# Environment variables

Use the package-specific example files for local work. Vite exposes `VITE_*` values in the browser bundle.

## Frontend

| Variable | Used by | Visibility |
| --- | --- | --- |
| `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_PROJECT_ID` | Firebase initialization and local demo fallback | Public configuration |
| `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_MEASUREMENT_ID` | Firebase web app configuration | Public configuration |
| `VITE_API_URL` | API origin for payments, verification, email and sign-in. Leave empty to use the same-origin proxy | Public |
| `VITE_VENDOR_PUBLIC` | Optional Stellar testnet recipient override for the browser agent demo | Public |
| `VITE_USDC_ISSUER` | Stellar testnet USDC issuer in frontend contract configuration. Checkout uses the API's issuer | Public |
| `VITE_POLLAR_PUBLIC_KEY` | Pollar browser wallet integration | Publishable key |

## Backend

| Variable | Used by | Visibility |
| --- | --- | --- |
| `VENDOR_PUBLIC` | Authoritative testnet invoice recipient and agent verification recipient | Public |
| `VENDOR_SECRET` | Testnet signer for collaborator splits and optional fallback signer for proposal anchoring | Secret |
| `STELLAR_ADMIN_SECRET`, `STELLAR_ADMIN_PUBLIC` | Proposal anchoring signer and account configuration | Secret key and public key, respectively |
| `USDC_ISSUER`, `USDC_CONTRACT_ID` | Issuer of the accepted testnet USDC asset and Soroban token contract used for splits | Public |
| `PROPOSAL_REGISTRY_CONTRACT`, `PAYMENT_SPLITTER_CONTRACT` | Deployed Soroban contracts used by the API. See the [redeployment guide](deploy-contracts.md) | Public |
| `AGENT_REGISTRY_CONTRACT` | Testnet AgentRegistry address used by the deployment compatibility check | Public |
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | Firebase Admin service account and project | The private key is secret |
| `INTERNAL_API_KEY` | Shared credential for privileged internal API routes | Secret |
| `RESEND_API_KEY`, `POLLAR_SECRET_KEY` | Transactional email and collaborator wallet provisioning | Secret |
| `APP_URL` | Public application origin for magic links | Public |
| `WEBAUTHN_ORIGIN` | Exact staff web origin used to issue and verify passkey challenges. Use `http://localhost:5173` for local development or the chosen HTTPS hostname for staff sign-in | Public |
| `ALLOWED_ORIGINS` | Optional comma-separated browser origins in addition to the API defaults | Public |
| `VERCEL` | Platform-provided flag for choosing the trusted client IP source | Platform setting |
| `BACKEND_PORT` | Local API listener and Vite proxy port. Defaults to `3001`. Set it in both command environments to override | Local setting |

Configure Firestore time-to-live policies on `staff_passkey_challenges.expiresAt` and `api_rate_limits.expiresAt` to clean up abandoned challenges and inactive rate limit records. The API enforces challenge expiration before Firestore deletes the document. [Firestore TTL policies](https://firebase.google.com/docs/firestore/ttl)

## Agent CLI

| Variable | Used by | Visibility |
| --- | --- | --- |
| `CLIENT_SECRET` | Funded testnet account that signs agent payments | Secret |
| `VENDOR_PUBLIC` | Testnet payment recipient. Set it to the same address as the verifying backend | Public |
| `API_URL` | AI BORA API origin for verifying confirmed agent transactions | Public |

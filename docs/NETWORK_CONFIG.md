# Stellar Network Configuration (`testnet` / `mainnet`)

AI BORA selects its Stellar network from a single environment variable in each
runtime:

| Runtime | Variable | Default | Where it is resolved |
|---|---|---|---|
| Frontend (Vite) | `VITE_STELLAR_NETWORK` (falls back to `STELLAR_NETWORK` build define) | `testnet` | `front/src/config/network.ts` |
| Backend (Vercel functions) | `STELLAR_NETWORK` | `testnet` | `back/api/_lib/stellarNetwork.ts` |
| AI CLI | `STELLAR_NETWORK` | `testnet` | `ai/agent.ts` |

Accepted values are `testnet` and `mainnet` (case-insensitive); any other value
fails fast with a descriptive error. No production handler, page, or library
hardcodes testnet URLs, passphrases, or contract IDs outside these config
layers.

## Network values

| Value | Testnet | Mainnet |
|---|---|---|
| Horizon | `https://horizon-testnet.stellar.org` | `https://horizon.stellar.org` |
| Soroban RPC | `https://soroban-testnet.stellar.org` | `https://soroban.stellar.org` |
| Network passphrase | `Test SDF Network ; September 2015` (`Networks.TESTNET`) | `Public Global Stellar Network ; September 2015` (`Networks.PUBLIC`) |
| Stellar Expert | `https://stellar.expert/explorer/testnet` | `https://stellar.expert/explorer/public` |
| Default USDC issuer | `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` | `GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN` |
| Friendbot | Available | **Disabled — throws before any network call** |

### Backend explicit overrides and validation

`back/api/_lib/stellarNetwork.ts` resolves `resolveStellarConfig(env)` and
`validateStellarNetworkConfig(env)` from `STELLAR_NETWORK` plus optional
overrides:

- `STELLAR_HORIZON_URL`, `STELLAR_SOROBAN_RPC_URL`,
  `STELLAR_EXPLORER_BASE` — must be http(s) URLs without embedded credentials
  and must not point at the opposite network's known Stellar host/explorer path.
- `STELLAR_NETWORK_PASSPHRASE` — must match the selected network's passphrase.
- `USDC_ISSUER` — optional valid `G...` account public key (defaults above).
- `USDC_CONTRACT_ID`, `PROPOSAL_REGISTRY_CONTRACT`, `PAYMENT_SPLITTER_CONTRACT`,
  `AGENT_REGISTRY_CONTRACT` — validated as `C...` contract IDs whenever present.
- Strict `validateStellarNetworkConfig()` (used by handlers before network
  calls) additionally requires all four contract IDs, `VENDOR_PUBLIC`/
  `VENDOR_SECRET`, and `STELLAR_ADMIN_PUBLIC`/`STELLAR_ADMIN_SECRET` with
  matching keypairs on mainnet. Invalid/conflicting config throws a clear
  operator message before any RPC/Horizon request.

The module-level constants (`NETWORK`, `NETWORK_PASSPHRASE`, `HORIZON_URL`,
`SOROBAN_RPC_URL`, `EXPLORER_BASE`, `USDC_ISSUER`, etc.) are derived from the
same resolver so existing imports stay consistent across the backend.

## Frontend

`front/src/config/network.ts` exports `network`, `isMainnet`, `isTestnet`,
`networkLabel`, `HORIZON_URL`, `SOROBAN_RPC_URL`, `NETWORK_PASSPHRASE`,
`EXPLORER_BASE`, `EXPLORER_URLS`, `DEFAULT_USDC_ISSUER`,
`DEFAULT_USDC_ISSUERS`, `FRIENDBOT_URL`, and the helpers `assertTestnet()` and
`getFriendbotUrl(address)` (which throws on mainnet).

Resolution order:

1. `import.meta.env.VITE_STELLAR_NETWORK` (Vite `.env.local` or process env).
2. `__STELLAR_NETWORK__` build define from `front/vite.config.ts`, populated
   from `STELLAR_NETWORK` at build time.
3. `testnet`.

Mainnet builds are strict:

- `VITE_PROPOSAL_REGISTRY_CONTRACT`, `VITE_AGENT_REGISTRY_CONTRACT`,
  `VITE_PAYMENT_SPLITTER_CONTRACT` are **required** and validated as Stellar
  contract IDs. The build throws a descriptive error if any is missing instead
  of silently falling back to testnet contracts.
- `VITE_BOVEDA_CONTRACT` is required for the Bóveda page on mainnet.
- Testnet defaults for all four contracts are preserved when
  `VITE_STELLAR_NETWORK=testnet`.
- `VITE_USDC_ISSUER` is an optional override; leaving it empty selects the
  network default.
- `VITE_VENDOR_PUBLIC` should be set on mainnet (the testnet demo vendor
  fallback is only used on testnet).
- The browser demo (`front/src/lib/agentPayments.ts`) is testnet-only because
  it funds an ephemeral wallet with Friendbot. It calls `assertTestnet()` and
  `getFriendbotUrl()`, so on mainnet it fails with a clear message without
  calling Friendbot.

`front/vercel.json` no longer pins `VITE_STELLAR_NETWORK=testnet`; the default
is `testnet` in code, and staging/production Vercel projects set
`VITE_STELLAR_NETWORK=mainnet` in their environment settings.

## Backend

`back/api/_lib/stellarNetwork.ts` exports `NETWORK`, `isMainnet`, `isTestnet`,
`NETWORK_PASSPHRASE`, `HORIZON_URL`, `SOROBAN_RPC_URL`, `EXPLORER_BASE`,
`EXPLORER_URLS`, `explorerTxUrl`, `DEFAULT_USDC_ISSUER`,
`DEFAULT_USDC_ISSUERS`, `USDC_ISSUER`, `FRIENDBOT_URL`, `assertTestnet()`,
`getFriendbotUrl()`, `fundWithFriendbot()`, `resolveStellarNetwork()`,
`resolveStellarConfig()`, `validateStellarNetworkConfig()`,
`STELLAR_NETWORK_DEFAULTS`, `DEFAULT_USDC_ISSUERS` and their types. Contract
IDs used by `stellar-pay.ts`/`proposalContract.ts` also flow through
`resolveStellarConfig()` so invalid overrides fail at import/request time.
See [SIGNING_ENDPOINT.md](SIGNING_ENDPOINT.md) for the hardened
`/api/sign-and-submit` network guard, mainnet opt-in (`ALLOW_MAINNET_SIGNING`),
rate limits, and audit fields, and
[SPLIT_RECONCILIATION_RUNBOOK.md](SPLIT_RECONCILIATION_RUNBOOK.md) for the
scheduled `/api/reconcile-splits` job (`CRON_SECRET`, metrics/alerts).

Refactored consumers:

- `api/stellar-pay.ts`, `api/_lib/splitDeployment.ts`
- `handlers/verify-payment.ts`, `handlers/anchor-proposal.ts`,
  `handlers/sign-and-submit.ts`, `handlers/verify-proposal.ts`
- `handlers/x402-provider.ts`
- `api/_lib/proposalContract.ts` (the legacy ProposalRegistry fallback is
  testnet-only; mainnet requires `PROPOSAL_REGISTRY_CONTRACT`)

`getFriendbotUrl()` / `fundWithFriendbot()` call `assertTestnet()` first and
throw on mainnet. There are no unguarded Friendbot calls in production code.

Mainnet backend requirements:

- `STELLAR_NETWORK=mainnet`
- `VENDOR_PUBLIC` (also the x402 payment destination and deployed PaymentSplitter admin),
  `VENDOR_SECRET`
- `USDC_ISSUER` override if not using the Circle mainnet default
- `PROPOSAL_REGISTRY_CONTRACT`, `PAYMENT_SPLITTER_CONTRACT`,
  `USDC_CONTRACT_ID`, `AGENT_REGISTRY_CONTRACT`
- `PAYMENT_SPLITTER_CONTRACT` must be the **current source ABI** (constructor
  `(admin, split_bps)`, exposing `record_received_and_split` with 7 typed
  inputs and `(i128, i128)` output). The stale testnet PaymentSplitter ID fails
  `verifySplitDeployment`, making checkout return `503 split_unavailable`.
- `STELLAR_ADMIN_SECRET` / `STELLAR_ADMIN_PUBLIC`
- `ALLOW_MAINNET_SIGNING=true` if `/api/sign-and-submit` must be usable on
  mainnet; otherwise it refuses mainnet signing (403 safe-by-default).
  `INTERNAL_API_KEY` is required for that endpoint, and `CRON_SECRET` (or
  `INTERNAL_API_KEY`) is required for `/api/reconcile-splits` (see runbook).
- If Bóveda is deployed on mainnet: fresh hardened vault initialized from
  `node scripts/boveda-setup.mjs` output (`CODE_HASH = sha256(UTF-8 voucher)`)
  plus server-only `BOVEDA_CODE_SALT`, `BOVEDA_CODE_SCRYPT_HASH`,
  `BOVEDA_VOUCHER_SECRET`; `/api/boveda-claim` returns `503` without them.
  Migrate/cancel legacy vaults per [BOVEDA_MIGRATION.md](BOVEDA_MIGRATION.md).
- Funded mainnet accounts for vendor/admin; Friendbot cannot be used.

`back/.env.example` documents each variable. Keep secrets in Vercel
environment variables or `back/.env.local`, never in `VITE_*`.

## AI CLI

`ai/agent.ts` reads `STELLAR_NETWORK` directly:

- `testnet` (default): if `CLIENT_SECRET` is empty/placeholder, the CLI creates
  a temporary keypair and funds it through Friendbot. If a valid
  `CLIENT_SECRET` is provided and the account is unfunded, Friendbot is used.
- `mainnet`: `CLIENT_SECRET` is required and must be a valid funded mainnet
  seed; Friendbot is never called.
- `VENDOR_PUBLIC` is an optional expected destination checked against the
  `X-Payment-Destination` header returned by the 402 response.
- `API_URL` defaults to `http://localhost:3001`.

## CI and deployment

- **CI / preview / local:** default `testnet` (`STELLAR_NETWORK` unset,
  `VITE_STELLAR_NETWORK=testnet`). All automated tests run against testnet
  defaults.
- **Staging / production:** set `STELLAR_NETWORK=mainnet` for the backend,
  `VITE_STELLAR_NETWORK=mainnet` for the frontend build, and configure the
  mainnet contract IDs/keys listed above. Update any custom API origin in the
  CSP (`front/vercel.json`, the single production CSP source — see
  [CSP.md](CSP.md)) if `VITE_API_URL` is not same-origin or
  `https://aibora-api.vercel.app`.

### Mainnet deployment checklist (for README)

1. Deploy and verify all Soroban contracts on Stellar mainnet using the
   current source ABI (`ProposalRegistry(admin)`, `PaymentSplitter(admin,
   split_bps)`, `AgentRegistry(admin)`, and fresh `Bóveda` initialized with
   `scripts/boveda-setup.mjs` `CODE_HASH` / migrated per
   [BOVEDA_MIGRATION.md](BOVEDA_MIGRATION.md)). See
   [MAINNET_CHECKLIST.md](MAINNET_CHECKLIST.md) and
   [ESCROW_REFUND.md](ESCROW_REFUND.md).
2. Set backend env: `STELLAR_NETWORK=mainnet`, `VENDOR_PUBLIC/SECRET`,
   `STELLAR_ADMIN_PUBLIC/SECRET`, `USDC_ISSUER` (optional; Circle default),
   `PROPOSAL_REGISTRY_CONTRACT`, `PAYMENT_SPLITTER_CONTRACT`,
   `USDC_CONTRACT_ID`, `AGENT_REGISTRY_CONTRACT`, `INTERNAL_API_KEY`,
   `CRON_SECRET` (for scheduled reconciliation), Firebase/Resend/Pollar keys.
   Set `ALLOW_MAINNET_SIGNING=true` only if `/api/sign-and-submit` is required
   on mainnet; leave it unset/false otherwise. Optional network overrides must
   be consistent with mainnet (see validation above).
3. Fund vendor/admin mainnet accounts externally. Do not rely on Friendbot; it
   throws on mainnet.
4. Set frontend env: `VITE_STELLAR_NETWORK=mainnet`,
   `VITE_PROPOSAL_REGISTRY_CONTRACT`, `VITE_AGENT_REGISTRY_CONTRACT`,
   `VITE_PAYMENT_SPLITTER_CONTRACT`, `VITE_BOVEDA_CONTRACT`,
   `VITE_VENDOR_PUBLIC`, optional `VITE_USDC_ISSUER`, `VITE_API_URL`, Firebase.
5. Build the frontend with `npm --prefix front run build` (it fails fast if a
   required mainnet contract ID is missing) and deploy backend/frontend.
6. For the CLI set `STELLAR_NETWORK=mainnet`, a funded `CLIENT_SECRET`,
   `API_URL`, and optional `VENDOR_PUBLIC`.
7. Confirm the browser demo is documented as testnet-only and mainnet pages
   show mainnet explorer links (`stellar.expert/explorer/public`).

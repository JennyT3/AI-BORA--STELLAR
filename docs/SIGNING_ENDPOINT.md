# Signing Endpoint (`/api/sign-and-submit`)

Hardened server-side proposal anchoring fallback. The browser never submits
arbitrary XDR and never sees a secret: the handler validates parameters and
builds the single `store_proposal` contract call itself, then submits it to the
selected Stellar network.

Related: [Network config](NETWORK_CONFIG.md) · [Threat model](THREAT_MODEL.md) · [Split reconciliation runbook](SPLIT_RECONCILIATION_RUNBOOK.md) · [Release checklist](RELEASE_CHECKLIST.md) · [Architecture](ARCHITECTURE.md#api-routes-merged-tree)

## Minimum environment variables

| Variable | Testnet | Mainnet | Notes |
|---|---|---|---|
| `STELLAR_NETWORK` | `testnet` (default) | `mainnet` | Single network selector |
| `INTERNAL_API_KEY` | Required | Required | `x-api-key` gate; endpoint returns `503` when unset, `401` when wrong |
| `VENDOR_SECRET` / `VENDOR_PUBLIC` | `VENDOR_SECRET` (or `STELLAR_ADMIN_SECRET` fallback) required to sign | Required matching pair | Mainnet strict validation requires both vendor and admin keypairs |
| `STELLAR_ADMIN_SECRET` / `STELLAR_ADMIN_PUBLIC` | Optional | Required | Mainnet strict validation requires matching pair |
| `PROPOSAL_REGISTRY_CONTRACT` | Required to anchor | Required | Must be a valid `C...` contract ID |
| `PAYMENT_SPLITTER_CONTRACT`, `USDC_CONTRACT_ID`, `AGENT_REGISTRY_CONTRACT` | Optional (validated if set) | Required | Mainnet strict config validation requires all documented backend contracts |
| `USDC_ISSUER` | Optional (testnet default) | Optional (Circle mainnet default) | Must be a valid `G...` issuer if set |
| `ALLOW_MAINNET_SIGNING` | Ignored / `false` | **Must be `true`** to sign | Safe-by-default: mainnet requests return `403 Mainnet signing disabled` unless explicitly opted in |
| `FIREBASE_*` | Required for audit persistence | Required for audit persistence | Audit writes are best-effort and never block signing |
| Optional overrides | `STELLAR_HORIZON_URL`, `STELLAR_SOROBAN_RPC_URL`, `STELLAR_NETWORK_PASSPHRASE`, `STELLAR_EXPLORER_BASE` | Same | Must match `STELLAR_NETWORK`; validated before network calls |

Mainnet strict validation rejects missing or malformed contract IDs/keypairs
and mismatched `VENDOR_SECRET`/`VENDOR_PUBLIC` or
`STELLAR_ADMIN_SECRET`/`STELLAR_ADMIN_PUBLIC` pairs with clear `503` errors
before any RPC call. Error messages name variables but never echo secret values.

## Request contract

`POST /api/sign-and-submit` with `Content-Type: application/json` and
`x-api-key: <INTERNAL_API_KEY>`.

```json
{
  "operation": "store_proposal",
  "proposalId": "proposal-1",
  "pdfHash": "<64-hex SHA-256>",
  "amount": 12.5,
  "network": "testnet"
}
```

- `operation` defaults to `store_proposal`; any other value returns `400`.
- `proposalId` must be a non-empty string, `pdfHash` a 64-hex SHA-256, and
  `amount` a positive number that converts to safe positive stroops.
- `network` is optional. The `x-stellar-network` header is accepted instead of
  (or in addition to) `body.network`; if both are present they must agree.
- Supported network selectors are only `testnet` and `mainnet`
  (case-insensitive). Anything else returns `400 Unsupported Stellar network`.
  A supported value that differs from configured `STELLAR_NETWORK` returns
  `403 Network mismatch`.
- On mainnet, `ALLOW_MAINNET_SIGNING=true` is required; without it the handler
  returns `403 Mainnet signing disabled` before strict config/RPC work.
- All parameter, registry, key-format, and network checks happen before
  `getAccount`, simulation, signing, or submission. The endpoint only signs the
  server-built `store_proposal` transaction; arbitrary client XDR is ignored.

## Rate limits

Authenticated requests are gated by both limiters from
`back/api/_lib/security.ts`:

- Local in-process limiter: `sign-and-submit`, 20 requests / 60 seconds per
  client IP.
- Shared persistent limiter (`api_rate_limits` in Firestore): same `20/min`
  budget keyed by client IP. If Firestore is unavailable the shared limiter
  fails closed (`503`).

Responses include `X-RateLimit-*` headers and `429` / `Retry-After` when the
budget is exhausted. Local rate limit is checked first, then the shared window.

## Audit logging

Every POST outcome (missing/invalid key, invalid JSON, local/shared rate limit,
invalid network/config, mainnet disabled, missing signing key, unknown
operation, invalid parameters/hash, missing registry, account/simulation/
submission/confirmation failure, unexpected error, success) writes a
best-effort entry to the server-owned `audit_logs` collection via
`writeAuditLog`:

```json
{
  "event": "sign-and-submit",
  "action": "sign_and_submit",
  "actor": "internal-api-key",
  "actorKeyFingerprint": "12-hex sha256 prefix of configured key",
  "operation": "store_proposal",
  "proposalId": "proposal-1",
  "pdfHash": "<64-hex>",
  "hash": "<64-hex>",
  "network": "testnet",
  "requestedNetwork": "mainnet",
  "success": false,
  "status": "failure",
  "statusCode": 403,
  "reason": "network_mismatch",
  "txHash": null,
  "error": null,
  "timestamp": "2026-12-18T00:00:00.000Z",
  "durationMs": 12
}
```

Rules:

- Unauthorized attempts use `actor: "unauthenticated"` and no key fingerprint.
- Secrets, `INTERNAL_API_KEY`, private keys, auth tokens, full signed envelopes,
  and XDR payloads are **never** logged.
- `pdfHash`/`hash` are logged only when they are valid 64-hex hashes; invalid
  raw input is logged as `null`. `proposalId`/operation strings are truncated.
- Audit failure/timeout (1 second) is caught and logged to stderr; it never
  prevents the signing response.

## Tests

`back/test-stellar-network.test.mts` covers network defaults, explicit
overrides, cross-network rejection, malformed contract/issuer errors, and
mainnet strict requirements. `back/test-sign-and-submit.test.mts` covers the
API-key gate, network guard, mainnet opt-in, local/shared rate limits, missing
signing key, audit secret hygiene, audit failure fallback, and successful
audit fields. Run with:

```bash
npm --prefix back run lint
npm --prefix back test
```

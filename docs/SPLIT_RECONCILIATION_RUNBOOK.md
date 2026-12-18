# Split Reconciliation Runbook (`/api/reconcile-splits`)

Operational job for stuck/pending/failed PaymentSplitter splits (`#150`). It
reuses the exact lease, persisted-envelope, and contract-status checks from the
interactive payment flow in `back/api/stellar-pay.ts`, so scheduled retries
cannot pay a split twice.

Related: [Architecture](ARCHITECTURE.md) · [Threat model](THREAT_MODEL.md) · [Signing endpoint](SIGNING_ENDPOINT.md) · [Network config](NETWORK_CONFIG.md) · [Escrow/refund](ESCROW_REFUND.md) · [Mainnet checklist](MAINNET_CHECKLIST.md)

## Endpoint and schedule

- Path: `GET` or `POST /api/reconcile-splits` (dispatched by
  `back/api/[endpoint].ts` via `back/handlers/reconcile-splits.ts`).
- `OPTIONS` returns `200` for CORS preflight; every other method returns `405`
  `{ "error": "Method not allowed" }`.
- `back/vercel.json` schedules `GET /api/reconcile-splits` every 10 minutes:
  `"crons": [{ "path": "/api/reconcile-splits", "schedule": "*/10 * * * *" }]`.
- Vercel Cron invocations are `GET` with `User-Agent: vercel-cron/1.0`,
  `x-vercel-cron-schedule: <cron>`, and — when `CRON_SECRET` is configured —
  `Authorization: Bearer $CRON_SECRET`. The handler logs the cron headers as
  metadata but **never trusts `x-vercel-cron` as sole authentication**.

### Authentication (safe-by-default)

Configure one or both secrets in Vercel/server env:

| Credential | Header | Use |
|---|---|---|
| `CRON_SECRET` | `Authorization: Bearer <CRON_SECRET>` | Vercel Cron (automatic once `CRON_SECRET` is set) and manual admin calls |
| `INTERNAL_API_KEY` | `x-api-key: <INTERNAL_API_KEY>` | Manual admin/local runs |
| Neither configured | — | `503 Endpoint disabled`; do not deploy without one |

Wrong/missing credentials return `401 Unauthorized`. Comparisons are
constant-time. A local per-IP rate limit (`reconcile-splits`, 60/min) caps
abuse. Existing secrets are read at request time, so rotating the env + redeploy
is enough.

## Configuration

| Env | Default | Meaning |
|---|---|---|
| `CRON_SECRET` | unset | Bearer secret for Vercel Cron/manual schedules (generate with `openssl rand -hex 32`) |
| `INTERNAL_API_KEY` | unset | Internal API key gate (also used by `/api/sign-and-submit`) |
| `SPLIT_STALE_MS` | `300000` (5 min) | Paid invoices with `splitStatus=pending` older than this (by `paidAt`/`paymentDate`) are retried. Missing timestamps are treated as stale (legacy records) |
| `SPLIT_PENDING_ALERT_MS` | `900000` (15 min) | Worst-case pending age threshold for `[ALERT]` |
| `SPLIT_RECONCILE_LIMIT` | `25` | Max stale pending + failed invoices retried per run (values below 1 fall back to 25, above 200 clamp to 200); also limits Firestore scan to `min(500, max(4*limit, 100))` |
| `SPLIT_ALERT_WEBHOOK_URL` | unset | Optional HTTP(S) webhook; POSTs JSON on alerts. Non-2xx/timeout/errors swallowed and URL/secret never logged |
| `STELLAR_NETWORK` + contract/key envs | testnet defaults | Validated with `validateStellarNetworkConfig()` before DB/RPC work; mainnet requires full documented contract/key configuration |

`retryFailed` is optional:

- POST body `{ "retryFailed": true }` (JSON; also accepts `application/json`
  requests with no body as defaults)
- or query `?retryFailed=true` on `GET`/`POST`

Invalid boolean values or conflicting body/query values return `400`. Without
this opt-in, failed splits are only counted/alerted, never retried.

## Processing and response

1. Query `invoices` where `splitStatus == "pending"` and `splitStatus == "failed"`
   (equality-only queries avoid composite indexes and still include legacy
   records lacking `paidAt`; ordering by paid time is done in memory oldest
   first).
2. For pending invoices with age `>= SPLIT_STALE_MS` (or missing timestamp),
   call `reconcileInvoiceById(db, invoiceId)` at most once per invoice per run
   (`SPLIT_RECONCILE_LIMIT`).
3. Count failed splits; if opted in, call `retryFailedSplit(db, invoiceId)` at
   most once per invoice (never twice in the same run via dedupe set).
4. Emit structured JSON logs and return a 200 summary even when individual
   reconciliations fail (top-level DB/validation failures return `503`):

```json
{
  "success": true,
  "startedAt": "2026-12-18T00:00:00.000Z",
  "finishedAt": "2026-12-18T00:00:02.000Z",
  "durationMs": 2000,
  "metrics": {
    "pendingCount": 3,
    "stalePendingCount": 1,
    "failedCount": 1,
    "oldestPendingAgeMs": 601000,
    "undatedPendingCount": 0,
    "retriedCount": 1,
    "succeededCount": 1,
    "failedRetryCount": 0,
    "errorCount": 0,
    "durationMs": 2000
  },
  "retryFailedRequested": false,
  "retried": [
    {
      "invoiceId": "inv-1",
      "trigger": "stale_pending",
      "attempted": true,
      "splitStatus": "succeeded",
      "txHash": "<64-hex>",
      "error": null
    }
  ],
  "errors": [],
  "alerts": []
}
```

`retried[].trigger` is `stale_pending` or `retry_failed`; `attempted: false`
means the invoice was already terminal or the guarded retry skipped it.

### Structured logs and metrics

- Every run logs one JSON line to stdout:
  `{"event":"split_reconcile","timestamp":...,"actor":"vercel-cron"|"internal-api-key",...metrics,alerts:[codes],retriedIds:[...]}`.
- On alert conditions it also logs an error line:
  `[ALERT] {"event":"split_reconcile_alert","alert":"[ALERT]",..., "alerts":[...]}`.
- No secrets, headers, tokens, webhook URLs, or client PII are logged; invoice
  IDs, statuses, counts, timings, alert codes, and tx hashes are acceptable.
- `oldestPendingAgeMs` is `0` when no finite pending ages exist; check
  `undatedPendingCount` and `stalePendingCount` for legacy records. Duration is
  both in `metrics.durationMs` and top-level `durationMs`.

## Alerts and response

| Code | Severity | Trigger | Response |
|---|---|---|---|
| `SPLIT_FAILED` | critical | Any invoice with `splitStatus=failed` | Review `invoice_split_jobs/{invoiceId}`, RPC/network config, then decide refund or opt-in `retryFailed` |
| `SPLIT_STALE_PENDING` | warning | Any pending split older than `SPLIT_STALE_MS` detected (even if this run recovers it) | Check success count; if unresolved, inspect job lease/RPC and escalate |
| `SPLIT_PENDING_AGE` | warning | Oldest pending age `>= SPLIT_PENDING_ALERT_MS` | Confirm cron is running and RPC/contract config is healthy |
| `SPLIT_RECONCILE_FAILURES` | critical | Any thrown/returned reconciliation error or retry outcome still `failed` | Check `errors[]`/RPC logs; investigate before client/collaborator communication |

Alert delivery: structured `[ALERT]` stderr log plus optional
`SPLIT_ALERT_WEBHOOK_URL` POST. Webhook errors/timeouts are swallowed and log
only `event: "split_reconcile_alert_webhook_failed"` (never the URL). Route logs
to your log drain and alert on `[ALERT]` or `event:split_reconcile_alert`.

## Manual admin reconciliation procedure

1. Verify current env: `STELLAR_NETWORK`, contract IDs, `VENDOR_SECRET`/
   `VENDOR_PUBLIC`, `CRON_SECRET` or `INTERNAL_API_KEY`; check `GET /api/ping`.
2. Trigger once (replace base URL/secret):

```bash
curl -sS -X POST "https://<backend>/api/reconcile-splits" \
  -H "Content-Type: application/json" \
  -H "x-api-key: $INTERNAL_API_KEY" \
  --data '{"retryFailed":false}'
```

   or as a cron-style call:

```bash
curl -sS "https://<backend>/api/reconcile-splits" \
  -H "Authorization: Bearer $CRON_SECRET"
```

3. Inspect `metrics`, `retried[]`, `errors[]`, and `alerts`. A successful retry
   sets the invoice `splitStatus: "succeeded"`/`splitTxHash`. A still-pending
   invoice is protected by an active job lease or retryable envelope; do not
   force-delete `invoice_split_jobs`.
4. For `failed` splits, first verify `invoice_split_jobs/{invoiceId}` exists and
   its `depositHash` equals the invoice `paymentTxHash`, and no active lease is
   held. Then you may run once with `"retryFailed": true`. The helper atomically
   moves `failed -> pending`, clears the stale attempt/attempts counter, and
   re-enters the same reconciler.
5. If the split cannot execute (wrong/missing network config, RPC outage,
   exhausted on-chain failures), use the admin refund flow:
   `POST /api/stellar-pay` with admin Firebase ID token and
   `{ "action": "refund", "invoiceId": "<id>" }`. It checks on-chain
   `get_status` first, records an unrecorded escrow payment, calls
   `cancel_payment` to refund the stored payer, deletes the job, and writes
   `audit_logs/refund-{invoiceId}`. A completed split returns `409` (irreversible).
6. Never manually edit Firestore statuses or resubmit envelopes outside the
   reconciler; preserve logs/tx hashes for incident review.

## Deploy / config steps

1. Set Vercel backend env: `CRON_SECRET`, `INTERNAL_API_KEY`, `SPLIT_STALE_MS`
   (optional), `SPLIT_PENDING_ALERT_MS`, `SPLIT_RECONCILE_LIMIT`,
   `SPLIT_ALERT_WEBHOOK_URL` (optional), plus the documented Stellar envs for
   the selected network.
2. Deploy with `back/vercel.json` (contains the 10-minute cron). Confirm the
   cron appears in Vercel project Schedules/Cron Jobs and first run returns 200
   with `actor: "vercel-cron"` in logs.
3. Confirm unauthenticated requests return `401` and missing both secrets makes
   the endpoint return `503` before go-live.
4. Add log-based alerting on `event:"split_reconcile_alert"` / `[ALERT]`.

## Guarantees against double payout

- **Lease:** `reconcileSplit` checks `invoice_split_jobs.lease.expiresAt` inside
  a Firestore transaction and only one lease holder may save attempt/success/
  failure transitions (`lease.id` verified on every write). Concurrent cron or
  user check requests skip the job without sending a transaction.
- **Persisted envelope:** before the first RPC submission the exact signed
  transaction envelope, `txHash`, ledger bounds, and expiry are stored in the
  job. Reconciliation verifies the stored envelope hash/passphrase, resubmits
  the same envelope after `SPLIT_RESUBMIT_MS`, and only replaces an expired
  attempt when RPC history covers every ledger where it could have executed.
  Unknown/failed outcomes leave the job pending for later reconciliation.
- **State checks:** invoice must be `paid` with `splitStatus=pending` and
  `paymentTxHash == job.depositHash`; updates re-check lease/status in a
  transaction; `reconcileLegacySplit` only resolves a recorded legacy tx hash
  and never rebuilds a payment.
- **Contract checks:** PaymentSplitter `record_received_and_split` is
  create-only by payment ID, checks `PendingTotal` solvency and admin auth, and
  cannot double-pay or redirect recorded recipients. Refund checks on-chain
  `get_status`; `completed` returns `409`, and `cancel_payment` only refunds the
  stored payer.
- **Failed retry guard:** `retryFailedSplit` requires `status=paid`,
  `splitStatus=failed`, a matching job with `depositHash == paymentTxHash`,
  valid job vendor/contract/token IDs, and no active lease. It atomically resets
  to pending and clears the old attempt so the reconciler rebuilds; if an older
  tx actually succeeded, the contract's duplicate payment ID reverts the new
  call. Without explicit `retryFailed: true`, failed splits are never retried.

## Key rotation

Follow [THREAT_MODEL.md](THREAT_MODEL.md) section 5.3 for `INTERNAL_API_KEY`,
`VENDOR_SECRET`/`VENDOR_PUBLIC`, `STELLAR_ADMIN_*`, Firebase keys, and contract
rotation. For `CRON_SECRET`: update the Vercel Production env, redeploy, wait
for the next cron invocations, and verify logs show `200`/`actor: "vercel-cron"`
(401 on the first run after editing env before redeploy is expected). Never log
either secret.

## Testing

Automated coverage:

- `back/test-reconcile-splits.test.mts` — auth (cron bearer/internal key/
  unauthenticated/disabled safe default), stale pending retry once, fresh
  pending no retry, idempotent repeated runs, opt-in failed retry, metrics/
  `[ALERT]` logs, webhook success/failure swallowing, no secret leakage.
- `back/test-sign-and-submit.test.mts` — signing network/mainnet/rate-limit/
  audit tests from [SIGNING_ENDPOINT.md](SIGNING_ENDPOINT.md).
- `back/test-stellar-network.test.mts` — env override/consistency validation.
- `back/test-local-api.test.mjs` — new handler is registered and returns `405`
  for unsupported methods (including PATCH).

Run:

```bash
npm --prefix back run lint
npm --prefix back test
```

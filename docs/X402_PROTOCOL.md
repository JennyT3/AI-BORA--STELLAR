# x402 Payment Protocol

AI BORA implements the HTTP 402 payment flow with Stellar payments:

```text
1. Client requests resource
   GET /api/x402/<service>
2. Server returns HTTP 402 Payment Required
   Headers: X-Payment-Amount, X-Payment-Asset, X-Payment-Destination,
            X-Payment-Memo-Hash, X-Payment-Order-Id
3. Client sends a Stellar XLM payment to the destination with the memo hash
4. Client retries the request with proof
   GET /api/x402/<service>
   X-Payment: <txHash>
   X-Payment-Order-Id: <orderId>
5. Server verifies the transaction on Horizon and returns 200 OK with content
```

## Backend endpoint

Handler: `back/handlers/x402-provider.ts`

Routes (also available through the grouped API function and local dev server):

- `GET /api/x402/marketing-plan` (alias: `GET /api/x402/marketing-brief`)
- `GET /api/x402/sales-script`
- `GET /api/x402/contract-draft`

Unsupported methods return `405 { "error": "Method not allowed" }`. `OPTIONS`
returns `200` with CORS headers. Unknown services return `404`.

### Services and prices

| Route | Canonical service | Price | Deliverable |
|---|---|---|---|
| `/api/x402/marketing-plan` (or `marketing-brief`) | `marketing-plan` | `0.05 XLM` | 5-bullet marketing brief (LLM or deterministic template) |
| `/api/x402/sales-script` | `sales-script` | `0.03 XLM` | 10-line sales script (LLM or deterministic template) |
| `/api/x402/contract-draft` | `contract-draft` | `0.10 XLM` | Service agreement template (LLM or deterministic template) |

Without an LLM key configured, deliverables are the deterministic built-in
templates (the default and free fallback). With `LLM_API_KEY` (or
`OPENAI_API_KEY`) configured, the provider can generate service content
server-side via an OpenAI-compatible Chat Completions endpoint; see
[Optional LLM generation](#optional-llm-generation) and
[LLM_GENERATION.md](LLM_GENERATION.md).

### 402 Payment Required

Without an `X-Payment` header (or with an empty one), the server returns HTTP
`402` with a fresh UUIDv4 order ID and these response headers:

| Header | Value |
|---|---|
| `X-Payment-Amount` | Decimal XLM amount: `0.05`, `0.03`, or `0.10` |
| `X-Payment-Asset` | `XLM` (native Stellar asset) |
| `X-Payment-Destination` | Vendor Stellar public key from `VENDOR_PUBLIC` env (503 if missing/invalid) |
| `X-Payment-Memo-Hash` | Lowercase hex SHA-256 of `AI-BORA:<canonical-service>:<orderId>` |
| `X-Payment-Order-Id` | Fresh UUIDv4 order ID |
| `X-Payment-Network` | `testnet` or `mainnet` (informational) |

Example body:

```json
{
  "error": "Payment Required",
  "protocol": "x402",
  "service": "marketing-plan",
  "serviceId": "marketing-plan",
  "amount": "0.05",
  "asset": "XLM",
  "destination": "GDQX74MG4TVG7BBZCLDCOEOQX2PADCTRUIDAWG5KLIQ64LYURC5XC7CN",
  "orderId": "19ea94fa-5e7b-4fc7-9721-168a65b07c35",
  "memoHash": "<64 hex chars>",
  "memoPreimage": "AI-BORA:marketing-plan:19ea94fa-5e7b-4fc7-9721-168a65b07c35",
  "network": "testnet",
  "paymentHeader": "X-Payment",
  "orderHeader": "X-Payment-Order-Id"
}
```

`marketing-brief` is an alias for `marketing-plan`; the canonical service name
is used in the memo preimage and response.

### Retry with proof

Send the transaction hash and order ID on the retry:

- Header `X-Payment: <txHash>` — 64-character lowercase hex transaction hash
- Order ID in header `X-Payment-Order-Id: <uuid>` **or** query parameter
  `?orderId=<uuid>` (also `order_id` accepted)

The server computes `paymentMemo = SHA-256("AI-BORA:<canonical-service>:<orderId>")`
and verifies the Horizon transaction:

1. Transaction exists and `successful === true`.
2. Exactly one operation, and it is a `payment`.
3. Native XLM asset (non-native assets like USDC are rejected).
4. Destination equals `VENDOR_PUBLIC`.
5. Amount equals the exact service price in stroops (`0.0500000` / `0.0300000`
   / `0.1000000` XLM).
6. Memo type is `hash` and matches the expected 32-byte memo hash.

After validation, the server creates a Firestore claim in
`used_memos/<sha256(memo) hex>` (the same collection used by
`/api/verify-payment`). A second claim for the same memo/order (replay or
conflict) returns `409 { "success": false, "error": "Payment already verified" }`.

Status codes:

| Status | Meaning |
|---|---|
| `200` | Payment verified; service content returned |
| `400` | Malformed/missing `X-Payment` or order ID |
| `404` | Unknown service, or transaction not found on Horizon |
| `409` | Replay/conflict — order memo already claimed |
| `422` | Transaction does not match order/service (memo, amount, asset, destination, or failed tx) |
| `503` | Missing/invalid `VENDOR_PUBLIC`, or Firestore/verification unavailable |

### 200 OK response

```json
{
  "success": true,
  "protocol": "x402",
  "service": "marketing-plan",
  "serviceId": "marketing-plan",
  "orderId": "19ea94fa-5e7b-4fc7-9721-168a65b07c35",
  "txHash": "<64 hex chars>",
  "network": "testnet",
  "output": "MARKETING BRIEF\n- Target: ...\n...",
  "brief": "MARKETING BRIEF\n- Target: ...\n...",
  "content": {
    "brief": "MARKETING BRIEF\n- Target: ...\n...",
    "bullets": ["Target: ...", "..."]
  },
  "generatedBy": "template",
  "model": null,
  "metadata": {
    "generatedBy": "template",
    "model": null
  }
}
```

Service-specific fields: `brief` for `marketing-plan`, `script` for
`sales-script`, and `agreement` for `contract-draft`. `content` also contains
structured `bullets` (5) or `lines` (10) for the first two services.

Metadata fields: `generatedBy` is `"llm"` when the optional LLM produced the
deliverable and `"template"` when the deterministic template was used (default
without a key or on any LLM fallback); `model` is the configured model name on
LLM success and `null` for template output. `metadata` mirrors both fields.

### Optional LLM generation

The x402 provider supports an optional, server-side OpenAI-compatible Chat
Completions call. Nothing changes without a key: the default output is the
deterministic template and no external request is made.

| Variable (server env only) | Default | Notes |
|---|---|---|
| `LLM_API_KEY` (fallback: `OPENAI_API_KEY`) | unset | Enables LLM generation when set. Never expose via `VITE_*`; browser/CLI never receives it. |
| `LLM_API_URL` | `https://api.openai.com/v1/chat/completions` | OpenAI-compatible Chat Completions endpoint. |
| `LLM_MODEL` | `gpt-4o-mini` | Model passed to the provider and returned as `model` metadata on success. |
| `LLM_TIMEOUT_MS` | `15000` | Request timeout (positive integer ms, capped at `120000`, `AbortSignal.timeout`). |

- **Fallback:** missing key, invalid URL, non-OK HTTP response, timeout, network
  error, malformed response JSON (must have `choices[0].message.content` string),
  oversized response/output, or invalid service format falls back to the
  deterministic template and still returns HTTP 200 with the paid content
  (`generatedBy: "template"`, `model: null`). Fallback logs are sanitized
  warnings with only service ID and reason code (no key, prompt, or provider
  body).
- **Validation:** prompts are static service-specific templates with no user
  input/PII/secrets; responses are bounded (64 KiB body, 8,000-char output) and
  parsed to 5 bullet lines / 10 numbered lines / agreement text.
- **Cost:** LLM usage is billed by the chosen provider/model to the operator's
  key; **cost varies by provider/model/token usage** and the fixed x402 price is
  not tied to inference cost. Templates are the free fallback.
- **Privacy:** server-side only; no browser LLM calls or keys. Full details:
  [LLM_GENERATION.md](LLM_GENERATION.md).

### CORS, rate limiting, and configuration

- Uses the shared `applyCors` allowlist and `OPTIONS` handler.
- `Access-Control-Allow-Headers` includes `X-Payment` and
  `X-Payment-Order-Id`; `Access-Control-Expose-Headers` exposes all
  `X-Payment-*` response headers so browser clients can read them.
- In-memory rate limit: 60 requests/min per IP (`x402-provider`); proof
  verification also uses the shared Firestore limiter (30/min).
- Network endpoints/passphrases come from
  `back/api/_lib/stellarNetwork.ts` (`STELLAR_NETWORK`). Friendbot is never
  used by the provider.
- Vercel routing: `back/vercel.json` rewrites `/api/x402/:service` to
  `/api/x402-provider?service=:service`, and
  `back/api/[endpoint].ts` maps both `/api/x402-provider` and
  `/api/x402/<service>` to the handler.

## Browser demo (`front/src/lib/agentPayments.ts`)

`runAgentPayment(serviceId, onProgress)` performs the real protocol:

1. `GET ${VITE_API_URL || ''}/api/x402/<service>` and expects HTTP 402.
2. Reads and validates `X-Payment-*` headers (asset must be `XLM`, destination
   valid Stellar key, UUID order ID, 64-hex memo hash).
3. Creates an ephemeral keypair, funds it via Friendbot (testnet only; throws
   on mainnet), and loads the account from Horizon.
4. Submits a native XLM payment using the 402 amount/destination and the memo
   hash from the header (`AI-BORA:<service>:<orderId>`).
5. Confirms the transaction via Horizon and checks the memo.
6. Retries `GET /api/x402/<service>` with `X-Payment` and `X-Payment-Order-Id`.
7. Returns the service output plus an `exchangeLog` array.

If the backend cannot be reached, the error explains how to start it
(`npm --prefix back run dev`) and check `VITE_API_URL`.

`runAgentPayment` emits progress steps `request → wallet → fund → pay → confirm`
and passes an HTTP exchange snapshot on each callback. The browser demo enforces
a **30-second timeout per network request and overall** via an `AbortController`
guard, accepts a caller `AbortSignal` (the **Cancel** button), and tears down on
unmount (#181). Timeout and cancellation surface the exact UI messages
**`Demo timed out — Stellar testnet may be slow, try again`** and
**`Demo cancelled.`**; labels/progress copy use the dynamic network label
(`testnet`/`mainnet`) rather than hardcoded testnet text (#162/#181).

`AgentDemo.tsx` shows:

- The existing progress stepper and payment result card, plus the **Cancel**
  button while running and **Reset** after done/error.
- An **HTTP exchange** panel with lines such as:

```text
→ GET /api/x402/marketing-plan
← 402 Payment Required
   X-Payment-Amount: 0.05
   X-Payment-Asset: XLM
   X-Payment-Destination: GDQX74...
   X-Payment-Memo-Hash: <64 hex chars>
   X-Payment-Order-Id: <uuid>
→ [Stellar payment submitted]
   TX: <tx hash>
   Ledger: 54321
→ GET /api/x402/marketing-plan
   X-Payment: <tx hash>
   X-Payment-Order-Id: <uuid>
← 200 OK
   Content-Type: application/json
```

- A **Delivered service output** panel rendering the 200 body's `output`.
- The existing agent log and recent payments table (new x402 payments are
  identified by their fixed service price amount).

Start locally:

```bash
npm --prefix back run dev    # set VENDOR_PUBLIC etc. in back/.env.local
npm --prefix front run dev   # open /agent-x402-demo
```

## AI CLI (`ai/agent.ts`)

Run the real protocol from the terminal:

```bash
npm --prefix ai install
npm --prefix ai start -- marketing-plan
# or, from inside ai/:
npx tsx agent.ts marketing-plan
```

Arguments: service ID (`marketing-plan`, `marketing-brief`, `sales-script`,
`contract-draft`; defaults to `marketing-plan`). `--help` prints usage.

Environment (`ai/.env`):

- `STELLAR_NETWORK=testnet|mainnet` (default `testnet`)
- `CLIENT_SECRET` — required on mainnet; optional on testnet (empty/placeholder
  generates a temporary keypair funded via Friendbot)
- `VENDOR_PUBLIC` — optional; if set, the CLI verifies it matches
  `X-Payment-Destination`
- `API_URL` — backend origin (default `http://localhost:3001`)

The CLI also verifies that `X-Payment-Memo-Hash` equals
`SHA-256("AI-BORA:<canonical-service>:<orderId>")`, submits/confirms the XLM
payment on Horizon, and prints the delivered content.

Example output:

```text
$ npm --prefix ai start -- marketing-plan

🤖 AI BORA Agent starting...
🌐 Network: Stellar Testnet
→ GET http://localhost:3001/api/x402/marketing-plan
← 402 Payment Required
   X-Payment-Amount: 0.05
   X-Payment-Asset: XLM
   X-Payment-Destination: GDQX74MG4TVG7BBZCLDCOEOQX2PADCTRUIDAWG5KLIQ64LYURC5XC7CN
   X-Payment-Memo-Hash: 4f0d6f3e8b9a... (64 hex chars)
   X-Payment-Order-Id: 19ea94fa-5e7b-4fc7-9721-168a65b07c35
📝 Service: marketing-plan (0.05 XLM)
🔑 Agent wallet: GABC... (temporary keypair)
💰 Funding via Friendbot...
💰 Funded via Friendbot
📤 Sending payment...
   TX: 46b8c5... (64 hex chars)
   Confirmed in ledger 54321
→ GET http://localhost:3001/api/x402/marketing-plan
   X-Payment: 46b8c5... (64 hex chars)
   X-Payment-Order-Id: 19ea94fa-5e7b-4fc7-9721-168a65b07c35
← 200 OK

✅ Service delivered:

MARKETING BRIEF
- Target: SMB companies in LatAm that invoice clients and pay collaborators.
- Key message: Instant, transparent payments on Stellar, settled in seconds.
- Channels: LinkedIn, Instagram, and WhatsApp communities.
- Proof point: On-chain 70/30 splits with verifiable transaction hashes.
- CTA: "Try the live demo →"
```

No secrets are hardcoded in the CLI or the demo; on testnet the keypair is
ephemeral and funded by Friendbot, and on mainnet `CLIENT_SECRET` must be
supplied via environment.

# Optional LLM Generation for x402 Services

The x402 provider (`back/handlers/x402-provider.ts`) can optionally generate
service deliverables with a server-side OpenAI-compatible Chat Completions API.
The integration is **opt-in**: without an API key configured, the provider
returns the deterministic templates that existing tests and demos expect.

Related: [x402 protocol](X402_PROTOCOL.md) · [Architecture](ARCHITECTURE.md) ·
[../README.md](../README.md) · `back/.env.example`

## Default behavior (no API key)

When neither `LLM_API_KEY` nor `OPENAI_API_KEY` is set, **no external request
is made**. Each x402 service returns its existing deterministic template:

- `marketing-plan` / `marketing-brief`: 5-bullet `MARKETING BRIEF`
- `sales-script`: 10-line numbered `SALES SCRIPT`
- `contract-draft`: 9-section `SERVICE AGREEMENT (TEMPLATE)`

The 200 response keeps the same `output`, service field (`brief` / `script` /
`agreement`), and `content` shapes, and adds:

```json
{
  "generatedBy": "template",
  "model": null,
  "metadata": { "generatedBy": "template", "model": null }
}
```

The deterministic templates are free fallback output: they use no external
provider, incur no inference cost, and continue to work during provider outages.

## Environment variables

Values are read at request time from the **server-only** backend environment
(never `VITE_*`, never the browser or CLI). Never commit real keys.

| Variable | Required | Default | Notes |
|---|---|---|---|
| `LLM_API_KEY` | Optional | — | API key for the OpenAI-compatible endpoint. Enables LLM generation when set. |
| `OPENAI_API_KEY` | Optional | — | Fallback accepted when `LLM_API_KEY` is unset/blank. |
| `LLM_API_URL` | Optional | `https://api.openai.com/v1/chat/completions` | Chat Completions-compatible URL (http/https, no embedded credentials). |
| `LLM_MODEL` | Optional | `gpt-4o-mini` | Model name passed to the provider; returned as `model` metadata on success. |
| `LLM_TIMEOUT_MS` | Optional | `15000` | Request timeout in milliseconds (positive integer; capped at `120000`). Enforced with `AbortSignal.timeout`. |

If both `LLM_API_KEY` and `OPENAI_API_KEY` are unset/blank, the default
deterministic template path is used. Setting either key enables LLM generation;
to disable generation again, unset both keys.

## Provider request and validation

For each paid x402 request the handler builds a static service-specific
system/user prompt pair:

- `marketing-plan`: 5-bullet marketing brief
- `sales-script`: 10-line sales script
- `contract-draft`: service agreement template

It then sends a `POST` to `LLM_API_URL` with `Authorization: Bearer <key>`,
JSON body `{ model, messages: [{ role: "system", ... }, { role: "user", ... }],
temperature: 0.4, max_tokens: 900 }`, and a timeout signal.

The response is accepted only when:

1. HTTP status is OK (`2xx`).
2. The response body is at most 64 KiB (`LLM_MAX_RESPONSE_BYTES`).
3. The JSON matches `choices[0].message.content` as a non-empty string.
4. Content is bounded (at most 8,000 characters) and matches the service shape:
   exactly 5 bullet lines for `marketing-plan`, exactly 10 numbered lines for
   `sales-script`, or a non-empty agreement text (≥80 chars) for `contract-draft`.

On success the response metadata is:

```json
{
  "generatedBy": "llm",
  "model": "gpt-4o-mini",
  "metadata": { "generatedBy": "llm", "model": "gpt-4o-mini" }
}
```

## Fallback and logging

Any of the following falls back to the deterministic template and still returns
HTTP 200 with the paid service content:

- missing/blank API key
- invalid `LLM_API_URL` (non-http(s) or credentials in URL)
- non-OK HTTP response
- timeout (`AbortSignal.timeout`) or network error
- invalid JSON or malformed `choices[0].message.content` shape
- oversized response body or output
- output that does not match the service format (e.g. not 5 bullets / 10 lines)

Fallback logs are sanitized warnings with only the service ID and a reason code:

```text
[X402Provider] LLM unavailable for marketing-plan (http_429); using deterministic template
```

The API key, full prompt, raw provider body, and raw error messages are never
logged. `generatedBy` remains `"template"` and `model` is `null` on fallback.

## Cost note

- LLM API usage is billed by the chosen provider/model to the operator's API
  key; **costs vary by provider, model and token usage and can change**.
- The x402 service prices (`0.05` / `0.03` / `0.10 XLM`) are fixed in source and
  are not tied to inference cost; set provider budgets/quotas and choose a model
  whose cost fits the deployment.
- With no key configured, deterministic templates are **free** (no external API
  call or provider charge).

No provider key, model, or secret is hardcoded in the repository.

## Privacy and security

- LLM calls are **server-side only**; the browser demo and CLI never receive the
  API key and never call the LLM provider directly.
- When enabled, the static prompts are sent only to the operator-configured
  provider endpoint (`LLM_API_URL`, default OpenAI); with no key set, **no data
  leaves the backend** because the deterministic template path makes no external
  request.
- Prompts are static and contain no user input, client PII, or secrets.
- The API key is read from server environment at request time, never exposed in
  responses/errors/logs, and must never be prefixed `VITE_`.
- The generated text is treated as untrusted text content (no execution); the
  contract draft remains a template, not legal advice.
- If future changes add user input to prompts, revisit this privacy review and
  document the new data flow before enabling it.

## Tests

- `back/test-x402-llm.test.mts` mocks fetch for success (all three services),
  `OPENAI_API_KEY` fallback and per-request env toggling, non-OK/malformed/
  oversized/timeout/network fallbacks, and sanitized logs.
- `back/test-x402-provider.test.mts` covers the full 402 → pay → 200 flow with
  no key, exact deterministic output, and `generatedBy: "template"` metadata.

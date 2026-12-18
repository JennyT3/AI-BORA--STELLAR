# EUR → USDC Invoice Conversion

## Why

Invoices are billed in EUR (the app's invoice UI shows `€` values), while
Stellar settlement is in USDC. Charging the EUR number 1:1 in USDC
under-collects whenever EUR/USD differs from 1.00. Invoice payments now
convert the billing amount with a live EUR/USD rate and lock the converted
USDC amount on the invoice.

## Rate source

- **Provider:** Coinbase spot price feed
- **URL:** `https://api.coinbase.com/v2/prices/EUR-USD/spot`
- **Meaning:** `1 EUR = <rate> USD`; USDC is treated as 1:1 USD for
  invoice settlement, matching the existing USD invoice behaviour.
- **Implementation:** `back/api/_lib/exchangeRate.ts`
- **Public backend proxy:** `GET /api/exchange-rate?from=EUR&to=USD`
  (`back/handlers/exchange-rate.ts`, registered in
  `back/api/[endpoint].ts`). The browser never calls Coinbase directly
  (avoids CSP/provider issues).

The backend proxy caches the quote in-process for 60 seconds
(`EXCHANGE_RATE_CACHE_TTL_MS`), times out upstream requests after 5 seconds,
and validates the provider payload (`base === "EUR"`, `currency === "USD"`,
positive finite `amount`). Responses include:

```json
{
  "from": "EUR",
  "to": "USD",
  "rate": 1.0912,
  "source": "coinbase",
  "sourceName": "Coinbase spot EUR/USD",
  "sourceUrl": "https://api.coinbase.com/v2/prices/EUR-USD/spot",
  "timestamp": "2026-12-18T10:00:00.000Z",
  "cached": false,
  "cacheAgeMs": 0,
  "cacheTtlMs": 60000
}
```

No new environment variables are required.

## Invoice fields and audit trail

New invoices store the billing amount in the invoice currency (`totalAmount`,
`subtotalAmount`, `vatAmount` are in EUR or USD) and the settlement values:

| Field | Meaning |
| --- | --- |
| `currency` | `"EUR"` or `"USD"`. Invoices created before this change may omit it; missing currency is treated as legacy USD. |
| `totalAmount` | Billing amount in the invoice currency (EUR for new EUR invoices). |
| `amountEUR` | EUR billing amount (present on EUR invoices). |
| `amountUSDC` | Converted USDC settlement amount (1:1 for USD invoices). |
| `exchangeRate` | Stored EUR/USD rate used to derive `amountUSDC` (`1` for USD invoices). |
| `rateTimestamp` | ISO timestamp of the quote used at invoice creation. |
| `rateSource` | Quote provider (`coinbase`, or `usd-usdc-peg` for USD invoices). |

`front/src/services/invoices.ts::createInvoice` defaults new invoices to
`currency: "EUR"`, fetches the live rate from `/api/exchange-rate`, and stores
all fields. Callers can explicitly request `currency: "USD"` to preserve the
legacy 1:1 USD/USDC behaviour (no exchange rate request is made for USD
invoices). Legacy invoices without a `currency` field remain USD everywhere.

### Rounding

EUR → USDC conversion uses a single formula on both frontend and backend:

```ts
stroops = Math.round(amountEUR * exchangeRate * 10_000_000)
amountUSDC = stroops / 10_000_000
```

Stellar amounts are validated in stroops (`1 USDC = 10^7 stroops`), so
float rounding cannot cause a one-stroop mismatch. The signed transaction's
payment operation is compared in stroops against the stored `amountUSDC`
converted with the same rule.

## Payment-time checks (`back/api/stellar-pay.ts`)

For EUR invoices, checkout (`GET /api/stellar-pay`) and payment submission
(`POST /api/stellar-pay`) read `amountEUR`/`totalAmount`, `exchangeRate`,
`rateTimestamp`, and `amountUSDC` from the invoice, then:

1. Reject missing/invalid rate data or an `amountUSDC` that does not match
   `amountEUR * exchangeRate` with `422` (`code: "invalid_exchange_rate"`).
2. Fetch a **fresh** EUR/USD quote (no cache) from the exchange-rate library.
3. Reject with `409` (`code: "exchange_rate_changed"`) if the live rate moved
   by more than **2%** from the stored invoice rate:

   ```text
   abs(liveRate - storedRate) / storedRate > 0.02
   ```

   The error message includes the drift percentage and both rates. The client
   must request a new invoice (or the invoice can be regenerated).
4. Within tolerance, charge the stored `amountUSDC` so the amount shown to the
   client before signing matches the exact USDC amount validated from the
   signed transaction. The stored rate/timestamp remain the effective invoice
   values; the live quote is used only for the drift guard.
5. If the live quote cannot be fetched or is invalid, return `503`
   (`code: "exchange_rate_unavailable"`) rather than guessing a rate.

USD and legacy (missing `currency`) invoices skip conversion and behave
exactly as before: `amountUSDC = totalAmount`, no external rate call.

### Checkout response fields

`GET /api/stellar-pay` now returns, in addition to the existing fields:

| Field | Value |
| --- | --- |
| `totalAmount` | Total in **USDC** to be paid (kept for existing clients/Payment.tsx). |
| `amount` | USDC amount as a 7-decimal string used in the Stellar transaction. |
| `amountUSDC` | USDC settlement amount (same as `totalAmount`). |
| `amountEUR` | EUR billing amount for EUR invoices, `null` for USD/legacy. |
| `currency` | Effective invoice currency (`"EUR"` or `"USD"`). |
| `exchangeRate` | Effective stored rate (`1` for USD). |
| `rateTimestamp` | Stored quote timestamp (ISO string) or `null`. |
| `rateSource` | Stored quote source, when available. |

## Frontend display

`front/src/pages/Payment.tsx` shows the billing amount and converted USDC
amount before the client signs, for example:

```text
€100.00 (≈ 109.12 USDC)
1 EUR = 1.0912 USD · Coinbase · 2026-12-18 10:00 UTC
```

The Pay button uses the converted USDC amount (`amountUSDC` / `amount`), and
the invoice payment email includes both the EUR total and the approximate USDC
amount. The client dashboard payment-link list shows EUR invoices with the
USDC equivalent. `calculateInvoiceStats` totals USDC settlement equivalents
(`amountUSDC`, falling back to legacy `totalAmount` for old USD invoices).

## Error codes

| HTTP | Code | Meaning |
| --- | --- | --- |
| 422 | `invalid_currency` | Invoice currency is not EUR or USD. |
| 422 | `invalid_amount` | Invalid services or billing amount. |
| 422 | `invalid_exchange_rate` | EUR invoice is missing/inconsistent rate data. |
| 409 | `exchange_rate_changed` | Live EUR/USD rate moved more than 2% since creation. |
| 503 | `exchange_rate_unavailable` | Upstream quote failed/timed out/invalid. |

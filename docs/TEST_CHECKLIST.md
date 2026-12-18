# AI BORA — Frontend Smoke Test Checklist

> **Status: NOT YET MANUALLY VERIFIED IN A BROWSER.** Automated test suites are implemented and were green at the last local run (see section below), but this checklist has **not** been executed against the running UI in this working tree (2026-12-18). Do not mark items as passed until a tester completes them on the target commit/preview and records evidence below.
>
> **Important implementation status in this tree (checked against source):**
> - **x402 agent demo is implemented in source:** `/agent-x402-demo` performs the real HTTP 402 exchange (`GET /api/x402/:service` → 402 headers → Stellar XLM payment with hash memo → retry with `X-Payment` + `X-Payment-Order-Id` → 200 service content) and displays the HTTP exchange log and delivered output (`front/src/lib/agentPayments.ts`, `front/src/pages/AgentDemo.tsx`). It has a **30-second per-request/overall timeout**, **Cancel** button/AbortController, dynamic network label, and exact timeout/cancel messages (`Demo timed out — Stellar testnet may be slow, try again` / `Demo cancelled.`) (#181). It is testnet-only (throws on mainnet). Manual browser verification still pending.
> - **`/services` pricing/sidebar/quote-success UI is NOT present in the current tree:** `front/src/components/ServiceSimulator.tsx` renders service cards and a selected count (“Total: N”), with no USDC price on cards or in `DetailModal`; the sidebar shows a count rather than a USDC total; `QuoteModal.tsx` success still shows a single “Request sent! 🎉” confirmation, not a 3-step timeline. Items 1, 2, 3, and 5 cannot pass against this source until those UI changes exist; do not claim pass on current working tree.
> - **Magic-link fragment flow is implemented/verified in source (#182):** `/client/login?returnTo=...#<token>`, 5-minute TTL, single-use, 401 on reuse; legacy path route removed; client UI shows expiry feedback. Manual browser verification pending.
> - **Wallet UX, CSP & API headers (#145/#146/#178) are implemented in source:** single production CSP in `front/vercel.json` (no meta CSP tag in `front/index.html`, no `unsafe-eval`, exact Firebase/Stellar/Pollar `https://sdk.api.pollar.xyz` origins; see [CSP.md](CSP.md)); API responses carry shared `Cache-Control: no-store`, strict API CSP, `X-Frame-Options: DENY`, nosniff, HSTS, Referrer-Policy, Permissions-Policy with CORS preserved (`back/vercel.json` + `back/api/_lib/security.ts`). Freighter hook disconnects without page reload, re-reads account/network on focus, warns on network mismatch, and shows XLM balance/unavailable states; header network badge is always visible and the Freighter CTA is hidden on `/agent-x402-demo`. Deployed Vercel preview header/console checks and wallet UI checks remain manual/pending.
> - **Invoice escrow/EUR/refund** flows are implemented in source (`Payment.tsx`, `stellar-pay.ts`, `EscrowRefunds.tsx`), but the currently deployed testnet `PaymentSplitter` predates the current ABI (constructor `(admin, split_bps)`, received-deposit/refund ABI, `PaymentStatus` enum + `contract_version`/`contract_info`), so live checkout returns `503 split_unavailable` until redeployed; the landing USDC card is clearly marked “Redeploy pending — not yet available on testnet”; manual UI verification requires a compatible deployment/backend config.
> - **Proposal anchoring uses explicit testnet legacy compatibility (#170):** the deployed 4-arg legacy registry accepts hashed client refs (never email) with a warning, but it is permissionless/open-write and best-effort only; current-ABI ProposalRegistry redeploy remains required for admin-gated writes and mainnet. **Landing/Bóveda/accessibility:** max 2 demo CTAs, unified Horizon scan with “Unique paying wallets” label, Bóveda English UI with legacy v1 claimed (0 XLM) notice, planned-business-model note (#162/#171–#175/#187/#189), and `ModalDialog` focus trap/Escape/restore + responsive admin layout verified at 375/800/1280 px (#53/#184).
>
> **Automated test summary:** Rust workspace **65 tests** (29 `payment_splitter`, 18 `agent_registry`, 9 `boveda`, 9 `proposal_registry`); backend verified local run **53 unit + 74 stellar + 6 local = 133**, plus **59** Firestore emulator/rules tests across **5 suites** (`npm --prefix back run test:rules`); `node scripts/validate-firestore-config.mjs` passes (`14 composite indexes, 0 field overrides`); frontend `lint` + production `build` and AI `lint` pass. Exact pins: Node **22.12.0**, Stellar CLI **30.0.1**, `@stellar/stellar-sdk` **17.4.0**, Rust **1.95.0** / `wasm32v1-none`, `soroban-sdk = "=30.0.0"`. CI runs these suites (`.github/workflows/ci.yml`) plus gitleaks, front lint/build, AI lint, Firestore config validation, pinned Rust/Stellar release WASM build, `node contracts/verify-expected-interface.mjs --all --wasm-dir contracts/target/deploy`, and commit-quality workflow. Issue **#137** coverage includes Rust `full_lifecycle_create_split_verify`, `concurrent_payments_do_not_interfere`, `split_ratio_update_affects_next_payment_only` (plus received-deposit escrow/refund/solvency/guard tests), contract `ProposalStatus`/`PaymentStatus` enum transition/validation + `contract_version`/`contract_info` metadata tests (#152), AgentRegistry `record_payment(admin, agent, amount, reference, tx_hash)` unique-reference/tx-hash/event/overflow tests (#153), backend `/api/stellar-pay` GET/POST/ownership/unauth tests, quote success/validation/rate-limit tests, x402 402/retry/replay/output tests (incl. optional LLM success/fallback/env toggling #176), ProposalRegistry legacy/current/mainnet-no-fallback handler tests (#170), API security header/CORS/local-dispatch tests (#178), Firestore config/index tests (#186), EUR conversion/rounding/drift tests, refund ID/eligibility/audit tests, admin-claim two-factor/rate-limit tests, network config/default/overrides/cross-network/mainnet strict validation tests (#148), `/api/sign-and-submit` mainnet opt-in/rate-limit/audit-hygiene tests (#150), `/api/reconcile-splits` auth/metrics/alerts/webhook/guarded-retry tests (#150); Firestore emulator cross-rep client/invoice isolation, commission self-edit denial/approval metadata, payment `payerId == uid`, magic-link 5-min fragment reuse 401, backend-write-only audit/job collections, and schema validation for `stellar_wallets`/`payments`/`delegation_requests` (#147). **Manual browser and deployed testnet/preview evidence are still required for #137 (and #145/#146/#178).**

## Prerequisites & environment

- [ ] **Node.js 22.12.0** (exact `.nvmrc` and CI pin; `back/package.json` engines require `>=22.12.0`) and npm installed; repository cloned on the commit under test (`git rev-parse HEAD` recorded below). For the backend/Firestore checks also run `node scripts/validate-firestore-config.mjs` (expected: `14 composite indexes, 0 field overrides`).
- [ ] Dependencies installed:
  ```bash
  npm --prefix front install
  npm --prefix back install
  ```
- [ ] Backend env prepared (`back/.env.local` from `back/.env.example`): Firebase Admin values (`FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`), at least `USDC_ISSUER`, `VENDOR_PUBLIC`, `PAYMENT_SPLITTER_CONTRACT` (compatible redeployed ABI with `record_received_and_split` + status enum/metadata), `USDC_CONTRACT_ID` for invoice escrow/split tests; `STELLAR_NETWORK=testnet` (default; optional validated `STELLAR_*_URL`/passphrase overrides must not point at mainnet); `INTERNAL_API_KEY` and `CRON_SECRET` if testing privileged `/api/sign-and-submit` (mainnet opt-in `ALLOW_MAINNET_SIGNING` stays unset/`false` on testnet) or `/api/reconcile-splits` (`SPLIT_*` optional thresholds/webhook); `RESEND_API_KEY` optional for quote confirmation email; `POLLAR_SECRET_KEY` optional for collaborator/Pollar tests; `BOVEDA_CODE_SALT`/`BOVEDA_CODE_SCRYPT_HASH`/`BOVEDA_VOUCHER_SECRET` if testing `/boveda` claim. Never commit `.env.local`.
- [ ] Frontend env prepared (`front/.env.local` from `front/.env.example`): Firebase web config (`VITE_FIREBASE_*`) — required for `/services`, `/payment/:id`, `/collaborator/:id` because those routes show “Firebase not configured” without it; `VITE_API_URL` empty for Vite proxy (`/api` → `http://127.0.0.1:3001`) or set to backend origin; `VITE_STELLAR_NETWORK=testnet`; `VITE_USDC_ISSUER` testnet issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5`; `VITE_POLLAR_PUBLIC_KEY` if testing Pollar; `VITE_VENDOR_PUBLIC` for demo/explorer (defaults to testnet demo vendor); `VITE_BOVEDA_CONTRACT` if testing a redeployed Bóveda. Deployed-preview CSP checks require a Vercel deployment (local `vite dev`/`preview` do not send `vercel.json` headers); see [CSP.md](CSP.md).
- [ ] Backend running locally: `npm --prefix back run dev` (port 3001 by default) or `VITE_API_URL` points to a deployed testnet backend.
- [ ] Frontend running: `npm --prefix front run dev` (Vite default `http://localhost:5173`) or a preview deployment; open modern Chrome/Firefox at desktop width (e.g., 1440×900) and optionally a mobile viewport.
- [ ] Network is Stellar **testnet** (`STELLAR_NETWORK=testnet` / `VITE_STELLAR_NETWORK=testnet`; never expect Friendbot on mainnet).
- [ ] For the agent demo item: outbound access to `https://friendbot.stellar.org`, `https://horizon-testnet.stellar.org`, and `https://stellar.expert`; the configured `VITE_VENDOR_PUBLIC` / default vendor public key is valid on testnet (`GDQX74MG4TVG7BBZCLDCOEOQX2PADCTRUIDAWG5KLIQ64LYURC5XC7CN` by default) and matches backend `VENDOR_PUBLIC`.
- [ ] For the optional invoice payment test: Freighter extension installed and on **testnet**, a funded testnet account with a USDC trustline for the testnet issuer, a deployed/redeployed `PaymentSplitter` matching the current ABI (or accept that old testnet ID causes expected `503 split_unavailable`), and an existing invoice/payment link (`/payment/:id`) owned by the signed-in client. This is not required for the quote-only smoke checklist, but is required to smoke-test the USDC escrow/split/refund flow.

## Status key

- `[ ] Not run` / `[ ] Pass` / `[ ] Fail` — tick exactly one result per item and add evidence (screenshot/video path, tx hash, Firestore doc ID, or console/network note).
- Record commit, browser/version, viewport, tester, date, and environment for every run.

## Required smoke checklist (#137)

### 1. `/services` loads with USDC prices visible

- [ ] **Result:** `[ ] Not run  [ ] Pass  [ ] Fail`
- **Steps:** Sign in / open `http://localhost:5173/services` (or `/servicos`) with Firebase configured. Wait for the service simulator section (“Choose your services”) to render. Verify service cards (e.g., Social media management, Logo design, Website / landing page) load and each card displays a **USDC price** clearly (not just a service name/count).
- **Expected:** Page loads without console errors or “Firebase not configured”; all service cards render; USDC prices are visible and formatted consistently (e.g., `$`/`USDC` decimal amount).
- **Current tree note:** `ServiceSimulator.tsx` cards render **without USDC prices** in this source; this item is **blocked pending the pricing UI change**. Do not mark pass until implemented and manually verified. Automated tests do not cover this UI item.
- **Evidence / notes:** ______________________

### 2. Service detail modal opens with price

- [ ] **Result:** `[ ] Not run  [ ] Pass  [ ] Fail`
- **Steps:** From `/services`, click **See more** on any service card. Verify the detail modal opens (close button/focus works, escape/backdrop close if supported), shows description/inclusions, and displays the **USDC price** for that service.
- **Expected:** Detail modal opens with selected service name, includes list/description, and a visible USDC price matching the card. Clicking **Add this** selects the service and closes the modal (already-selected state shows “Already selected”).
- **Current tree note:** `DetailModal` exists but has **no price field** in this source; blocked pending pricing UI. Status: **not yet manually verified**.
- **Evidence / notes:** ______________________

### 3. Sidebar shows correct USDC total

- [ ] **Result:** `[ ] Not run  [ ] Pass  [ ] Fail`
- **Steps:** Select 2–3 services whose USDC prices are known. Observe the right-hand “Your package” sidebar; verify selected service names appear and the displayed **total** is the exact sum of the selected services' USDC prices (test add/remove and “Clear all”).
- **Expected:** Sidebar total displays a USDC amount (label/unit) equal to the arithmetic sum of selected services; adding/removing updates the total immediately; removing all resets to empty state; no stale amount remains.
- **Current tree note:** Sidebar currently shows `Total: <count>` (e.g., `Total: 3`), not a USDC total; blocked pending pricing/total UI. Status: **not yet manually verified**.
- **Evidence / notes (selected services + expected sum + displayed total):** ______________________

### 4. Quote form submits successfully

- [ ] **Result:** `[ ] Not run  [ ] Pass  [ ] Fail`
- **Steps:** With ≥1 service selected, click **Request quote** / **Get quote**. Fill required fields (Name, Mobile/phone, Email; company/website/notes optional; add at least one brand/social if shown). Submit the form. Check browser network response and Firestore (`requests` and `clients` collections) for the new records.
- **Expected:** Form validates invalid/empty required fields; valid submission sends `POST /api/quote-request` with `submissionId` and returns `201`/`200` `{ success: true, requestId: "sol-..." }`; Firestore creates a `requests/sol-...` doc and linked `clients` doc; double-click does not create duplicates (idempotent submission ID); no unhandled error in console. Optional: confirmation email via Resend if configured.
- **Current tree note:** `QuoteModal` + `quote-request.ts` exist in source; backend quote success/validation/rate-limit tests pass; **manual browser verification still pending**.
- **Evidence / notes (requestId, network status, Firestore doc ID, screenshot):** ______________________

### 5. Success modal shows 3-step flow

- [ ] **Result:** `[ ] Not run  [ ] Pass  [ ] Fail`
- **Steps:** After a successful quote submission, observe the success modal/timeline. Verify the modal shows the planned **3-step flow** (three labeled steps/timeline items rendered in order, with clear visual state) and that the close button returns to a usable page.
- **Expected:** Success modal replaces the form, shows completion confirmation plus a visible 3-step timeline (e.g., request received → review/quote preparation → proposal/follow-up per final UI copy), all three steps legible, accessible heading/focus, and close resets the form.
- **Current tree note:** Current `QuoteModal` success view still shows a single “Request sent! 🎉” confirmation, **not a 3-step timeline**; blocked pending UI change. Do not claim pass on current tree. Status: **not yet manually verified**.
- **Evidence / notes (record exact step labels):** ______________________

### 6. `/agent-x402-demo` completes full payment

- [ ] **Result:** `[ ] Not run  [ ] Pass  [ ] Fail`
- **Steps:** Open `http://localhost:5173/agent-x402-demo` with the backend running (`VENDOR_PUBLIC` configured). Choose a service (Marketing plan 0.05 XLM, Sales script 0.03 XLM, or Contract draft 0.10 XLM) and click the run button. Allow Friendbot to fund the temporary wallet; watch progress (request → wallet → fund → pay → confirm). Verify the page performs the real x402 exchange: `GET /api/x402/<service>` → HTTP 402 with payment headers → Stellar XLM payment with memo hash → retry with `X-Payment: <txHash>` + `X-Payment-Order-Id` → HTTP 200 with delivered service content; verify the **HTTP exchange** log and **Delivered service output** panels render, cooldown/Reset works, and recent payments table refreshes.
- **Expected:** No uncaught errors; progress reaches confirmed; result card shows service, amount, agent wallet, ledger, order ID, memo hash check (`AI-BORA:<service>:order`), transaction hash, and Stellar Expert link; HTTP exchange log includes 402 headers, payment submission (TX/Ledger), retry headers, and 200 OK; delivered content matches the deterministic service template by default (5-bullet marketing brief, 10-line sales script, or agreement template; `generatedBy` metadata) or valid LLM-generated output when `LLM_API_KEY`/`OPENAI_API_KEY` is configured; recent payments list updates.
- **Current tree note:** Full x402 protocol implementation is present in `agentPayments.ts`/`AgentDemo.tsx` / `x402-provider.ts` and automated tests cover 402/retry/replay/outputs (plus optional LLM fallback #176), **but manual browser execution is still pending**. Browser demo is testnet-only; Friendbot/Horizon must be reachable. Verify the Cancel button cancels without a stuck spinner, the 30 s timeout shows `Demo timed out — Stellar testnet may be slow, try again`, cancel shows `Demo cancelled.`, and labels reflect the dynamic network label (#181). The Freighter CTA should be hidden on this route.
- **Evidence / notes (tx hash, amount, ledger, screenshot, HTTP log if x402):** ______________________

### 7. Transaction appears on Stellar Expert

- [ ] **Result:** `[ ] Not run  [ ] Pass  [ ] Fail`
- **Steps:** From the confirmed result (agent demo and, if tested, invoice payment + split/refund), click **View on Stellar Expert** (or open the tx hash at `https://stellar.expert/explorer/testnet/tx/<txHash>`). Verify transaction is marked successful, shows expected amount/asset (XLM for agent demo, USDC for invoice), source/destination, memo (hash) and ledger/time. For an invoice split, also open `splitTxHash` and verify the `PaymentSplitter` contract invocation/transfers to vendor and collaborator; for refund test, verify `cancel_payment` refund to stored client payer.
- **Expected:** Explorer page loads real testnet transaction (HTTP 200, “Successful”), values match UI receipt, and tx hash links are not truncated/broken. Record tx hash in run log.
- **Current tree note:** **Not yet manually verified**; invoice checkout on the old testnet contract ID will show `split_unavailable` until redeployed with current ABI.
- **Evidence / notes (tx hash + URL + observed status/amount/memo):** ______________________

## Additional sanity checks (recommended, optional for #137)

- [ ] **Landing page** `/` loads with hero, “How it works”, “Two payment flows”, “Why Stellar for AI agents?” (`WhyStellar.tsx` implemented in source), live vendor payments (if vendor has testnet payments), and navigation to `/agent-x402-demo`; no console errors or broken local images. Verify at most **2 demo CTAs**, the client USDC card says **Redeploy pending — not yet available on testnet** (not live), the metrics and recent-payments table come from the same Horizon scan with **Unique paying wallets** (not “agents”), the header network badge is always visible, the planned business-model note states pre-revenue/not live, and the Freighter CTA is hidden on `/agent-x402-demo` (#162/#171–#175/#187/#189).
- [ ] **Wallet UX (#146, manual):** with Freighter installed on testnet, connect → footer shows connected address, expected/active network badge (always-visible badge in header), XLM balance; disconnect clears address/balance/network state and returns to Connect **without page reload**; switching Freighter to a mismatched network/account (and refocusing the tab) updates the warning/address; an unfunded/404 or failing Horizon account shows a loading/unavailable balance state rather than a stale value. No secret/seed prompts occur in app code. Confirm Freighter copy is scoped to client USDC invoices and the CTA is hidden on the XLM demo.
- [ ] **Deployed preview CSP & API headers (#145/#178, manual):** on a Vercel preview/production URL (not `vite preview`), `curl -sI` on `/` shows one `Content-Security-Policy` matching `front/vercel.json`, no CSP meta in DOM, and loading `/`, `/boveda`, `/agent-x402-demo`, `/payment/:id` (when configured) produces no CSP/`Refused to connect` console errors; see [CSP.md](CSP.md) verification steps. `curl -sI` on `/api/ping` (or another API route) shows `Cache-Control: no-store`, strict API CSP (`default-src 'none'; frame-ancestors 'none'; base-uri 'none'`), `X-Frame-Options: DENY`, `nosniff`, HSTS, `Referrer-Policy`, and `Permissions-Policy`; allowlisted origins still receive CORS headers.
- [ ] **Magic-link flow (implemented/verified #127/#182):** request link at `/client/login`, confirm token is only in URL fragment (`#…`, cleared from address bar before validation), link expires in ≤5 minutes, reuse/invalid token returns 401; legacy `/client/login/<token>` path should not route; expiry feedback shown in UI. Manual verification pending.
- [ ] **Invoice checkout/escrow/EUR/refund (implemented #123/#124):** with a redeployed compatible splitter, verify EUR invoice shows `€… (≈ … USDC)` + rate/source/timestamp, USD/legacy stays 1:1, Freighter signs USDC SAC escrow transfer, completion shows both tx links; admin dashboard `EscrowRefunds` card shows eligible refund button and calls refund endpoint; completed split refund returns 409 error; client payer receives refund in wallet. Note the landing USDC card must stay marked redeploy pending/not live until this redeploy occurs. Manual verification pending.
- [ ] **Bóveda `/boveda` (implemented #128/#171/#172):** verify the English UI and legacy testnet v1 notice (already claimed, 0 XLM remaining) are shown while v2 is pending; with backend `BOVEDA_*` set and a fresh hardened v2 vault deployed/funded and initialized from `scripts/boveda-setup.mjs` output, valid code returns voucher and claim succeeds once; wrong code shows error (401); missing backend config shows service unavailable (503); `/api/boveda-claim` rate limit returns 429 after attempts. Manual verification pending; v2 deploy/fund remains blocked/external.
- [ ] **Accessibility & responsive admin (#53/#184):** open modals (e.g. Kanban task detail/assign) and verify `role="dialog"`/`aria-modal`, initial focus, Tab trap, Escape/backdrop close, and focus restoration to opener; verify semantic buttons/rows and keyboard operation; at 375/800/1280 px widths verify admin login card, chat panel width `min(360px, calc(100vw - 32px))` within viewport, and Kanban board scrolls inside its focusable wrapper without page overflow (layout verified at these widths in source; manual browser pass pending).
- [ ] **Proposal anchoring (#170, optional):** with a testnet backend and `PROPOSAL_REGISTRY_CONTRACT` unset/legacy, verify anchoring against the deployed 4-arg legacy registry logs a warning, stores a hashed client ref (not email), and `/verify/:hash` reads it back; mainnet must return 503 `proposal_registry_unavailable` unless a current-ABI registry is configured. Fresh current-ABI redeploy still pending.
- [ ] **Firestore config/TTL ops (#186):** run `node scripts/validate-firestore-config.mjs` (14 indexes) and `firebase deploy --only firestore:indexes` when ready; verify project-level TTL policies per [FIRESTORE_OPERATIONS.md](FIRESTORE_OPERATIONS.md) are enabled in the console (manual ops; not verifiable from repo); do not add TTL to `used_memos`/`used_payment_txs`.
- [ ] **Collaborator/Pollar UI** `/collaborator/demo` or `/collaborator/:id`: “Cash out with Pollar” button opens modal; with `VITE_POLLAR_PUBLIC_KEY` configured, shows Pollar email login / quote UI; without key, shows “Pollar not configured on the frontend” message.
- [ ] **Production build**: `npm --prefix front run lint` and `npm --prefix front run build` succeed; preview (`npm --prefix front run preview`) renders `/services` and `/agent-x402-demo` with API URL configured. Mainnet build check: `VITE_STELLAR_NETWORK=mainnet` with missing `VITE_*_CONTRACT` vars fails fast (do not deploy mainnet yet).

## Run log / sign-off

| Field | Value |
|---|---|
| Commit / branch | ______________________ |
| Environment (local / preview URL) | ______________________ |
| Browser + version / viewport | ______________________ |
| Backend URL | ______________________ |
| Tester | ______________________ |
| Date | ______________________ |

| # | Checklist item | Result | Evidence (tx/doc/screenshot) | Notes |
|---|---|---|---|---|
| 1 | `/services` loads with USDC prices visible | ☐ Not run ☐ Pass ☐ Fail | | Not manually verified; pricing UI not present in current tree (blocked) |
| 2 | Service detail modal opens with price | ☐ Not run ☐ Pass ☐ Fail | | Not manually verified; price in modal not present (blocked) |
| 3 | Sidebar shows correct USDC total | ☐ Not run ☐ Pass ☐ Fail | | Not manually verified; sidebar shows count, USDC total not present (blocked) |
| 4 | Quote form submits successfully | ☐ Not run ☐ Pass ☐ Fail | | Not manually verified; backend tests pass |
| 5 | Success modal shows 3-step flow | ☐ Not run ☐ Pass ☐ Fail | | Not manually verified; 3-step UI not present in current tree (blocked) |
| 6 | `/agent-x402-demo` completes full payment | ☐ Not run ☐ Pass ☐ Fail | | Not manually verified; full x402 implemented in source + automated tests pass; timeout 30 s/Cancel/dynamic network label (#181) |
| 7 | Transaction appears on Stellar Expert | ☐ Not run ☐ Pass ☐ Fail | | Not manually verified; requires compatible splitter for invoice flow; x402/agent tx can still be verified independently |

**Overall result:** ☐ Not run · ☐ Pass · ☐ Fail — tested by: ______________________ (date: __________)

> After the remaining `/services`/quote-success UI updates land and a compatible `PaymentSplitter` is redeployed to testnet (plus Bóveda v2 deploy/fund and current-ABI ProposalRegistry/AgentRegistry redeploy where applicable), execute all 7 required items and the additional sanity checks in a browser, tick boxes with commit/date/browser/evidence, and link CI/manual evidence in issue #137. Do not mark this checklist verified until all required items pass; external items (#130 demo video, #183 external user testing, #155–#159 social submissions, #165 Stellar Passport, #167 Vercel live deploy, Jenny review) remain open.

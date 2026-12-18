# AI BORA — Frontend Smoke Test Checklist

> **Status: NOT YET MANUALLY VERIFIED.** This checklist has not been executed against the target UI in this repository snapshot (2026-12-18). Do not mark items as passed until a tester completes them on the target commit/preview and records evidence below.
>
> **Important baseline note:** Several UI elements named in issue **#137** are being delivered by in-progress branches that are **not in current `main`**:
> - Current `main` `/services` (`ServiceSimulator`) shows service cards and a **count** ("Total: N"), but does **not** yet show USDC prices on cards/modal or a USDC total in the sidebar;
> - The quote success modal in current `main` shows a single “Request sent!” confirmation, not the planned 3-step success timeline;
> - `/agent-x402-demo` in current `main` performs a direct testnet XLM payment (temporary keypair → Friendbot → Horizon payment with hash memo); the full HTTP 402 x402 handshake / exchange log is tracked in **#139/#143**.
>
> Run this checklist after those changes merge (or against a branch that contains them), and update this note accordingly. The manual checklist itself is the requested deliverable in **#137**.

## Prerequisites & environment

- [ ] **Node.js 22+** and npm installed; repository cloned on the commit under test (`git rev-parse HEAD` recorded below).
- [ ] Dependencies installed:
  ```bash
  npm --prefix front install
  npm --prefix back install
  ```
- [ ] Backend env prepared (`back/.env.local` from `back/.env.example`): Firebase Admin values (`FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`), at least `USDC_ISSUER`, `VENDOR_PUBLIC`, `PAYMENT_SPLITTER_CONTRACT`, `USDC_CONTRACT_ID` for invoice split tests; `RESEND_API_KEY` optional for quote confirmation email; `POLLAR_SECRET_KEY` optional for collaborator/Pollar tests. Never commit `.env.local`.
- [ ] Frontend env prepared (`front/.env.local` from `front/.env.example`): Firebase web config (`VITE_FIREBASE_*`) — **required** for `/services`, `/payment/:id`, `/collaborator/:id` because those routes are wrapped in `firebasePage` and show “Firebase not configured” without it; `VITE_API_URL` empty for Vite proxy (`/api` → `http://127.0.0.1:3001`) or set to backend origin; `VITE_USDC_ISSUER` testnet issuer `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQ3ZLLFLA5`; `VITE_POLLAR_PUBLIC_KEY` if testing Pollar; `VITE_VENDOR_PUBLIC` if overriding the demo provider.
- [ ] Backend running locally: `npm --prefix back run dev` (listens on port 3001 by default) or `VITE_API_URL` points to a deployed testnet backend.
- [ ] Frontend running: `npm --prefix front run dev` (Vite default `http://localhost:5173`) or a preview deployment; open in a modern Chrome/Firefox window at desktop width (e.g., 1440×900) and optionally one mobile viewport.
- [ ] Network is Stellar **testnet** (current main hardcodes testnet; after #125 merges, ensure `STELLAR_NETWORK=testnet` / `VITE_STELLAR_NETWORK=testnet`, and never expect Friendbot on mainnet).
- [ ] For the agent demo item: outbound access to `https://friendbot.stellar.org`, `https://horizon-testnet.stellar.org`, and `https://stellar.expert`; the configured `VITE_VENDOR_PUBLIC` / default vendor public key is valid on testnet (`GDQX74MG4TVG7BBZCLDCOEOQX2PADCTRUIDAWG5KLIQ64LYURC5XC7CN` by default).
- [ ] For the optional invoice payment test: Freighter extension installed and on **testnet**, a funded testnet account with a USDC trustline for the testnet issuer, and an existing invoice/payment link (`/payment/:id`) owned by the signed-in client. This is not required for the quote-only smoke checklist, but is required to smoke-test the USDC payment/split flow.

## Status key

- `[ ] Not run` / `[ ] Pass` / `[ ] Fail` — tick exactly one result per item and add evidence (screenshot/video path, tx hash, Firestore doc ID, or console/network note).
- Record commit, browser/version, viewport, tester, date, and environment for every run.

## Required smoke checklist (#137)

### 1. `/services` loads with USDC prices visible

- [ ] **Result:** `[ ] Not run  [ ] Pass  [ ] Fail`
- **Steps:** Sign in / open `http://localhost:5173/services` (or `/servicos`) with Firebase configured. Wait for the service simulator section (“Choose your services”) to render. Verify service cards (e.g., Social media management, Logo design, Website / landing page) load and each card displays a **USDC price** clearly (not just a service name/count).
- **Expected:** Page loads without console errors or “Firebase not configured”; all service cards render; USDC prices are visible and formatted consistently (e.g., `$`/`USDC` decimal amount).
- **Current main note:** Cards render without USDC prices in `front/src/components/ServiceSimulator.tsx`; this check becomes passable after the pricing UI update lands. Status: **not yet manually verified**.
- **Evidence / notes:** ______________________

### 2. Service detail modal opens with price

- [ ] **Result:** `[ ] Not run  [ ] Pass  [ ] Fail`
- **Steps:** From `/services`, click **See more** on any service card. Verify the detail modal opens (close button/focus works, Escape/backdrop close if supported), shows description/inclusions, and displays the **USDC price** for that service.
- **Expected:** Detail modal opens with the selected service name, includes list/description, and a visible USDC price matching the card. Clicking **Add this** selects the service and closes the modal (already-selected state shows “Already selected”).
- **Current main note:** The detail modal exists (`DetailModal`) but has no price field in current `main`. Status: **not yet manually verified**.
- **Evidence / notes:** ______________________

### 3. Sidebar shows correct USDC total

- [ ] **Result:** `[ ] Not run  [ ] Pass  [ ] Fail`
- **Steps:** Select 2–3 services whose USDC prices are known (e.g., using the prices shown on the cards). Observe the right-hand “Your package” sidebar; verify selected service names appear; verify the displayed **total** is the exact sum of the selected services' USDC prices (test add/remove and “Clear all” to confirm it recalculates).
- **Expected:** Sidebar total displays a USDC amount (label/unit) equal to the arithmetic sum of selected services; adding/removing updates the total immediately; removing all resets to empty state; no stale amount remains.
- **Current main note:** Sidebar currently shows a selected count (“Total: N”), not a USDC total. Status: **not yet manually verified**.
- **Evidence / notes (record selected services + expected sum + displayed total):** ______________________

### 4. Quote form submits successfully

- [ ] **Result:** `[ ] Not run  [ ] Pass  [ ] Fail`
- **Steps:** With ≥1 service selected, click **Request quote** / **Get quote**. Fill required fields (Name, Mobile/phone, Email; company/website/notes optional; add at least one brand/social if shown). Submit the form. Check the browser network response and Firestore (`requests` and `clients` collections) for the new records.
- **Expected:** Form validates invalid/empty required fields; valid submission sends `POST /api/quote-request` with `submissionId` and returns `201`/`200` `{ success: true, requestId: "sol-..." }`; Firestore creates a `requests/sol-...` doc and linked `clients` doc; double-click does not create duplicates (idempotent submission ID); no unhandled error in console. Optional: confirmation email via Resend if configured.
- **Current main note:** `QuoteModal` + `quote-request.ts` exist in current `main`; this item has still **not been manually verified** for this checklist.
- **Evidence / notes (requestId, network status, Firestore doc ID, screenshot):** ______________________

### 5. Success modal shows 3-step flow

- [ ] **Result:** `[ ] Not run  [ ] Pass  [ ] Fail`
- **Steps:** After a successful quote submission, observe the success modal/timeline. Verify the modal shows the planned **3-step flow** (three labeled steps/timeline items rendered in order, with clear visual state) and that the close button returns to a usable page.
- **Expected:** Success modal replaces the form, shows completion confirmation plus a visible 3-step timeline (e.g., request received → review/quote preparation → proposal/follow-up per final UI copy), all three steps legible, accessible heading/focus, and close resets the form.
- **Current main note:** Current `QuoteModal` success view shows a single “Request sent! 🎉” confirmation, not a 3-step timeline. Run this item once the updated modal merges; do not claim pass on current `main`. Status: **not yet manually verified**.
- **Evidence / notes (record exact step labels):** ______________________

### 6. `/agent-x402-demo` completes full payment

- [ ] **Result:** `[ ] Not run  [ ] Pass  [ ] Fail`
- **Steps:** Open `http://localhost:5173/agent-x402-demo`. Choose a service (e.g., Marketing plan — 0.05 XLM in current main; check displayed price). Click **Run agent payment** / equivalent. Allow Friendbot to fund the temporary wallet; watch progress steps (create wallet → fund → pay provider → confirm). If #139/#143 are merged, verify the page performs the real x402 exchange: request resource → HTTP 402 with payment headers → Stellar payment → retry with `X-Payment: <txHash>` → HTTP 200 service content, and shows the HTTP exchange log + content. Verify post-run cooldown/Reset and recent payments table.
- **Expected:** No uncaught errors; progress reaches “Payment confirmed”; result card shows service, amount, agent wallet, ledger, memo hash match (`hash matches AI-BORA:<service>` in current main), transaction hash, and Stellar Expert link; if x402 implementation is present, HTTP exchange log and delivered service content are shown; recent payments list refreshes if configured vendor has payments.
- **Current main note:** The page creates a temp keypair, funds via Friendbot, sends direct testnet XLM to the vendor with `sha256("AI-BORA:<service>")` memo, confirms via Horizon, and links Stellar Expert. Real x402 protocol is tracked in **#139**; CLI output in **#143**. Status: **not yet manually verified**.
- **Evidence / notes (tx hash, amount, ledger, screenshot, HTTP log if x402):** ______________________

### 7. Transaction appears on Stellar Expert

- [ ] **Result:** `[ ] Not run  [ ] Pass  [ ] Fail`
- **Steps:** From the confirmed result (agent demo and, if tested, invoice payment + split), click **View on Stellar Expert** (or open the tx hash at `https://stellar.expert/explorer/testnet/tx/<txHash>`). Verify the transaction is marked successful, shows the expected amount/asset (XLM for agent demo, USDC for invoice), source/destination, memo (hash) and ledger/time. For an invoice split, also open `splitTxHash` and verify the `PaymentSplitter` contract invocation/7:3 transfers to vendor and collaborator.
- **Expected:** Explorer page loads the real testnet transaction (HTTP 200, “Successful”), values match the UI receipt, and the tx hash links are not truncated/broken. Record the tx hash in the test run log.
- **Current main note:** **Not yet manually verified**.
- **Evidence / notes (tx hash + URL + observed status/amount/memo):** ______________________

## Additional sanity checks (recommended, optional for #137)

- [ ] **Landing page** `/` loads with hero, architecture/flow sections, live vendor payments (if vendor has testnet payments), and navigation to `/agent-x402-demo`; no console errors or broken local images.
- [ ] **Magic-link flow** (after #127 merges): request link at `/client/login`, confirm token is in URL fragment with ≤5-minute TTL, second use rejected; until then, note current main uses path token/24 h.
- [ ] **Collaborator/Pollar UI** `/collaborator/demo` or `/collaborator/:id`: “Cash out with Pollar” button opens modal; with `VITE_POLLAR_PUBLIC_KEY` configured, shows Pollar email login / quote UI; without key, shows the “Pollar not configured on the frontend” message.
- [ ] **Production build**: `npm --prefix front run lint` and `npm --prefix front run build` succeed; preview (`npm --prefix front run preview`) renders `/services` and `/agent-x402-demo` with API URL configured.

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
| 1 | `/services` loads with USDC prices visible | ☐ Not run ☐ Pass ☐ Fail | | Not yet manually verified; pricing UI pending |
| 2 | Service detail modal opens with price | ☐ Not run ☐ Pass ☐ Fail | | Not yet manually verified; price in modal pending |
| 3 | Sidebar shows correct USDC total | ☐ Not run ☐ Pass ☐ Fail | | Not yet manually verified; USDC total pending |
| 4 | Quote form submits successfully | ☐ Not run ☐ Pass ☐ Fail | | Not yet manually verified |
| 5 | Success modal shows 3-step flow | ☐ Not run ☐ Pass ☐ Fail | | Not yet manually verified; 3-step UI pending |
| 6 | `/agent-x402-demo` completes full payment | ☐ Not run ☐ Pass ☐ Fail | | Not yet manually verified; full x402 #139/#143 pending |
| 7 | Transaction appears on Stellar Expert | ☐ Not run ☐ Pass ☐ Fail | | Not yet manually verified |

**Overall result:** ☐ Not run · ☐ Pass · ☐ Fail — tested by: ______________________ (date: __________)

> After the frontend/x402 branches merge, execute all 7 items, tick the boxes in this file with a PR, and link CI/manual evidence in issue **#137**. Do not mark this checklist verified until all 7 required items pass.

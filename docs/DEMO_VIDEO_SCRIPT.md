# AI BORA — 2-Minute Demo Video Script (Issue #130)

> **Status: script/storyboard only — video NOT recorded or uploaded yet.** Recording, editing, uploading to YouTube or Loom, and adding the public link to `README.md` / the repository description remain **external manual tasks** tracked in issue **#130**. No video link is claimed in the README until it is published. The `/services` pricing/sidebar/3-step quote-success UI items in this storyboard are also not yet present in the current working tree; the x402 demo/CLI flow is implemented in source.
>
> Target length: **90–120 seconds** (the 2:00 storyboard below can be trimmed to ~1:50 by tightening pauses).

## 1. Requirements from issue #130

- [ ] Video is **90–120 seconds** long.
- [ ] Shows the service → quote → success flow: `/services` cards with USDC prices, **See more** detail, select 2–3 services with sidebar USDC total updating, quote form submission, and 3-step success timeline.
- [ ] Shows `/agent-x402-demo` completing a live testnet payment.
- [ ] Shows the confirmed transaction on **Stellar Expert** with the tx hash visible at the end.
- [ ] Briefly shows `/collaborator/:id` and the **“Cash out with Pollar”** button (and optionally the Pollar modal).
- [ ] Clear narration or on-screen captions; USDC amounts are prominently visible.
- [ ] Ends with the confirmed Stellar transaction hash.
- [ ] Uploaded to YouTube or Loom; link added to README and repo description. *(Pending — see section 5.)*

**UI dependency note (honest status):** The real x402 exchange and `/agent-x402-demo` UI (issue **#139/#143**) are implemented in source. However, the `/services` USDC prices on cards/modal, sidebar USDC total, and 3-step quote success timeline are **not present in the current working tree** (ServiceSimulator still shows a selected count; QuoteModal still shows a single “Request sent!” view). Recording/upload remains pending (#130). If recording before those UI changes land, capture only what exists and adjust captions/voiceover to avoid claiming unimplemented UI; the final #130 acceptance requires the full target flow (and the manual smoke checklist #137 must be completed separately).

## 2. Pre-recording setup

- [ ] Use a clean browser profile/window at 1440×900 (or 1920×1080 recording at 100% scale); close unrelated tabs/notifications; hide bookmarks bar.
- [ ] Environment: staging/preview or production URL (`https://ai-bora-stellar.vercel.app`) with Firebase configured; local backend running if using localhost. Confirm `VITE_USDC_ISSUER` is testnet issuer; `VITE_POLLAR_PUBLIC_KEY` set if showing the Pollar modal; `VITE_API_URL` correct.
- [ ] Prepare test data: a test client account / email you can receive magic-link emails for (or logged-in state); an existing `/collaborator/demo` or test collaborator ID; a pre-tested `/agent-x402-demo` run to confirm Friendbot/Horizon are responsive.
- [ ] Pre-warm `/agent-x402-demo` and confirm testnet vendor has recent payments if showing the “Recent payments” table; clear any previous error/cooldown state (note the 15-second cooldown after a run — record only the successful take).
- [ ] Do **not** show secrets, `.env.local`, browser devtools with tokens, personal email addresses/phone numbers, or real KYC data. Use placeholder business details in the quote form.
- [ ] Recording tools: OBS Studio / Screen Studio / Loom (1080p, 30 or 60 fps, mic or clean captions). Prepare cursor highlighting/zoom for USDC totals and the transaction hash.
- [ ] Optional B-roll: landing hero, architecture slide, Stellar Expert tab pre-opened at testnet explorer.

## 3. Shot-by-shot storyboard (target 1:50–2:00)

| Time | Shot / screen | Actions on screen | On-screen caption | Voiceover / narration |
|---|---|---|---|---|
| **0:00–0:08** | Opening title card / landing hero | Fade in AI BORA name + one-line description; show `ai-bora-stellar.vercel.app` URL. | **AI BORA — Agentic payments on Stellar** · Live demo: `ai-bora-stellar.vercel.app` | “AI BORA lets clients pay invoices in USDC on Stellar and AI agents pay providers automatically — with an on-chain 70/30 split.” |
| **0:08–0:20** | `/services` — service catalog | Navigate to `/services`. Scroll slowly across service cards; highlight **USDC prices** on cards. Click **See more** on one service; pause on modal showing details + **USDC price**; close. | **Services with transparent USDC prices** · “See more” shows full scope + price | “The services catalog shows every offering with its USDC price. Click ‘See more’ for the full scope and price before choosing.” |
| **0:20–0:34** | `/services` — select 2–3 services + sidebar | Select 2–3 services (e.g., Social media management, Logo design, Website / landing page). Highlight sidebar updating after each selection; zoom on **Total: USDC** amount matching the sum. | **Pick 2–3 services — total updates in USDC** · e.g. “3 services · total X USDC” (use actual on-screen total) | “Select two or three services and the package sidebar totals them in USDC instantly — no hidden fees.” |
| **0:34–0:44** | Quote form | Click **Request quote** / **Get quote**. Show selected services listed in the modal. Fill Name, Mobile, Email, Company (use demo values); optionally add a brand/social. | **Request a quote — selected services attached** | “Request a quote for the selected package. The form captures contact details and the services you picked.” |
| **0:44–0:55** | Quote submit + 3-step success | Click submit; briefly show loading; pause on **3-step success timeline** (wait 2–3 seconds so all three steps are readable). Close modal. | **Request sent — 3-step confirmation** · steps visible clearly | “After submitting, a three-step confirmation shows exactly what happens next: request received, team review, and your tailored proposal.” *(Match final UI step labels.)* |
| **0:55–1:20** | `/agent-x402-demo` — live agent payment | Navigate to `/agent-x402-demo`. Highlight service choice + price (XLM testnet). Click **Run agent payment**. Let Wallet → Friendbot funding → pay provider → confirm steps animate. Show the **HTTP exchange** panel (`GET /api/x402/<service>` → `402 Payment Required` headers → Stellar XLM payment → `X-Payment` + `X-Payment-Order-Id` retry → `200 OK` + delivered content) and the **Delivered service output** panel. Pause on **Payment confirmed** card with amount, ledger, order/memo check, and tx hash. | **AI agent pays provider on Stellar testnet** · Testnet only — no real funds · price + tx hash | “Now the AI agent side. It creates a temporary Stellar wallet, funds it on testnet, and pays the provider automatically over x402 — HTTP 402 payment required, pay, retry with proof, and the service content is delivered.” *(x402 UI is implemented in source; verify manually with the checklist before recording.)* |
| **1:20–1:36** | Stellar Expert confirmation | Click **View on Stellar Expert** / switch to the pre-opened Stellar Expert tab for the tx hash. Highlight **Successful**, amount, timestamp, memo hash, ledger; zoom on the transaction hash so it is legible. Hold ≥3 seconds. | **Confirmed on Stellar testnet** · tx: `<full or shortened hash, legible>` · `stellar.expert/explorer/testnet/tx/<hash>` | “The payment is confirmed on-chain. Here it is on Stellar Expert — successful, settled in seconds, with the transaction hash visible for verification.” |
| **1:36–1:50** | `/collaborator/:id` + Pollar | Open `/collaborator/demo` (or real collaborator page). Scroll briefly to the payout card: “**Made money? Turn your 30% USDC into local currency.**” Highlight **Cash out with Pollar** button; click to open the Pollar modal showing local currency regions/quote UI (do not complete KYC or show personal details). Close or cut. | **Collaborators receive 30% automatically — cash out via Pollar (SEP-24)** | “The collaborator receives 30% of every invoice split automatically in USDC. With one click, they can cash out to local currency through Pollar’s SEP-24 off-ramp — Mobile Money, PIX, SPEI, ACH, or bank transfer across supported regions.” |
| **1:50–2:00** | End card | Freeze on the confirmed Stellar Expert transaction (or split-screen: flow summary + tx hash + QR/link). Show final card with live URL, GitHub, and full/legible tx hash. | **AI BORA — Agentic payments on Stellar** · Live demo: `ai-bora-stellar.vercel.app` · GitHub: `github.com/JennyT3/AI-BORA--STELLAR` · Confirmed tx: `<hash>` | “That’s AI BORA — services, quotes, automatic agent payments, and real Stellar settlement, all verifiable on-chain. Try the live demo at ai-bora-stellar.vercel.app.” |

**Timing check:** The table targets **2:00 (120 s)**; shorten the service/quote pauses to bring it into **1:40–1:55** if needed. Must stay within **90–120 seconds**.

## 4. Captions / narration script (optional teleprompter version)

> “AI BORA lets clients pay invoices in USDC on Stellar and AI agents pay providers automatically — with an on-chain 70/30 split.
>
> In the services catalog, every service shows its USDC price. Click ‘See more’ for the full scope. Select two or three services and the package sidebar totals them in USDC instantly. Request a quote for the selected package, fill in your contact details, and submit. A three-step confirmation shows what happens next: request received, team review, and your tailored proposal.
>
> On the agent demo, an AI agent chooses a service, creates a temporary Stellar testnet wallet, funds it with Friendbot, and pays the provider automatically. The payment is confirmed on Stellar, with the transaction hash verifiable on Stellar Expert.
>
> Finally, collaborators receive their 30% split automatically in USDC and can cash out to local currency with Pollar’s SEP-24 off-ramp — Mobile Money, PIX, SPEI, ACH, or bank transfer.
>
> That’s AI BORA. Try the live demo at ai-bora-stellar.vercel.app — and verify the transaction on Stellar Expert.”

*(If the real x402 protocol exchange is visible in the edit, add one sentence in the agent section: “The agent requests the service, gets HTTP 402 Payment Required, pays on Stellar, and retries with the transaction as proof to receive the service output.”)*

## 5. Recording & upload checklist (manual, external)

- [ ] Record takes; export MP4 (1080p, H.264/AAC; ≤ ~100 MB for easy upload or use a video host).
- [ ] Edit: trim silence, add on-screen captions matching section 3, zoom on USDC total and tx hash; **blur/avoid all secrets/PII**.
- [ ] Verify final duration is **90–120 seconds** and that all issue #130 items appear: `/services` + prices + See more (pending UI); 2–3 services + USDC total (pending UI); quote form submit + 3-step success (pending 3-step UI); `/agent-x402-demo` full payment + HTTP exchange/delivered output (implemented in source; verify manually); Stellar Expert confirmation; `/collaborator/:id` Pollar button; confirmed tx hash at end.
- [ ] Upload to **YouTube** (unlisted/public as appropriate) or **Loom**.
- [ ] Add the published link to `README.md` (replace the “Demo video — pending upload” note) and the GitHub repository description/social preview as requested; update issue **#130** with the link. (External/manual task; not yet done.)
- [ ] Do **not** mark the video as uploaded in the README or issue until the public/unlisted URL is live and tested in an incognito window.

**Owner:** Jenny / Rob (recording and upload to be coordinated) · **Status:** ☐ Not recorded · ☐ Recorded · ☐ Uploaded · ☐ Linked in README (all pending external/manual tasks; no video recorded/uploaded yet)

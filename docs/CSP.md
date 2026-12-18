# Frontend Content Security Policy (CSP)

`front/vercel.json` is the **single source of truth** for the production CSP. The policy is sent on every frontend deployment (production and Vercel previews) as the `Content-Security-Policy` response header.

`front/index.html` intentionally has **no CSP `<meta>` tag**. Previously the meta tag and `front/vercel.json` shipped two divergent policies; the meta policy allowed `'unsafe-eval'` and stale third-party origins (Clerk, Cloudflare Turnstile, jsDelivr/unpkg, YouTube/Vimeo/Google Docs, etc.). Keeping only the Vercel header ensures there is exactly one enforced policy (issue #145). Local `vite dev` and `vite preview` do not apply `vercel.json` headers, so CSP is verified on a deployed Vercel preview/production URL (see [Verification](#verification)).

## Policy

```text
default-src 'self';
script-src 'self';
style-src 'self' 'unsafe-inline' https://fonts.googleapis.com;
style-src-attr 'unsafe-inline';
font-src 'self' https://fonts.gstatic.com;
img-src 'self' data: blob:;
connect-src 'self'
  https://horizon-testnet.stellar.org
  https://horizon.stellar.org
  https://soroban-testnet.stellar.org
  https://soroban.stellar.org
  https://friendbot.stellar.org
  https://firestore.googleapis.com
  https://identitytoolkit.googleapis.com
  https://securetoken.googleapis.com
  https://sdk.api.pollar.xyz
  https://aibora-api.vercel.app;
frame-src 'none';
object-src 'none';
base-uri 'self';
form-action 'self';
frame-ancestors 'none';
upgrade-insecure-requests
```

The same header is used for testnet and mainnet builds; both networks' Stellar endpoints are listed so promoting a mainnet build does not require a header change.

## Origin and directive inventory

### `default-src 'self'`

Baseline for every fetch/embed type not listed below. Serves bundled JS/CSS from `/assets/*`, local images/fonts, and any same-origin path.

### `script-src 'self'`

- Vite's production build (`front/dist/index.html`) emits only external module scripts (`<script type="module" src="/assets/index-*.js">`) — **no inline scripts** and no `eval`/`new Function` requirement.
- Vercel Web Analytics (`@vercel/analytics@2.0.1`) injects `/_vercel/insights/script.js` in production, which is same-origin. `https://va.vercel-scripts.com/v1/script.debug.js` is only used in development mode and is deliberately not allowed in production.
- `'unsafe-eval'` and script `'unsafe-inline'` are **not** allowed.

### `style-src` / `style-src-attr`

- `https://fonts.googleapis.com` — Montserrat webfont stylesheet (`front/index.html` preconnect/link and `@import` in `front/src/index.css`).
- `'unsafe-inline'` in `style-src` and explicitly in `style-src-attr` is required by the current app:
  - React `style={{ ... }}` props are used on most pages (e.g. `Payment.tsx`, `Boveda.tsx`, `Quote.tsx`, `Layout.tsx`).
  - Inline `<style>` blocks exist in `front/src/pages/Admin.tsx` and `front/src/components/PollarPayoutModal.tsx`.
  - `dangerouslySetInnerHTML` renders inline SVG icons with `style` attributes in `ServiceSimulator.tsx` / `QuoteModal.tsx`.
  - A data-URI SVG background is used for the select arrow in `ClientFormModal.tsx`.

  Removing `'unsafe-inline'` for styles would require migrating all inline styles to CSS classes and hashes/nonces for the inline `<style>` tags.

### `font-src 'self' https://fonts.gstatic.com`

- `https://fonts.gstatic.com` serves the Montserrat font files referenced by the Google Fonts stylesheet.
- `'self'` covers any locally hosted fallback font assets.

### `img-src 'self' data: blob:`

- `'self'` — all repository images under `front/public/` (`/logo.png`, `/logo-mark.png`, `/x402-illustration.jpg`, `/antes.webp`, `/stellar-logo.svg` mask, etc.) and `/favicon.ico`.
- `data:` — inline SVG/data URIs used by the quote PDF generator (`Quote.tsx` `svgToBase64`) and client form select background (`ClientFormModal.tsx`).
- `blob:` — object URLs for generated PDFs (`Quote.tsx` `URL.createObjectURL(blob)`).
- No remote image hosts are needed; the old broad `https:` image allowance was removed.

### `connect-src`

| Origin | Why it is needed |
| --- | --- |
| `'self'` | Same-origin fetch/XHR for `/api/*` (Vercel rewrite to the backend), and Vercel Web Analytics requests under `/_vercel/insights/*`. |
| `https://horizon-testnet.stellar.org` | Testnet Horizon: account loads, balance lookup, payment verification, on-chain metrics, x402 demo (`front/src/config/network.ts`, `Payment.tsx`, `onchainMetrics.ts`, `agentPayments.ts`). |
| `https://horizon.stellar.org` | Mainnet Horizon (`front/src/config/network.ts`). |
| `https://soroban-testnet.stellar.org` | Testnet Soroban RPC: contract simulation/reads, Bóveda, agent registry, splitter (`front/src/config/network.ts`, `Boveda.tsx`, `agentPayments.ts`). |
| `https://soroban.stellar.org` | Mainnet Soroban RPC (`front/src/config/network.ts`). |
| `https://friendbot.stellar.org` | Testnet Friendbot funding for the browser x402 demo (`front/src/config/network.ts`, `agentPayments.ts`). |
| `https://firestore.googleapis.com` | Firebase Firestore Web SDK (WebChannel/REST transport) used through `front/src/services/firebase.ts` and services. |
| `https://identitytoolkit.googleapis.com` | Firebase Auth REST API for email/password sign-in, custom-token sign-in, and account lookup (`signInWithEmailAndPassword`, `signInWithCustomToken`, `getIdTokenResult`). |
| `https://securetoken.googleapis.com` | Firebase Auth token refresh/issuance (`getIdToken`, `onIdTokenChanged`). |
| `https://sdk.api.pollar.xyz` | Pollar SDK API. `PollarClient` is constructed with only `apiKey` in `front/src/services/pollar.ts`; `@pollar/core@0.11.5` defaults its base URL to `https://sdk.api.pollar.xyz` + `/v2` (`front/node_modules/@pollar/core/dist/index.mjs`: `this.basePath = \`${config.baseUrl || "https://sdk.api.pollar.xyz"}/v2\``). All login, balance, ramp quote, off-ramp, and polling calls use this origin. No WebSocket/EventSource origin is required — Pollar uses HTTP polling/fetch only. |
| `https://aibora-api.vercel.app` | Production backend API origin used by the Vercel `/api/:path*` rewrite target and by deployments that set `VITE_API_URL=https://aibora-api.vercel.app` (`front/vercel.json`, README, `docs/NETWORK_CONFIG.md`). |

**Note on custom API origins:** production defaults to same-origin `/api` (proxied by Vercel) or `https://aibora-api.vercel.app`. If a deployment sets `VITE_API_URL` to a different origin (for example a staging API on a custom domain), add that exact `https://` origin to `connect-src` in `front/vercel.json` and document it here. `https://aibora.pt` / `https://www.aibora.pt` in backend CORS are frontend/CORS origins, not browser API fetch targets, and are not needed in `connect-src`.

**Note on explorer links:** `https://stellar.expert` is only used for `<a href>` transaction/contract/account links opened by the user. Top-level link navigation is not governed by `connect-src`; it does not need to be (and is not) in the policy.

**Note on new-window flows:** Freighter communicates through `window.postMessage` (no network origin). Albedo (`@albedo-link/intent` in `Boveda.tsx`) opens a popup window at `https://albedo.link`, and Pollar KYC links are opened with `window.open(kycUrl, '_blank')`; these are top-level popup navigations, not page fetches/frames, so they do not require CSP origins. If Popup/redirect OAuth or embedded frames are introduced later, update the relevant directives.

### Other directives

- `frame-src 'none'` — the app does not embed iframes. (Vercel Analytics and Firebase email/custom-token auth do not use iframes; Firebase OAuth popup/redirect flows are not used.)
- `object-src 'none'` — no plugins/flash/object embeds.
- `base-uri 'self'` — prevents injected `<base>` tags from redirecting relative asset URLs.
- `form-action 'self'` — all forms are handled by React and have no external action; prevents exfiltration via injected form submissions.
- `frame-ancestors 'none'` — clickjacking protection; pairs with `X-Frame-Options: DENY`.
- `upgrade-insecure-requests` — upgrade any accidental HTTP subresources to HTTPS.

Other security headers in `front/vercel.json` remain: `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`.

## API security headers (#178)

The backend API applies defense-in-depth response headers independently of the frontend CSP. They are defined once in `back/api/_lib/security.ts` (`API_SECURITY_HEADERS` / `applySecurityHeaders`) and mirrored on `/api/:path*` in `back/vercel.json` so Vercel sends them even before a function runs:

```text
Cache-Control: no-store
Content-Security-Policy: default-src 'none'; frame-ancestors 'none'; base-uri 'none'
X-Frame-Options: DENY
X-Content-Type-Options: nosniff
Strict-Transport-Security: max-age=31536000; includeSubDomains
Referrer-Policy: strict-origin-when-cross-origin
Permissions-Policy: camera=(), microphone=(), geolocation=()
```

- `applyCors()` calls `applySecurityHeaders()` before setting CORS headers, and handlers/local dev routes also call `applySecurityHeaders()` on success, error, health, bare, and preflight/unknown paths. It is idempotent, does not touch `Access-Control-*`, and preserves the existing CORS allowlist (`ALLOWED_ORIGINS` + default origins).
- The API CSP is intentionally stricter than the frontend policy (`default-src 'none'`) because API routes return JSON/health responses, not HTML/JS; it still sends `frame-ancestors 'none'`/`X-Frame-Options: DENY` for clickjacking defense.
- Local verification: `npm --prefix back test` (API security/local suites) asserts the headers on normal responses, error responses, health checks, preflight/unknown paths, and CORS preservation. Live Vercel deployment header verification remains part of the manual preview checks (#167/#137).

## Removed origins and directives

The previous `front/index.html` meta policy (and the narrower `front/vercel.json` header) were replaced by the single policy above. Removed items and why:

| Removed | Reason |
| --- | --- |
| `script-src 'unsafe-eval'` | Not used by Vite production build or runtime code; removing it blocks `eval`/`new Function` injection. |
| `script-src 'unsafe-inline'` (meta) | No inline scripts in `front/dist/index.html`; Vite emits external module scripts and Vercel Analytics injects an external same-origin script. |
| `https://cdn.jsdelivr.net`, `https://unpkg.com` | No CDN scripts; dependencies are bundled by Vite. |
| `https://driving-shad-36.clerk.accounts.dev`, `https://*.clerk.com`, `https://clerk-telemetry.com` | Clerk is not used; auth is Firebase (email/password, custom token, WebAuthn passkeys). |
| `https://challenges.cloudflare.com` (script and frame) | No Cloudflare Turnstile/challenge widget. |
| `https://va.vercel-scripts.com` (script and connect) | Only the development Vercel Analytics debug script; production loads same-origin `/_vercel/insights/script.js` and sends to same-origin `/_vercel/insights/*`. |
| `https://www.youtube.com`, `https://player.vimeo.com`, `https://*.google.com`, `https://docs.google.com`, `https://script.google.com`, `https://*.googleusercontent.com` | No embedded videos/iframes, Google Docs/script widgets, or Google user-content assets. |
| `https://*.googleapis.com`, `https://*.firebaseio.com` | Replaced with exact Firebase origins actually used: `firestore.googleapis.com`, `identitytoolkit.googleapis.com`, `securetoken.googleapis.com`. No Realtime Database (`*.firebaseio.com`) or other Google APIs are used; no OAuth popup/redirect (`<project>.firebaseapp.com` auth helper) is used. |
| `https://*.pollar.xyz` | Narrowed to the actual Pollar SDK default API origin `https://sdk.api.pollar.xyz`. |
| `https://*.stellar.org`, `https://stellar.expert` (connect) | Narrowed to explicit Horizon/RPC/Friendbot hosts; Stellar Expert is link navigation only. |
| `http://localhost:3001`, `http://127.0.0.1:3001` | Local dev origins are not allowed in the production header. Local dev uses Vite's proxy without this production CSP. |
| `img-src https:` | No remote image hosts; local assets + `data:` + `blob:` are sufficient. |
| `worker-src 'self' blob:` (meta) | No active flow creates blob workers; default-src `'self'` covers same-origin workers if added later. |
| `frame-src 'self' https://...` | Replaced with `frame-src 'none'`; no iframes are embedded. |
| CSP `<meta http-equiv="Content-Security-Policy">` in `front/index.html` | Eliminated duplicate/divergent policy; `front/vercel.json` header is the only production CSP. |

## Verification

### Local automated checks

```bash
npm --prefix front run lint
npm --prefix front run build

# There must be no CSP meta tag left in the built HTML:
! grep -i 'Content-Security-Policy' front/dist/index.html

# Confirm the single production policy in front/vercel.json:
node -e "const v=require('./front/vercel.json'); console.log(v.headers[0].headers.find(h=>h.key==='Content-Security-Policy').value)"

# Built HTML should reference only external module scripts (no inline scripts):
grep -o '<script[^>]*>' front/dist/index.html
```

### Deployed Vercel preview / production (manual)

`vite preview` does not apply `vercel.json` headers or rewrites, so CSP must be checked against a Vercel deployment (preview or production).

1. **Confirm the header:**
   ```bash
   curl -sI https://<preview-url>/ | grep -i '^content-security-policy:'
   curl -sI https://<preview-api-url>/api/ping
   ```
   The frontend value must match `front/vercel.json` (single policy, no `unsafe-eval`, no Clerk/Cloudflare/CDN origins). Also check a deep link such as `/boveda` because headers apply to `/(.*)`. The API response should carry the `API_SECURITY_HEADERS` set above (`Cache-Control: no-store`, strict API CSP, `X-Frame-Options: DENY`, `nosniff`, HSTS, referrer/permissions policy) while preserving CORS on allowlisted origins.
2. **Confirm no meta CSP is present:** in DevTools Elements, inspect `<head>` — only the Vercel response header should define CSP.
3. **Wallet / Stellar checks (testnet build):**
   - Open `/` with Freighter installed, connect, switch Freighter account/network, and refocus the tab: no CSP errors; balance and network indicators update. Verify **Disconnect** clears the address/network/balance and returns to the Connect button **without a page reload**, and switching to a mismatched Freighter network shows the warning with the expected network label. Verify an unfunded/404 or failing Horizon balance shows `Balance unavailable`/loading states instead of a stale value. The hook only reads public address/network/balance and requests signatures; it never handles seed phrases or secret keys.
   - Open `/boveda`, connect Freighter or Albedo (popup), and read vault state: Soroban RPC requests succeed with no CSP violation.
   - Run `/agent-x402-demo`: Horizon, Friendbot, and Soroban RPC requests succeed.
4. **Firebase checks:**
   - Sign in to `/admin` or open `/payment/:id` in a Firebase-configured environment. Watch Console/Network for `firestore.googleapis.com`, `identitytoolkit.googleapis.com`, and `securetoken.googleapis.com`; there should be no `Refused to connect` CSP errors.
5. **Pollar checks:**
   - Configure `VITE_POLLAR_PUBLIC_KEY`, open a collaborator page, open the Pollar payout modal, send a login code, verify, and load a ramp quote. Requests should go to `https://sdk.api.pollar.xyz/v2/*` with no CSP violations. (KYC links open in a new tab; no KYC iframe is embedded.)
6. **Analytics/fonts/styles:**
   - Confirm Montserrat loads from `fonts.googleapis.com` / `fonts.gstatic.com`.
   - Confirm `/_vercel/insights/script.js` loads (when Web Analytics is enabled on the Vercel project) and no `va.vercel-scripts.com` request is needed in production.
   - Confirm inline style props render (no `style-src-attr` CSP errors).
7. **Console check:** reload every major route (`/`, `/agent-x402-demo`, `/boveda`, `/verify/:hash`, `/payment/:id`, `/client/*`, `/collaborator/:id`, `/admin`, `/quote`) and filter the Console for `Content Security Policy` / `Refused to`. Any new violation means a required origin/directive must be added to `front/vercel.json` and documented here.

## Adding a new external service

1. Identify the exact origin(s) actually requested by the browser (check package source/built bundle; do not guess wildcards).
2. Add the narrowest origin to the relevant directive in `front/vercel.json` — **do not** re-add a CSP `<meta>` tag in `front/index.html`.
3. Update this document's inventory/removed lists.
4. Re-run lint/build and repeat the deployed-preview Console check above.

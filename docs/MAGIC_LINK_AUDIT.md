# Client Magic-Link URL & Audit Notes

## URL format

New client magic links use a URL fragment:

```
https://aibora.pt/client/login?returnTo=%2Fpayment%2F<id>#<48-hex-token>
```

- The token lives **only in the fragment (`#...`)**, never in the path or query string. Browsers do not send URL fragments in the HTTP request line, so the token is not written to Vercel/server access logs, proxy logs, or `Referer` headers.
- `returnTo` stays in the query string before `#` and is restricted server-side to `/payment/[A-Za-z0-9_-]{1,128}`.
- `ClientLogin.tsx` reads the token from `window.location.hash` and immediately clears the fragment from the address bar/history before validating it. When no fragment is present the normal email sign-in UI is shown.
- The legacy `/client/login/:token` path route was removed from `front/src/App.tsx`; only `/client/login` is routed.
- Links are valid for **5 minutes** (previously 24 hours), single-use, and consumed atomically in `client-login-validate` (reused/expired/invalid tokens return HTTP 401).

## Logging / analytics audit

- Because fragments are client-side only, Vercel access logs should contain only `/client/login` requests, not token values. If you use Vercel Analytics or another client-side analytics tool, confirm it does not send full `window.location.href` (including `#fragment`) in custom events; the default page-view integration records the pathname/query, without the fragment.
- Audit historical logs for old `/client/login/<token>` path requests from before this change. Those tokens were single-use and have since expired, but review them and check Firestore `client_logins` for unexpected usage. Avoid copying/sharing magic-link URLs and never log request bodies or full URLs containing token hashes.
- Admin actions such as `/api/set-admin-claim` and `/api/commission-approve` write append-only entries to `audit_logs` (browser writes are denied by `firestore.rules`). Review `audit_logs` for unexpected actor/target/IP activity.

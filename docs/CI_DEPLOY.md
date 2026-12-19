# CI Deployment Hardening (Vercel)

This document covers the production deploy job in `.github/workflows/ci.yml`
(issue #129).

## Pinned Vercel CLI

- The CLI is pinned to an exact version in root `package.json` devDependencies:
  `"vercel": "69.5.0"` (matching lockfile entry `69.5.0`).
- CI runs `npm ci` at the repository root and invokes the local binary with
  `npx --no-install vercel ...`; `@latest` is no longer installed globally.
- `.github/dependabot.yml` already tracks npm dependencies in the root
  directory (`directories: ["/", ...]`), so Dependabot can propose Vercel CLI
  version bumps. Because the pin is exact, bump it intentionally.
- **Quarterly review:** confirm the pinned Vercel CLI version (e.g. every
  quarter), update it with:

  ```bash
  npm install --package-lock-only --ignore-scripts --save-dev --save-exact vercel@<version>
  ```

  Verify `package.json` and `package-lock.json`. The post-deploy smoke tests
  validate the new CLI during the next authorized production release.

## Required GitHub repository secrets

The deploy job checks these secrets before doing anything and fails non-zero if
any is missing or empty:

| Secret | Used for |
|---|---|
| `VERCEL_TOKEN` | Vercel authentication |
| `VERCEL_ORG_ID` | Vercel team/org scope |
| `VERCEL_FRONT_PROJECT_ID` | Frontend project (`VERCEL_PROJECT_ID` env) |
| `VERCEL_BACK_PROJECT_ID` | Backend project (`VERCEL_PROJECT_ID` env) |

These values **must be configured in GitHub**: repository **Settings → Secrets
and variables → Actions → Repository secrets**. They cannot be created from
code or committed to this repository. Use the existing front/back project IDs;
no secret is renamed.

## Deploy behavior

- Pushes to `main` run CI. To release to production, open **Actions → CI →
  Run workflow**, select `main`, and enable `deploy_production`. The option
  defaults to off. The `deploy` job waits for all CI jobs
  (`gitleaks`, `lint-front`, `lint-back`, `firestore-rules`, `lint-ai`,
  `contracts`). The `firestore-rules` job runs
  `node scripts/validate-firestore-config.mjs` (14 composite indexes +
  `firebase.json` wiring) before emulator tests; the `contracts` job runs Rust
  `1.95.0` + `wasm32v1-none`, Stellar CLI `30.0.1`, and expected-interface
  verification (the JS jobs use pinned Node `24.24.0`, with
  `@stellar/stellar-sdk` `17.4.0`). Repository Vercel secrets are still
  required and currently missing (#167).
- `scripts/vercel-deploy-prod.sh` runs `npx --no-install vercel deploy --prod
  --yes --token "$VERCEL_TOKEN"` in `front/` and `back/`, captures the output,
  extracts the last `https://*.vercel.app` deployment URL, and fails if no URL
  can be parsed.
- `scripts/vercel-smoke-test.sh` polls the deployed URL for up to 60 seconds
  (retrying propagation failures):
  - front: `GET <deployed-front-url>/` must return HTTP 200;
  - back: `GET <deployed-back-url>/api/ping` must return HTTP 200.
- Any missing credential, deploy failure, unparseable URL, or non-200 smoke
  test exits non-zero, so the workflow cannot report a false green deployment.

# Secret History Audit — `f8674ef:back/tests/security.test.ts:12` (#177)

> **Audit date:** 2026-12-18 · repository `JennyT3/AI-BORA--STELLAR` · no secrets are reproduced in this document.
> **Decision:** **False positive for a real credential** (obvious synthetic test placeholder). **No rotation, history rewrite, or force-push is required** unless a future review identifies a real credential. One historical Gitleaks finding exists if the old branch is scanned; the current `main` CI range is unaffected, and an exact `.gitleaksignore` fingerprint is provided. Related: [Repo hygiene](REPO_HYGIENE.md) · [Threat model T24/T43](THREAT_MODEL.md) · [Release checklist](RELEASE_CHECKLIST.md) · [../README.md](../README.md).

## Finding under review

| Field | Value |
|---|---|
| Commit | `f8674ef4bdda9a6efa2f7436962376c7e725d6b1` |
| Commit subject | `test(back): add unit tests for the security helpers and run them in CI; add Dependabot` |
| File / line (at that commit) | `back/tests/security.test.ts:12` |
| Context | `process.env.INTERNAL_API_KEY = '<redacted test fixture>'` inside the `before()` setup hook of a Node `node:test` unit test for `back/api/_lib/security.ts` |
| Reachability | Reachable only from remote branch `origin/test/back-unit-tests-ci`; **not an ancestor of `main` (`7103de4`)** |
| Related current files | Current `main` tests use shorter literal `test-internal-key` fixtures in `back/test-sign-and-submit.test.mts`, `back/test-set-admin-claim.test.ts`, and `back/test-reconcile-splits.test.mts`; Gitleaks does not flag those shorter strings. |

## Classification: synthetic test placeholder (not a real credential)

Safe inspection of line 12 (without printing the value) found:

- The assignment is a hard-coded string literal used only to set `INTERNAL_API_KEY` for local/unit tests of `requireInternalApiKey`.
- Literal length: **34 ASCII characters**; lowercase alphanumeric + hyphen only; no uppercase, symbols, or high-entropy random segment.
- Prefix is the obvious placeholder label `test-internal-key-`; the remaining 16 characters are an obvious ascending test pattern (not random/high-entropy).
- It does not match Stellar secret seed format (`S...`, 56 chars), any observed API-key format used by this project (`INTERNAL_API_KEY` is normally generated with `openssl rand -hex 32`), or a realistic production token pattern.
- No reference to a live service, deployment, or production credential appears with the fixture.

**Gitleaks finding (redacted, reproduced from local `gitleaks 8.30.1`):**

```text
RuleID:      generic-api-key
File:        back/tests/security.test.ts
StartLine:   12
Commit:      f8674ef4bdda9a6efa2f7436962376c7e725d6b1
Fingerprint: f8674ef4bdda9a6efa2f7436962376c7e725d6b1:back/tests/security.test.ts:generic-api-key:12
Match:       process.env.INTERNAL_API_KEY = 'REDACTED'
```

The generic API-key rule matches the keyword `INTERNAL_API_KEY` plus a 34-character literal; the content is test-only placeholder text. This is a **false positive as a credential leak**, and a true positive only for the rule's generic pattern.

## Current Gitleaks CI status

- `.github/workflows/ci.yml` runs `gitleaks/gitleaks-action@v3` with `fetch-depth: 0` and `GITHUB_TOKEN`. In `gitleaks-action@v3` (verified against the action source), push/PR scans use `gitleaks detect --log-opts=--no-merges --first-parent <base>^..<head>`, i.e. the commits in that push/PR range, not all unrelated branches.
- Local verification with `gitleaks 8.30.1`:
  - Current `main` tip range (`--no-merges --first-parent 7103de4^..7103de4`): **0 leaks found**.
  - Full worktree snapshot (`gitleaks dir . --redact`): **no leaks found**.
  - Historical commit `f8674ef` (`f8674ef^..f8674ef`): **1 leak** — the `generic-api-key` finding above.
  - All-refs history (`--log-opts="--all"`): **1 leak total**, the same `f8674ef` finding.
- Therefore **current `main` Gitleaks CI passes/is not blocked by this commit**. If branch `origin/test/back-unit-tests-ci` is opened as a PR or merged, the PR/push range will include `f8674ef` and the Gitleaks job would fail unless the exact fingerprint is ignored/allowlisted.
- With the `.gitleaksignore` entry added in this change (fingerprint above), a full-history local scan reports **no leaks**. This does not rewrite history or hide any other finding.

## Remediation

### Because this is a test placeholder (current classification)

- **No key rotation required** (the string is synthetic and was never a production credential).
- **No git history rewrite / BFG / force-push required**; history remains intact.
- **No external action required by the repo owner** beyond keeping the `.gitleaksignore` fingerprint if the old branch is ever proposed for merge, and optionally adding a commit/PR note on that branch explaining the fixture is a placeholder.
- Recommendation for future tests: keep synthetic API-key fixtures short/non-entropic (as current `main` tests do) or use an explicitly allowlisted test fixture prefix so `generic-api-key` does not raise noise.
- If the repository owner has any doubt that the 34-character literal was ever copied from a real environment, rotate `INTERNAL_API_KEY` out-of-band as a precaution; this audit found no evidence of that.

### If a future review reclassifies a finding as a real credential

Do **not** rely on deleting the file or history alone. The repository owner should coordinate:

1. **Rotate/revoke the exposed credential immediately** in the issuing system and update Vercel/server env; review provider audit logs for misuse.
2. **Rewrite history with BFG/git-filter-repo** only as a coordinated owner-approved operation across all clones/branches/tags, followed by forced updates of affected branches/PRs and cache invalidation (GitHub support/secret scanning as needed).
3. Add a `.gitleaksignore` fingerprint or allowlist only for confirmed false positives — never for real secrets.
4. Record the incident, rotation confirmation, and rewrite coordination in the security/incident log; do not paste the secret value into issues/docs.

This audit intentionally performs **no** history rewrite, force-push, or external rotation.

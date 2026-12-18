# Firestore Operations: Indexes and TTL

Operational reference for Firestore index deployment, TTL retention policies, and
the queries those settings support (issues #178 and #186).

Related files:

- Rules: `back/firestore.rules`
- Composite indexes: `back/firestore.indexes.json`
- Firebase CLI config: `firebase.json` (`firestore.rules`, `firestore.indexes`)
- Validation command: `node scripts/validate-firestore-config.mjs`
  (also available as `npm run validate:firestore`)

## Deploy rules and indexes

Run Firebase CLI commands from the repository root. `.firebaserc` defaults to
project `stellar-7ce04`; add `--project <project-id>` to target another project.

```bash
node scripts/validate-firestore-config.mjs
firebase deploy --only firestore:rules
firebase deploy --only firestore:indexes
# Or deploy both together:
firebase deploy --only firestore
```

If the Firebase CLI is not installed globally, use `npx firebase-tools` with the
same arguments, for example:

```bash
npx firebase-tools deploy --only firestore:indexes --project <project-id>
```

Index builds run asynchronously after deployment and can take several minutes
on large collections. Check build status in the Firebase console under
**Firestore Database → Indexes** (or with `firebase firestore:indexes`). The
repository does not require indexes for the local emulator tests
(`npx firebase emulators:exec --only firestore --project demo-ai-bora
"npm --prefix back run test:rules"`).

## Composite indexes

`back/firestore.indexes.json` contains only indexes required by real queries in
`back/` and `front/src/`. Field order is equality field(s) first, followed by the
`orderBy` field; equality-only compound queries use ascending fields.

| Collection group | Fields (order) | Query / code |
|---|---|---|
| `clients` | `email` ASC, `response` ASC | `back/handlers/client-magic-link.ts`: `where('email','==').where('response','==')` |
| `clients` | `salesRepId` ASC, `createdAt` DESC | `front/src/services/clients.ts`: `listClientsBySalesRep` |
| `tasks` | `status` ASC, `createdAt` DESC | `front/src/services/tasks.ts`: `listTasksAvailable`; `front/src/pages/Collaborator.tsx` |
| `tasks` | `asignadaA` ASC, `createdAt` DESC | `front/src/services/tasks.ts`: `listTasksBySalesRep`; `front/src/pages/Collaborator.tsx` |
| `tasks` | `clientId` ASC, `createdAt` DESC | `front/src/services/tasks.ts`: `listTasksByClient` |
| `proposals` | `salesRepId` ASC, `createdAt` DESC | `front/src/services/proposals.ts`: `listProposalsBySalesRep` |
| `proposals` | `clientId` ASC, `createdAt` DESC | `front/src/services/proposals.ts`: `listProposalsByClient` |
| `invoices` | `clientId` ASC, `dataEmissao` DESC | `front/src/services/invoices.ts`: `listInvoicesByClient` |
| `payment_links` | `invoiceId` ASC, `createdAt` DESC | `front/src/services/payments.ts`: `getPaymentLinkByInvoice` |
| `admin_notifications` | `read` ASC, `createdAt` DESC | `front/src/services/notifications.ts`: `getUnreadNotifications` |
| `delegation_requests` | `status` ASC, `dataSolicitacao` DESC | `front/src/services/delegation.ts`: `listPendingDelegationRequests` |
| `contacts` | `source` ASC, `createdAt` DESC | `front/src/services/contacts.ts`: `listContactsBySource` |
| `email_records` | `clientId` ASC, `sentAt` DESC | `front/src/services/firebase.ts`: `listRecordsEmailByClient` |
| `recurring_invoices` | `clientId` ASC, `dueDate` DESC | `front/src/services/firebase.ts`: `listInvoicesByClient` |

### Single-field queries (no composite index needed)

Firestore automatically maintains single-field indexes, so the following real
queries are intentionally **not** listed in `firestore.indexes.json`:

- `proposals` by `pdfHash` (`verify-proposal.ts`) or `accessToken` (`public-proposal.ts`)
- `invoices` by `splitStatus` (`reconcile-splits.ts`), by `status`
  (`invoices.ts`), or the invoice-number range + `orderBy('number')` query
  (`invoices.ts`; range and sort use the same field)
- `staff_passkeys` by `uid` (`staff-passkey.ts`)
- `clients` by `proposalId`, single-field `email`, `taxId`, or `phone`
- `salesReps` by `email` or `active`; plain `orderBy('name')`
- `requests` by `email`; plain `orderBy('createdAt')`
- `tasks` by `proposalId`; plain `orderBy('createdAt')`
- `payment_links` by `clientId`
- `commissions` by one equality field (`salesRepId`, `colaboradorId`, or
  `collaboratorId` depending on caller)
- `delegation_requests`, `contacts`, `proposals`, `clients` plain list queries
  ordered by a single field

## TTL policies

Firestore TTL policies use a **timestamp** field. Expired documents are deleted
in the background; **deletion is not immediate and can take up to 24 hours**
after the timestamp passes (Google's TTL deletion SLA). Server-side validation
must therefore keep checking expiry itself; TTL is for storage hygiene, never
authorization.

| Collection group | TTL field | Written by | Retention / rationale |
|---|---|---|---|
| `api_rate_limits` | `expiresAt` (Timestamp via Admin SDK `Date`) | `back/api/_lib/security.ts` (`reserveRateWindow`) | Expires at the end of each rolling rate-limit window (up to 24 h for email recipient limits), so stale hashed bucket documents are removed automatically. Security code treats old request timestamps as expired regardless of deletion. |
| `client_logins` | `expireAt` (Timestamp via Admin SDK `Date`) | `back/handlers/client-magic-link.ts` | Mirrors the 5-minute magic-link expiry (`expiresAt` ISO string is preserved for validation and backwards compatibility). TTL deletes used/expired login records after expiry; the validate handler still enforces `used` + `expiresAt` in a transaction. Legacy documents without `expireAt` are not deleted by TTL but remain rejected after their ISO `expiresAt`. |
| `staff_passkey_challenges` | `expiresAt` (Timestamp) | `back/api/staff-passkey.ts` (`storeChallenge`) | WebAuthn challenges are single-use and valid for 5 minutes; consumed challenges are deleted transactionally, and abandoned ones are cleaned up by TTL. `consumeChallenge` still checks `expiresAt` before accepting. |

### Collections intentionally without TTL

- `used_memos` and `used_payment_txs` are **permanent replay-protection
  claims**. Deleting them would re-open replay/double-spend paths, so no TTL is
  configured.
- `staff_passkeys` are persistent credentials; only explicit user/admin action
  should remove them.
- `audit_logs`, `boveda_claim_audit`, `email_records`, invoices, proposals,
  payment links, commissions, requests, tasks, clients, and split jobs are
  business/audit records with their own lifecycle or status checks. Do not add
  TTL policies to them without an explicit retention decision (e.g.
  `invoice_split_jobs` is reconciled/terminal-state managed, and payment links
  have domain expiry checks rather than deletion).

### Configure TTL policies

TTL configuration is a project-level Firestore Admin operation (not stored in
`firebase.json`). Use either `gcloud` or the Firebase console. Run these once per
project (staging/production as applicable), replacing `<project-id>`:

```bash
gcloud firestore fields ttls update expiresAt \
  --collection-group=api_rate_limits \
  --enable-ttl \
  --project=<project-id>

gcloud firestore fields ttls update expireAt \
  --collection-group=client_logins \
  --enable-ttl \
  --project=<project-id>

gcloud firestore fields ttls update expiresAt \
  --collection-group=staff_passkey_challenges \
  --enable-ttl \
  --project=<project-id>
```

To disable a policy, re-run the same command with `--disable-ttl`. To inspect or
create policies in the console, open **Firestore Database → TTL → Create policy**,
select the collection group and timestamp field above, and enable the policy.
Field names are case-sensitive and must be Firestore timestamp fields (not ISO
strings); the code stores `client_logins.expireAt` as an Admin SDK `Date`, which
Firestore persists as a Timestamp.

## Validation and CI

Validate JSON shape, Firebase config links, and duplicate/invalid index
definitions locally or in CI:

```bash
node scripts/validate-firestore-config.mjs
# -> Firestore configuration valid: firebase.json -> 14 composite indexes, 0 field overrides
```

CI runs `node scripts/validate-firestore-config.mjs` in the `firestore-rules`
job before the emulator test step (`.github/workflows/ci.yml`), so missing
`firebase.json` wiring or an index-definition drift fails the workflow. The same
JSON shape and exact required 14-index set are also asserted by
`back/test-firestore-config.test.ts`, which runs as part of
`npm --prefix back test` (the `lint-back` job). No dependencies are required
beyond the repository checkout and Node.js.

TTL policies are project-level Firestore Admin settings and are **not** stored in
`firebase.json`; run the three `gcloud firestore fields ttls update ...` commands
above once per project (staging/production) and record that operational step in
release evidence. They cannot be verified from the repository alone.

# First Admin Bootstrap

`/api/set-admin-claim` is intentionally **not** an open bootstrap endpoint. It requires **both**:

1. `INTERNAL_API_KEY` in the `x-api-key` header, and
2. a valid Firebase ID token (`Authorization: Bearer <token>`) whose server-assigned `role` custom claim is already `admin`.

That means the very first admin has to be bootstrapped out-of-band from a trusted machine with Firebase Admin SDK credentials. Do **not** create a public/unauthenticated endpoint or weaken the two-factor check to solve this.

## Prerequisites

- Firebase Authentication user already exists (create them in Firebase Console → Authentication → Users, or via Admin SDK).
- Firebase Admin credentials available in the shell environment, using one of:
  - `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` (service-account values; keep newlines escaped as `\n` or source them from a secret manager), or
  - `GOOGLE_APPLICATION_CREDENTIALS=/absolute/path/to/service-account.json`.
- The service account needs Firebase Auth Admin permissions (e.g. Firebase Admin SDK Administrator / `firebaseauth.users.update`).
- Never commit the service account JSON or private key.

## One-time procedure

From the repository root:

```bash
# Option A: environment variables (e.g. from back/.env.local or secret manager)
set -a; source /secure/path/firebase-admin.env; set +a
node back/scripts/bootstrap-admin.mjs admin@aibora.pt

# Option B: service-account JSON file
GOOGLE_APPLICATION_CREDENTIALS=/secure/path/service-account.json \
  node back/scripts/bootstrap-admin.mjs admin@aibora.pt

# Option C: by Firebase UID (if the user's email is unavailable/ambiguous)
node back/scripts/bootstrap-admin.mjs --uid <firebase-auth-uid>
```

The script prints the updated `uid`, `email`, `role: "admin"` and previous role, then exits non-zero on any failure. It preserves any other existing custom claims and only sets `role: "admin"`.

## After bootstrap

1. The new admin must sign out and sign back in (or force-refresh their ID token, e.g. `getIdToken(true)`) so the `role=admin` claim appears in the token used by Firestore rules and API endpoints.
2. Verify access in the admin UI / Firebase console token claims.
3. For any further role changes (creating additional admins, assigning `salesRep`/`client`), use the protected endpoint with both factors:

   ```bash
   curl -X POST https://aibora-api.vercel.app/api/set-admin-claim \
     -H "Content-Type: application/json" \
     -H "x-api-key: $INTERNAL_API_KEY" \
     -H "Authorization: Bearer <current-admin-firebase-id-token>" \
     -d '{"email":"another-admin@aibora.pt","role":"admin"}'
   ```

   Role changes are limited to **3 requests/hour/IP** and every call (success/failure) is written to `audit_logs` with actor/target/IP/timestamp for review.

Rotate/remove local service-account credentials from the shell after bootstrapping. Keep the script server-side only; do not expose it through `api/` or a web route.

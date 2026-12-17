# Contributing

Follow [the local setup guide](README.md#run-locally) and use the latest patch release of Node.js 22 or later. The landing page, agent demo, and local quote demo can run without a Firebase project. For authenticated integration checks, use a separate test project or the Firebase emulator. Staff access requires a server-assigned `admin` or `salesRep` role. Staff can sign in with a Firebase password or an enrolled passkey.

Set `WEBAUTHN_ORIGIN` in `back/.env.local` to the exact frontend URL to test staff passkeys. Locally, use `http://localhost:5173` or the port Vite prints. Sign in with a staff account and start passkey setup within five minutes of signing in. Test passkeys are bound to the hostname used during enrollment.

Create a branch from `main` and name it for the change, for example `fix/invoice-checkout`. Keep each commit focused and link the related issue in the pull request. Subjects such as `fix(front): validate invoice services` match the repository's commit convention.

Run the checks for the areas you changed before opening a pull request.

```sh
npm ci
npm run lint
npm run build
npm --prefix back test
npx firebase emulators:exec --only firestore --project demo-ai-bora "npm --prefix back run test:rules"
npm run test:contracts
```

## Firebase project

The root `.firebaserc` defines `stellar-7ce04` as the repository's default deployed Firebase project. The root `firebase.json` points at `back/firestore.rules`. Run Firebase commands from the repository root and pass `--project` explicitly when working with another project.

## Stellar contracts

Use Stellar testnet for manual verification. The [contract deployment guide](docs/deploy-contracts.md) covers fresh deployments, address changes and compatibility checks.

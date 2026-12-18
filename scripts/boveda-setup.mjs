#!/usr/bin/env node
/**
 * Generate fresh Bóveda credentials:
 *  - a high-entropy user access code (never stored on-chain),
 *  - its scrypt hash + salt for the backend verifier,
 *  - a high-entropy CSPRNG voucher (the on-chain claim secret),
 *  - the sha256(voucher) hex to initialize the Bóveda contract.
 *
 * Usage: node scripts/boveda-setup.mjs
 *
 * The printed access code is shown once: deliver it to the recipient out-of-band.
 * Do not commit this output or put the access code in any env file.
 */
import { createHash, randomBytes, scryptSync } from 'node:crypto';

// Must match back/handlers/boveda-claim.ts (N/r/p and maxmem; keylen 64).
const SCRYPT_OPTIONS = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const SCRYPT_KEY_LEN = 64;
const SALT_BYTES = 16;

const accessCode = randomBytes(32).toString('base64url'); // 43 chars, 256-bit
const voucherSecret = randomBytes(32).toString('base64url'); // 43 chars, 256-bit
const salt = randomBytes(SALT_BYTES);
const scryptHash = scryptSync(accessCode, salt, SCRYPT_KEY_LEN, SCRYPT_OPTIONS);
const codeHash = createHash('sha256').update(voucherSecret, 'utf8').digest('hex');

console.log('# Bóveda setup — generated with CSPRNG. Keep this output private.');
console.log('#');
console.log('# --- One-time user access code (deliver to the recipient out-of-band) ---');
console.log(`USER_ACCESS_CODE=${accessCode}`);
console.log('#');
console.log('# --- Server-only backend env (back/.env.local or Vercel backend env) ---');
console.log(`BOVEDA_CODE_SALT=${salt.toString('hex')}`);
console.log(`BOVEDA_CODE_SCRYPT_HASH=${scryptHash.toString('hex')}`);
console.log(`BOVEDA_VOUCHER_SECRET=${voucherSecret}`);
console.log('#');
console.log('# --- Contract init code hash = sha256(UTF-8 voucher) ---');
console.log(`CODE_HASH=${codeHash}`);
console.log('# Recompute without putting the voucher in shell history:');
console.log('#   printf \'%s\' "$BOVEDA_VOUCHER_SECRET" | sha256sum');
console.log('# Initialize a fresh Bóveda instance with that hash, e.g.:');
console.log('#   stellar contract invoke --id <BOVEDA_CONTRACT_ID> --source <ADMIN_SECRET_KEY> \\');
console.log('#     --network testnet -- init --admin <ADMIN_ADDRESS> --token <TOKEN_CONTRACT_ID> \\');
console.log(`#     --code_hash ${codeHash} --amount <STROOPS>`);
console.log('#');
console.log('# Legacy vaults must be cancelled with cancel(admin) and re-initialized on a');
console.log('# fresh contract. See docs/BOVEDA_MIGRATION.md.');

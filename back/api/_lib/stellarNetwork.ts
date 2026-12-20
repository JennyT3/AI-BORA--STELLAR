import { createPrivateKey, createPublicKey } from 'node:crypto';

/**
 * Single source of truth for Stellar network selection in the backend.
 *
 * STELLAR_NETWORK must be "testnet" (default) or "mainnet". Every
 * network-sensitive URL, passphrase, asset default and contract override is
 * derived here so no production handler hardcodes testnet endpoints.
 *
 * Explicit overrides (optional) are accepted only when they are consistent with
 * STELLAR_NETWORK:
 *   STELLAR_HORIZON_URL, STELLAR_SOROBAN_RPC_URL,
 *   STELLAR_NETWORK_PASSPHRASE, STELLAR_EXPLORER_BASE, USDC_ISSUER
 * Contract IDs (USDC_CONTRACT_ID, PROPOSAL_REGISTRY_CONTRACT,
 * PAYMENT_SPLITTER_CONTRACT, AGENT_REGISTRY_CONTRACT) are validated whenever
 * they are present. Mainnet additionally requires the documented contract IDs
 * and vendor/admin keypairs via validateStellarNetworkConfig().
 *
 * Network passphrases are inlined here (not imported from stellar-sdk) so this
 * module can be safely required in a CJS Vercel bundle without triggering the
 * stellar-sdk CJS build, which depends on ESM-only packages (uint8array-extras).
 */

// Matches Networks.PUBLIC and Networks.TESTNET from @stellar/stellar-sdk.
const STELLAR_PASSPHRASES = {
  mainnet: 'Public Global Stellar Network ; September 2015',
  testnet: 'Test SDF Network ; September 2015',
} as const;
export type StellarNetwork = 'testnet' | 'mainnet';
export type StellarConfigEnv = Record<string, string | undefined>;

export function resolveStellarNetwork(value: string | undefined = process.env.STELLAR_NETWORK): StellarNetwork {
  const normalized = (value ?? '').trim().toLowerCase();
  if (!normalized || normalized === 'testnet') return 'testnet';
  if (normalized === 'mainnet') return 'mainnet';
  throw new Error(`Invalid STELLAR_NETWORK "${value}". Expected "testnet" or "mainnet".`);
}

/** Canonical Stellar USDC issuers (testnet centre.io / mainnet Circle). */
export const DEFAULT_USDC_ISSUERS = {
  testnet: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
  mainnet: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
} as const;

export const STELLAR_NETWORK_DEFAULTS = {
  testnet: {
    horizonUrl: 'https://horizon-testnet.stellar.org',
    sorobanRpcUrl: 'https://soroban-testnet.stellar.org',
    networkPassphrase: STELLAR_PASSPHRASES.testnet,
    explorerBase: 'https://stellar.expert/explorer/testnet',
    usdcIssuer: DEFAULT_USDC_ISSUERS.testnet,
  },
  mainnet: {
    horizonUrl: 'https://horizon.stellar.org',
    sorobanRpcUrl: 'https://soroban.stellar.org',
    networkPassphrase: STELLAR_PASSPHRASES.mainnet,
    explorerBase: 'https://stellar.expert/explorer/public',
    usdcIssuer: DEFAULT_USDC_ISSUERS.mainnet,
  },
} as const;

export interface StellarConfig {
  network: StellarNetwork;
  isMainnet: boolean;
  isTestnet: boolean;
  networkPassphrase: string;
  horizonUrl: string;
  sorobanRpcUrl: string;
  explorerBase: string;
  usdcIssuer: string;
  usdcContractId?: string;
  proposalRegistryContract?: string;
  paymentSplitterContract?: string;
  agentRegistryContract?: string;
}

function readEnv(env: StellarConfigEnv, key: string): string | undefined {
  const value = env[key]?.trim();
  return value ? value : undefined;
}

const MAINNET_HOSTS = new Set(['horizon.stellar.org', 'soroban.stellar.org']);
const TESTNET_HOSTS = new Set(['horizon-testnet.stellar.org', 'soroban-testnet.stellar.org']);

function resolveNetworkUrl(
  env: StellarConfigEnv,
  key: string,
  fallback: string,
  network: StellarNetwork,
): string {
  const raw = readEnv(env, key);
  if (!raw) return fallback;

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${key} must be a valid http(s) URL.`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`${key} must use http or https.`);
  }
  if (url.username || url.password) {
    throw new Error(`${key} must not contain embedded credentials.`);
  }

  const host = url.hostname.toLowerCase();
  const path = url.pathname.replace(/\/+$/, '').toLowerCase();
  const pointsToMainnet =
    MAINNET_HOSTS.has(host) || (host === 'stellar.expert' && path.startsWith('/explorer/public'));
  const pointsToTestnet =
    TESTNET_HOSTS.has(host) || (host === 'stellar.expert' && path.startsWith('/explorer/testnet'));

  if (network === 'testnet' && pointsToMainnet) {
    throw new Error(
      `${key} points to a Stellar mainnet endpoint while STELLAR_NETWORK=testnet. ` +
        'Use a testnet URL or change STELLAR_NETWORK.',
    );
  }
  if (network === 'mainnet' && pointsToTestnet) {
    throw new Error(
      `${key} points to a Stellar testnet endpoint while STELLAR_NETWORK=mainnet. ` +
        'Use a mainnet URL or change STELLAR_NETWORK.',
    );
  }

  return raw.replace(/\/+$/, '') || raw;
}

function resolvePassphrase(env: StellarConfigEnv, network: StellarNetwork): string {
  const expected = STELLAR_NETWORK_DEFAULTS[network].networkPassphrase;
  const override = readEnv(env, 'STELLAR_NETWORK_PASSPHRASE');
  if (!override) return expected;
  if (override === expected) return expected;

  const otherNetwork = network === 'testnet' ? 'mainnet' : 'testnet';
  if (override === STELLAR_NETWORK_DEFAULTS[otherNetwork].networkPassphrase) {
    throw new Error(
      `STELLAR_NETWORK_PASSPHRASE is the ${otherNetwork} passphrase while ` +
        `STELLAR_NETWORK=${network}.`,
    );
  }
  throw new Error(`STELLAR_NETWORK_PASSPHRASE must match STELLAR_NETWORK=${network}.`);
}

function resolveContractId(env: StellarConfigEnv, key: string): string | undefined {
  const value = readEnv(env, key);
  if (!value) return undefined;
  if (!/^C[A-Z2-7]{55}$/.test(value)) {
    throw new Error(`${key} must be a valid Stellar contract ID (C...).`);
  }
  return value;
}

function resolveUsdcIssuer(env: StellarConfigEnv, network: StellarNetwork): string {
  const issuer = readEnv(env, 'USDC_ISSUER') ?? DEFAULT_USDC_ISSUERS[network];
  if (!/^G[A-Z2-7]{55}$/.test(issuer)) {
    throw new Error('USDC_ISSUER must be a valid Stellar account public key (G...).');
  }
  return issuer;
}

/**
 * Resolve and validate network configuration for the current environment.
 * Throws synchronously with an operator-readable message before any network
 * call is made. Pass `{ requireMainnetReady: true }` (or use
 * validateStellarNetworkConfig) to also enforce the complete mainnet key and
 * contract set.
 */
export function resolveStellarConfig(
  env: StellarConfigEnv = process.env,
  options: { requireMainnetReady?: boolean } = {},
): StellarConfig {
  const network = resolveStellarNetwork(env.STELLAR_NETWORK);
  const defaults = STELLAR_NETWORK_DEFAULTS[network];

  const config: StellarConfig = {
    network,
    isMainnet: network === 'mainnet',
    isTestnet: network === 'testnet',
    networkPassphrase: resolvePassphrase(env, network),
    horizonUrl: resolveNetworkUrl(env, 'STELLAR_HORIZON_URL', defaults.horizonUrl, network),
    sorobanRpcUrl: resolveNetworkUrl(env, 'STELLAR_SOROBAN_RPC_URL', defaults.sorobanRpcUrl, network),
    explorerBase: resolveNetworkUrl(env, 'STELLAR_EXPLORER_BASE', defaults.explorerBase, network),
    usdcIssuer: resolveUsdcIssuer(env, network),
    usdcContractId: resolveContractId(env, 'USDC_CONTRACT_ID'),
    proposalRegistryContract: resolveContractId(env, 'PROPOSAL_REGISTRY_CONTRACT'),
    paymentSplitterContract: resolveContractId(env, 'PAYMENT_SPLITTER_CONTRACT'),
    agentRegistryContract: resolveContractId(env, 'AGENT_REGISTRY_CONTRACT'),
  };

  if (network === 'mainnet' && options.requireMainnetReady) {
    validateMainnetRequirements(env);
  }

  return config;
}

const MAINNET_REQUIRED_CONTRACTS = [
  'PROPOSAL_REGISTRY_CONTRACT',
  'PAYMENT_SPLITTER_CONTRACT',
  'USDC_CONTRACT_ID',
  'AGENT_REGISTRY_CONTRACT',
] as const;

const MAINNET_REQUIRED_KEYS = [
  'VENDOR_PUBLIC',
  'VENDOR_SECRET',
  'STELLAR_ADMIN_PUBLIC',
  'STELLAR_ADMIN_SECRET',
] as const;

function decodeStrKeyPayload(key: string): Buffer {
  const alpha = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, accum = 0;
  const bytes: number[] = [];
  for (const ch of key) {
    const v = alpha.indexOf(ch);
    if (v === -1) throw new Error(`Invalid strkey character: ${ch}`);
    accum = (accum << 5) | v;
    bits += 5;
    if (bits >= 8) { bytes.push((accum >>> (bits - 8)) & 0xff); bits -= 8; }
  }
  return Buffer.from(bytes);
}

function validateKeyPair(
  env: StellarConfigEnv,
  publicKeyName: string,
  secretKeyName: string,
): void {
  const publicKey = readEnv(env, publicKeyName)!;
  const secret = readEnv(env, secretKeyName)!;
  if (!/^G[A-Z2-7]{55}$/.test(publicKey)) {
    throw new Error(`${publicKeyName} must be a valid Stellar account public key (G...).`);
  }
  if (!/^S[A-Z2-7]{55}$/.test(secret)) {
    throw new Error(`${secretKeyName} must be a valid Stellar secret seed (S...).`);
  }
  // Cross-check: derive public key from seed using ed25519 (pure Node.js crypto).
  // Stellar strkeys: version(1) + payload(32) + crc16(2) = 35 bytes base32-decoded.
  const seed = decodeStrKeyPayload(secret).slice(1, -2);
  const pubPayload = decodeStrKeyPayload(publicKey).slice(1, -2);
  // PKCS8 DER wrapping for an Ed25519 private key seed (no JWK x-field needed).
  const pkcs8Header = Buffer.from('302e020100300506032b657004220420', 'hex');
  const privKey = createPrivateKey({ key: Buffer.concat([pkcs8Header, seed]), format: 'der', type: 'pkcs8' });
  const spki = createPublicKey(privKey).export({ type: 'spki', format: 'der' }) as Buffer;
  const derivedPub = spki.slice(-32);
  if (!derivedPub.equals(pubPayload)) {
    throw new Error(`${secretKeyName} does not match ${publicKeyName}`);
  }
}

function validateMainnetRequirements(env: StellarConfigEnv): void {
  const missing = [
    ...MAINNET_REQUIRED_CONTRACTS,
    ...MAINNET_REQUIRED_KEYS,
  ].filter((key) => !readEnv(env, key));
  if (missing.length > 0) {
    throw new Error(
      `STELLAR_NETWORK=mainnet requires ${missing.join(', ')} to be configured.`,
    );
  }
  validateKeyPair(env, 'VENDOR_PUBLIC', 'VENDOR_SECRET');
  validateKeyPair(env, 'STELLAR_ADMIN_PUBLIC', 'STELLAR_ADMIN_SECRET');
}

/**
 * Strict validation used by request handlers before performing network calls.
 * Always validates structural overrides/format; on mainnet also requires all
 * documented contract IDs and vendor/admin keypairs.
 */
export function validateStellarNetworkConfig(env: StellarConfigEnv = process.env): StellarConfig {
  return resolveStellarConfig(env, { requireMainnetReady: true });
}

// Module-level defaults keep the existing exported constant API while reading
// the validated network selection from the environment at import time.
const CONFIG = resolveStellarConfig(process.env, { requireMainnetReady: false });

export const NETWORK: StellarNetwork = CONFIG.network;
export const isMainnet = CONFIG.isMainnet;
export const isTestnet = CONFIG.isTestnet;

export const NETWORK_PASSPHRASE = CONFIG.networkPassphrase;
export const HORIZON_URL = CONFIG.horizonUrl;
export const SOROBAN_RPC_URL = CONFIG.sorobanRpcUrl;
export const EXPLORER_BASE = CONFIG.explorerBase;

export const EXPLORER_URLS = {
  transaction: (hash: string) => `${EXPLORER_BASE}/tx/${hash}`,
  account: (address: string) => `${EXPLORER_BASE}/account/${address}`,
  contract: (id: string) => `${EXPLORER_BASE}/contract/${id}`,
} as const;

export const explorerTxUrl = EXPLORER_URLS.transaction;

export const DEFAULT_USDC_ISSUER = DEFAULT_USDC_ISSUERS[NETWORK];
export const USDC_ISSUER = CONFIG.usdcIssuer;

// Friendbot only exists on testnet. The URL is exported for testnet tooling but
// callers must go through getFriendbotUrl(), which refuses mainnet.
export const FRIENDBOT_URL = 'https://friendbot.stellar.org';

export function assertTestnet(action = 'This operation'): void {
  if (isMainnet) {
    throw new Error(`${action} is only available on Stellar testnet (STELLAR_NETWORK=mainnet).`);
  }
}

export function getFriendbotUrl(address?: string): string {
  assertTestnet('Friendbot funding');
  return address ? `${FRIENDBOT_URL}?addr=${encodeURIComponent(address)}` : FRIENDBOT_URL;
}

/** Fetch Friendbot for a public key. Throws before making a network call on mainnet. */
export async function fundWithFriendbot(address: string): Promise<Response> {
  return fetch(getFriendbotUrl(address));
}

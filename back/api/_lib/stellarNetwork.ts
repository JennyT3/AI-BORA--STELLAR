import { Networks } from '@stellar/stellar-sdk';

/**
 * Single source of truth for Stellar network selection in the backend.
 *
 * STELLAR_NETWORK must be "testnet" (default) or "mainnet". Every
 * network-sensitive URL, passphrase and asset default is derived here so no
 * production handler hardcodes testnet endpoints.
 */
export type StellarNetwork = 'testnet' | 'mainnet';

export function resolveStellarNetwork(value: string | undefined = process.env.STELLAR_NETWORK): StellarNetwork {
  const normalized = (value ?? '').trim().toLowerCase();
  if (!normalized || normalized === 'testnet') return 'testnet';
  if (normalized === 'mainnet') return 'mainnet';
  throw new Error(`Invalid STELLAR_NETWORK "${value}". Expected "testnet" or "mainnet".`);
}

export const NETWORK: StellarNetwork = resolveStellarNetwork();
export const isMainnet = NETWORK === 'mainnet';
export const isTestnet = !isMainnet;

export const NETWORK_PASSPHRASE = isMainnet ? Networks.PUBLIC : Networks.TESTNET;
export const HORIZON_URL = isMainnet
  ? 'https://horizon.stellar.org'
  : 'https://horizon-testnet.stellar.org';
export const SOROBAN_RPC_URL = isMainnet
  ? 'https://soroban.stellar.org'
  : 'https://soroban-testnet.stellar.org';
export const EXPLORER_BASE = isMainnet
  ? 'https://stellar.expert/explorer/public'
  : 'https://stellar.expert/explorer/testnet';

export const EXPLORER_URLS = {
  transaction: (hash: string) => `${EXPLORER_BASE}/tx/${hash}`,
  account: (address: string) => `${EXPLORER_BASE}/account/${address}`,
  contract: (id: string) => `${EXPLORER_BASE}/contract/${id}`,
} as const;

export const explorerTxUrl = EXPLORER_URLS.transaction;

/** Canonical Stellar USDC issuers (testnet centre.io / mainnet Circle). */
export const DEFAULT_USDC_ISSUERS = {
  testnet: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
  mainnet: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
} as const;

export const DEFAULT_USDC_ISSUER = DEFAULT_USDC_ISSUERS[NETWORK];
export const USDC_ISSUER = process.env.USDC_ISSUER?.trim() || DEFAULT_USDC_ISSUER;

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

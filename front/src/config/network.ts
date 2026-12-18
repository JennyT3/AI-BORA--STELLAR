/**
 * Single source of truth for Stellar network selection in the frontend.
 *
 * Driven by VITE_STELLAR_NETWORK at build time, falling back to the
 * STELLAR_NETWORK build define (vite.config.ts), then "testnet".
 */
export type StellarNetwork = 'testnet' | 'mainnet';

const envNetwork = (import.meta.env.VITE_STELLAR_NETWORK as string | undefined)?.trim();
const buildNetwork = (typeof __STELLAR_NETWORK__ !== 'undefined' ? __STELLAR_NETWORK__ : undefined)?.trim();
const rawNetwork = (envNetwork || buildNetwork || 'testnet').toLowerCase();

if (rawNetwork !== 'testnet' && rawNetwork !== 'mainnet') {
  throw new Error(`Invalid STELLAR_NETWORK "${rawNetwork}". Expected "testnet" or "mainnet".`);
}

export const network: StellarNetwork = rawNetwork;
export const isMainnet = network === 'mainnet';
export const isTestnet = network === 'testnet';
export const networkLabel = isMainnet ? 'Stellar Mainnet' : 'Stellar Testnet';

export const HORIZON_URL = isMainnet
  ? 'https://horizon.stellar.org'
  : 'https://horizon-testnet.stellar.org';
export const SOROBAN_RPC_URL = isMainnet
  ? 'https://soroban.stellar.org'
  : 'https://soroban-testnet.stellar.org';
export const NETWORK_PASSPHRASE = isMainnet
  ? 'Public Global Stellar Network ; September 2015'
  : 'Test SDF Network ; September 2015';
export const EXPLORER_BASE = isMainnet
  ? 'https://stellar.expert/explorer/public'
  : 'https://stellar.expert/explorer/testnet';

export const EXPLORER_URLS = {
  transaction: (hash: string) => `${EXPLORER_BASE}/tx/${hash}`,
  account: (address: string) => `${EXPLORER_BASE}/account/${address}`,
  contract: (id: string) => `${EXPLORER_BASE}/contract/${id}`,
} as const;

/** Canonical Stellar USDC issuers (testnet centre.io / mainnet Circle). */
export const DEFAULT_USDC_ISSUERS = {
  testnet: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
  mainnet: 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN',
} as const;

export const DEFAULT_USDC_ISSUER = DEFAULT_USDC_ISSUERS[network];

// Friendbot only exists on testnet. Use getFriendbotUrl(), which throws on
// mainnet, instead of calling this URL directly.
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

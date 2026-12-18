export const SOROBAN_CONFIG = {
  RPC_URL: 'https://soroban-testnet.stellar.org',
  NETWORK_PASSPHRASE: 'Test SDF Network ; September 2015',
} as const;

const TESTNET_DEFAULTS = {
  PROPOSAL_REGISTRY: 'CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5',
  AGENT_REGISTRY:    'CCXDYLNIWJJB7VNTUWBWJOH26LUZOXKE24JWOPE7Y2E3MOTX2TC66T7M',
  PAYMENT_SPLITTER:  'CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P',
} as const;

export const CONTRACT_IDS = {
  PROPOSAL_REGISTRY: (import.meta.env.VITE_PROPOSAL_REGISTRY_CONTRACT as string) || TESTNET_DEFAULTS.PROPOSAL_REGISTRY,
  AGENT_REGISTRY:    (import.meta.env.VITE_AGENT_REGISTRY_CONTRACT    as string) || TESTNET_DEFAULTS.AGENT_REGISTRY,
  PAYMENT_SPLITTER:  (import.meta.env.VITE_PAYMENT_SPLITTER_CONTRACT   as string) || TESTNET_DEFAULTS.PAYMENT_SPLITTER,
} as const;

export const EXPLORER_URLS = {
  transaction: (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`,
  account: (address: string) => `https://stellar.expert/explorer/testnet/account/${address}`,
  contract: (id: string) => `https://stellar.expert/explorer/testnet/contract/${id}`,
} as const;

export const USDC_ASSET = {
  code: 'USDC',
  issuer: (import.meta.env.VITE_USDC_ISSUER as string) || 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
  decimals: 7,
} as const;

export const AGENT_SERVICES = {
  MARKETING_ANALYSIS: 'MarketingAnalysis',
  SALES_SCRIPT: 'SalesScript',
  CONTRACT_DRAFT: 'ContractDraft',
  CUSTOM: 'Custom',
} as const;

export type AgentServiceType = typeof AGENT_SERVICES[keyof typeof AGENT_SERVICES];

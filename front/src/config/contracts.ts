import {
  DEFAULT_USDC_ISSUER,
  EXPLORER_URLS,
  NETWORK_PASSPHRASE,
  SOROBAN_RPC_URL,
  isMainnet,
} from './network';

export const SOROBAN_CONFIG = {
  RPC_URL: SOROBAN_RPC_URL,
  NETWORK_PASSPHRASE,
} as const;

const TESTNET_DEFAULTS = {
  PROPOSAL_REGISTRY: 'CBUTZRV7YSJAYQTVSP3NSEDW3URRVCH3WDJQOXYASYQRNZFSLSIGROU5',
  AGENT_REGISTRY:    'CCXDYLNIWJJB7VNTUWBWJOH26LUZOXKE24JWOPE7Y2E3MOTX2TC66T7M',
  PAYMENT_SPLITTER:  'CCP4JPWI33BC2XCDOLEDOIURMP7NPBY7I532H4N56ZDBCXX3A6BZNZ3P',
} as const;

function configuredValue(value: string | undefined): string {
  const trimmed = value?.trim();
  return trimmed && !trimmed.startsWith('YOUR_') ? trimmed : '';
}

function contractId(value: string | undefined, envName: string, testnetDefault: string): string {
  const configured = configuredValue(value);
  if (isMainnet) {
    if (!configured) {
      throw new Error(
        `${envName} is required when STELLAR_NETWORK=mainnet. ` +
        'Set the deployed mainnet contract ID before building the frontend.',
      );
    }
    if (!/^C[A-Z2-7]{55}$/.test(configured)) {
      throw new Error(`${envName} must be a valid Stellar contract ID (C…): received "${configured}".`);
    }
    return configured;
  }
  return configured || testnetDefault;
}

export const CONTRACT_IDS = {
  PROPOSAL_REGISTRY: contractId(
    import.meta.env.VITE_PROPOSAL_REGISTRY_CONTRACT as string | undefined,
    'VITE_PROPOSAL_REGISTRY_CONTRACT',
    TESTNET_DEFAULTS.PROPOSAL_REGISTRY,
  ),
  AGENT_REGISTRY: contractId(
    import.meta.env.VITE_AGENT_REGISTRY_CONTRACT as string | undefined,
    'VITE_AGENT_REGISTRY_CONTRACT',
    TESTNET_DEFAULTS.AGENT_REGISTRY,
  ),
  PAYMENT_SPLITTER: contractId(
    import.meta.env.VITE_PAYMENT_SPLITTER_CONTRACT as string | undefined,
    'VITE_PAYMENT_SPLITTER_CONTRACT',
    TESTNET_DEFAULTS.PAYMENT_SPLITTER,
  ),
} as const;

export { EXPLORER_URLS };

export const USDC_ASSET = {
  code: 'USDC',
  issuer: configuredValue(import.meta.env.VITE_USDC_ISSUER as string | undefined) || DEFAULT_USDC_ISSUER,
  decimals: 7,
} as const;

export const AGENT_SERVICES = {
  MARKETING_ANALYSIS: 'MarketingAnalysis',
  SALES_SCRIPT: 'SalesScript',
  CONTRACT_DRAFT: 'ContractDraft',
  CUSTOM: 'Custom',
} as const;

export type AgentServiceType = typeof AGENT_SERVICES[keyof typeof AGENT_SERVICES];

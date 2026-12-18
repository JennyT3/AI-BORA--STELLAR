// Bóveda AI BORA — Soroban contract selected by the active Stellar network.
import {
  EXPLORER_BASE,
  HORIZON_URL,
  NETWORK_PASSPHRASE,
  SOROBAN_RPC_URL,
  isMainnet,
  networkLabel,
} from './network';

const TESTNET_BOVEDA_CONTRACT = 'CCQPCPWS2QY33QC62XFLIX66ZB24SYG6CQZGDRGDOMNDLRPSBSQOWWKV';
const configured = (import.meta.env.VITE_BOVEDA_CONTRACT as string | undefined)?.trim();
const override = configured && !configured.startsWith('YOUR_') ? configured : '';

if (isMainnet) {
  if (!override) {
    throw new Error(
      'VITE_BOVEDA_CONTRACT is required when STELLAR_NETWORK=mainnet. ' +
      'Set the deployed mainnet Bóveda contract ID before building the frontend.',
    );
  }
  if (!/^C[A-Z2-7]{55}$/.test(override)) {
    throw new Error(`VITE_BOVEDA_CONTRACT must be a valid Stellar contract ID (C…): received "${override}".`);
  }
}

export const BOVEDA = {
  contractId: override || TESTNET_BOVEDA_CONTRACT,
  rpcUrl: SOROBAN_RPC_URL,
  horizonUrl: HORIZON_URL,
  networkPassphrase: NETWORK_PASSPHRASE,
  explorer: EXPLORER_BASE,
  networkLabel,
  albedoNetwork: isMainnet ? 'public' as const : 'testnet' as const,
} as const;

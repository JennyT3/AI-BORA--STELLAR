import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const MAINNET_CONTRACT_ENVS = [
  'VITE_PROPOSAL_REGISTRY_CONTRACT',
  'VITE_AGENT_REGISTRY_CONTRACT',
  'VITE_PAYMENT_SPLITTER_CONTRACT',
  'VITE_BOVEDA_CONTRACT',
] as const;

export default defineConfig(({ mode }) => {
  const loadedEnv = loadEnv(mode, process.cwd(), '');
  const readEnv = (key: string) => (process.env[key] ?? loadedEnv[key] ?? '').trim();
  const network = (
    readEnv('VITE_STELLAR_NETWORK') ||
    readEnv('STELLAR_NETWORK') ||
    'testnet'
  ).toLowerCase();

  if (network !== 'testnet' && network !== 'mainnet') {
    throw new Error(`Invalid STELLAR_NETWORK "${network}". Expected "testnet" or "mainnet".`);
  }
  if (network === 'mainnet') {
    for (const key of MAINNET_CONTRACT_ENVS) {
      const value = readEnv(key);
      if (!value || value.startsWith('YOUR_')) {
        throw new Error(
          `${key} is required when VITE_STELLAR_NETWORK=mainnet. ` +
          'Set the deployed mainnet contract IDs before building the frontend.',
        );
      }
      if (!/^C[A-Z2-7]{55}$/.test(value)) {
        throw new Error(`${key} must be a valid Stellar contract ID (C…): received "${value}".`);
      }
    }
  }

  return {
    plugins: [react(), tailwindcss()],
    define: {
      __STELLAR_NETWORK__: JSON.stringify(readEnv('STELLAR_NETWORK') || 'testnet'),
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('/node_modules/@stellar/') ||
                id.includes('/node_modules/stellar-base/')) return 'stellar';
            if (id.includes('/node_modules/firebase/') ||
                id.includes('/node_modules/@firebase/')) return 'firebase';
            if (id.includes('/node_modules/react-dom/') ||
                id.includes('/node_modules/react/') ||
                id.includes('/node_modules/scheduler/')) return 'react';
            if (id.includes('/node_modules/lucide-react/')) return 'icons';
            if (id.includes('/node_modules/motion/')) return 'motion';
          },
        },
      },
    },
    server: {
      proxy: {
        '/api': {
          target: `http://127.0.0.1:${process.env.BACKEND_PORT || '3001'}`,
          changeOrigin: true,
        },
      },
    },
  };
});

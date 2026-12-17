import { useState, useEffect } from 'react';
import * as FreighterApi from '@stellar/freighter-api';

interface FreighterState {
  installed: boolean;
  connected: boolean;
  publicKey: string | null;
  error: string | null;
  loading: boolean;
}

/**
 * Hook to detect and interact with Freighter wallet extension.
 * Async detection prevents silent failures when extension is missing.
 */
export function useFreighter(): FreighterState & {
  requestAccess: () => Promise<string | null>;
  signTransaction: (xdr: string, networkPassphrase: string) => Promise<string | null>;
} {
  const [state, setState] = useState<FreighterState>({
    installed: false,
    connected: false,
    publicKey: null,
    error: null,
    loading: true,
  });

  useEffect(() => {
    const detectFreighter = async () => {
      // Extension injects window.freighter — if absent, it's not installed.
      const extensionPresent = typeof window !== 'undefined' && 'freighter' in window;
      if (!extensionPresent) {
        setState((prev) => ({ ...prev, installed: false, connected: false, loading: false }));
        return;
      }

      try {
        const connResult = await FreighterApi.isConnected();
        const isConnected = typeof connResult === 'object' ? (connResult as any).isConnected : connResult;
        setState((prev) => ({ ...prev, installed: true, connected: !!isConnected, loading: false }));

        if (isConnected) {
          const addrResult = await (FreighterApi as any).getAddress?.() ?? await (FreighterApi as any).getPublicKey?.();
          const publicKey = typeof addrResult === 'object' ? addrResult.address ?? addrResult : addrResult;
          setState((prev) => ({ ...prev, publicKey: publicKey ?? null }));
        }
      } catch {
        setState((prev) => ({
          ...prev,
          installed: false,
          connected: false,
          loading: false,
          error: 'Freighter not detected. Please install the extension.',
        }));
      }
    };

    detectFreighter();
  }, []);

  const requestAccess = async (): Promise<string | null> => {
    try {
      setState((prev) => ({ ...prev, loading: true, error: null }));
      const result = await FreighterApi.requestAccess();
      const publicKey = typeof result === 'object' ? (result as any).address ?? result : result;
      setState((prev) => ({ ...prev, connected: true, publicKey: publicKey ?? null, loading: false }));
      return publicKey ?? null;
    } catch (err: any) {
      const message = err?.message || 'Failed to connect to Freighter';
      setState((prev) => ({ ...prev, error: message, loading: false }));
      return null;
    }
  };

  const signTransaction = async (
    xdr: string,
    networkPassphrase: string
  ): Promise<string | null> => {
    try {
      setState((prev) => ({ ...prev, loading: true, error: null }));
      const result = await FreighterApi.signTransaction(xdr, { networkPassphrase });
      const signedXdr = typeof result === 'object' ? (result as any).signedTxXdr ?? result : result;
      setState((prev) => ({ ...prev, loading: false }));
      return signedXdr ?? null;
    } catch (err: any) {
      const message = err?.message || 'Failed to sign transaction';
      setState((prev) => ({ ...prev, error: message, loading: false }));
      return null;
    }
  };

  return {
    ...state,
    requestAccess,
    signTransaction,
  };
}

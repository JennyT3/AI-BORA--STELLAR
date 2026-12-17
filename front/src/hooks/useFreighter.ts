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
    let active = true;
    const detectFreighter = async () => {
      try {
        const detection = await FreighterApi.isConnected();
        const installed = detection.isConnected && !detection.error;
        let publicKey: string | null = null;
        if (installed) {
          const access = await FreighterApi.getAddress();
          if (!access.error && access.address) publicKey = access.address;
        }
        if (active) setState({ installed, publicKey, connected: Boolean(publicKey), loading: false, error: null });
      } catch {
        if (active) setState({ installed: false, connected: false, publicKey: null, loading: false, error: null });
      }
    };

    void detectFreighter();
    return () => { active = false; };
  }, []);

  const requestAccess = async (): Promise<string | null> => {
    try {
      setState((prev) => ({ ...prev, loading: true, error: null }));
      const result = await FreighterApi.requestAccess();
      if (result.error || !result.address) throw new Error(result.error?.message || 'Freighter access was declined');
      setState((prev) => ({ ...prev, connected: true, publicKey: result.address, loading: false }));
      return result.address;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to connect to Freighter';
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
      const result = await FreighterApi.signTransaction(xdr, { networkPassphrase, address: state.publicKey ?? undefined });
      if (result.error || !result.signedTxXdr) throw new Error(result.error?.message || 'Freighter did not return a signature');
      setState((prev) => ({ ...prev, loading: false }));
      return result.signedTxXdr;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to sign transaction';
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

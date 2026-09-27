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

  // Detect Freighter on mount
  useEffect(() => {
    const detectFreighter = async () => {
      try {
        const isConnected = await FreighterApi.isConnected();
        setState((prev) => ({
          ...prev,
          installed: true,
          connected: isConnected,
          loading: false,
        }));

        // If already connected, get public key
        if (isConnected) {
          const publicKey = await FreighterApi.getPublicKey();
          setState((prev) => ({ ...prev, publicKey }));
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
      const publicKey = await FreighterApi.requestAccess();
      setState((prev) => ({
        ...prev,
        connected: true,
        publicKey,
        loading: false,
      }));
      return publicKey;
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
      const signedXdr = await FreighterApi.signTransaction(xdr, {
        networkPassphrase,
      });
      setState((prev) => ({ ...prev, loading: false }));
      return signedXdr;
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

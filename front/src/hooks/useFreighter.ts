import { useCallback, useEffect, useRef, useState } from 'react';
import * as FreighterApi from '@stellar/freighter-api';
import {
  HORIZON_URL,
  NETWORK_PASSPHRASE,
  network as expectedNetwork,
  networkLabel as expectedNetworkLabel,
  type StellarNetwork,
} from '../config/network';

export interface FreighterState {
  installed: boolean;
  connected: boolean;
  publicKey: string | null;
  error: string | null;
  loading: boolean;
  expectedNetwork: StellarNetwork;
  expectedNetworkLabel: string;
  expectedNetworkPassphrase: string;
  actualNetwork: string | null;
  actualNetworkLabel: string | null;
  actualNetworkPassphrase: string | null;
  actualNetworkUrl: string | null;
  actualSorobanRpcUrl: string | null;
  networkMatches: boolean | null;
  networkMismatchMessage: string | null;
  networkError: string | null;
  balance: string | null;
  balanceLoading: boolean;
  balanceError: string | null;
  balanceUnavailable: boolean;
}

export interface UseFreighterResult extends FreighterState {
  requestAccess: () => Promise<string | null>;
  signTransaction: (xdr: string, networkPassphrase: string) => Promise<string | null>;
  disconnect: () => void;
  refreshBalance: () => Promise<void>;
}

type InternalFreighterState = Omit<FreighterState, 'balanceUnavailable'>;

const KNOWN_NETWORK_LABELS: Record<string, string> = {
  'Test SDF Network ; September 2015': 'Stellar Testnet',
  'Public Global Stellar Network ; September 2015': 'Stellar Mainnet',
};

function actualNetworkLabelFor(
  network: string | null | undefined,
  passphrase: string | null | undefined,
): string | null {
  if (passphrase && KNOWN_NETWORK_LABELS[passphrase]) return KNOWN_NETWORK_LABELS[passphrase];
  const normalized = (network ?? '').toUpperCase();
  if (normalized === 'TESTNET') return 'Stellar Testnet';
  if (normalized === 'PUBLIC' || normalized === 'MAINNET') return 'Stellar Mainnet';
  return network || passphrase || null;
}

const EMPTY_NETWORK_STATE: Pick<
  InternalFreighterState,
  | 'actualNetwork'
  | 'actualNetworkLabel'
  | 'actualNetworkPassphrase'
  | 'actualNetworkUrl'
  | 'actualSorobanRpcUrl'
  | 'networkMatches'
  | 'networkMismatchMessage'
  | 'networkError'
> = {
  actualNetwork: null,
  actualNetworkLabel: null,
  actualNetworkPassphrase: null,
  actualNetworkUrl: null,
  actualSorobanRpcUrl: null,
  networkMatches: null,
  networkMismatchMessage: null,
  networkError: null,
};

const INITIAL_STATE: InternalFreighterState = {
  installed: false,
  connected: false,
  publicKey: null,
  error: null,
  loading: true,
  expectedNetwork,
  expectedNetworkLabel,
  expectedNetworkPassphrase: NETWORK_PASSPHRASE,
  ...EMPTY_NETWORK_STATE,
  balance: null,
  balanceLoading: false,
  balanceError: null,
};

/**
 * Hook to detect and interact with the Freighter wallet extension.
 *
 * State is cleared locally on disconnect (no page reload), account/network
 * changes are re-read when the tab regains focus/visibility (no polling loop),
 * the active Freighter network is compared with the configured Stellar network,
 * and the native XLM balance is loaded from the active network's Horizon API.
 */
export function useFreighter(): UseFreighterResult {
  const [state, setState] = useState<InternalFreighterState>(() => ({ ...INITIAL_STATE }));

  const mountedRef = useRef(true);
  const publicKeyRef = useRef<string | null>(null);
  const manualDisconnectRef = useRef(false);
  const sessionRef = useRef(0);
  const balanceSeqRef = useRef(0);
  const balanceAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      balanceAbortRef.current?.abort();
      balanceAbortRef.current = null;
    };
  }, []);

  const loadNetwork = useCallback(async (address: string, session: number) => {
    try {
      const details = await FreighterApi.getNetworkDetails();
      if (
        !mountedRef.current ||
        session !== sessionRef.current ||
        publicKeyRef.current !== address
      ) {
        return;
      }

      const actualNetwork = details.network || null;
      const actualPassphrase = details.networkPassphrase || null;
      const actualLabel = actualNetworkLabelFor(actualNetwork, actualPassphrase);

      if (details.error) {
        setState(prev => (prev.publicKey === address ? {
          ...prev,
          actualNetwork,
          actualNetworkLabel: actualLabel,
          actualNetworkPassphrase: actualPassphrase,
          actualNetworkUrl: details.networkUrl || null,
          actualSorobanRpcUrl: details.sorobanRpcUrl || null,
          networkMatches: null,
          networkMismatchMessage: null,
          networkError: details.error?.message || 'Could not read the active network from Freighter.',
        } : prev));
        return;
      }

      const matches = actualPassphrase === null ? null : actualPassphrase === NETWORK_PASSPHRASE;
      let mismatchMessage: string | null = null;
      if (matches === false) {
        mismatchMessage = `Freighter is on ${actualLabel || 'an unsupported network'}, but this app requires ${expectedNetworkLabel}. Switch Freighter to ${expectedNetworkLabel} and try again.`;
      } else if (matches === null) {
        mismatchMessage = `Could not verify Freighter's network. Open Freighter and select ${expectedNetworkLabel}.`;
      }

      setState(prev => (prev.publicKey === address ? {
        ...prev,
        actualNetwork,
        actualNetworkLabel: actualLabel,
        actualNetworkPassphrase: actualPassphrase,
        actualNetworkUrl: details.networkUrl || null,
        actualSorobanRpcUrl: details.sorobanRpcUrl || null,
        networkMatches: matches,
        networkMismatchMessage: mismatchMessage,
        networkError: matches === null ? mismatchMessage : null,
      } : prev));
    } catch (error) {
      if (
        !mountedRef.current ||
        session !== sessionRef.current ||
        publicKeyRef.current !== address
      ) {
        return;
      }
      const message = error instanceof Error
        ? error.message
        : 'Could not read the active network from Freighter.';
      setState(prev => (prev.publicKey === address ? {
        ...prev,
        ...EMPTY_NETWORK_STATE,
        networkError: message,
      } : prev));
    }
  }, []);

  const loadBalance = useCallback(async (address: string, session: number) => {
    const seq = ++balanceSeqRef.current;
    balanceAbortRef.current?.abort();
    const controller = new AbortController();
    balanceAbortRef.current = controller;

    try {
      const response = await fetch(
        `${HORIZON_URL}/accounts/${encodeURIComponent(address)}`,
        {
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        },
      );
      if (
        !mountedRef.current ||
        session !== sessionRef.current ||
        seq !== balanceSeqRef.current ||
        publicKeyRef.current !== address
      ) {
        return;
      }

      if (response.status === 404) {
        setState(prev => (prev.publicKey === address ? {
          ...prev,
          balance: null,
          balanceLoading: false,
          balanceError: `Account not funded on ${expectedNetworkLabel}`,
        } : prev));
        return;
      }
      if (!response.ok) {
        throw new Error(`Horizon returned HTTP ${response.status}`);
      }

      const payload: unknown = await response.json();
      if (
        !mountedRef.current ||
        session !== sessionRef.current ||
        seq !== balanceSeqRef.current ||
        publicKeyRef.current !== address
      ) {
        return;
      }

      const record = payload && typeof payload === 'object'
        ? payload as { balances?: unknown }
        : null;
      const balances = Array.isArray(record?.balances)
        ? record.balances as Array<Record<string, unknown>>
        : [];
      const native = balances.find(entry => entry && entry.asset_type === 'native');
      const balance = native?.balance;
      if (typeof balance !== 'string') {
        throw new Error('Native XLM balance was not included in the Horizon response.');
      }

      setState(prev => (prev.publicKey === address ? {
        ...prev,
        balance,
        balanceLoading: false,
        balanceError: null,
      } : prev));
    } catch (error) {
      if (
        controller.signal.aborted ||
        !mountedRef.current ||
        session !== sessionRef.current ||
        seq !== balanceSeqRef.current ||
        publicKeyRef.current !== address
      ) {
        return;
      }
      const detail = error instanceof Error ? error.message : '';
      setState(prev => (prev.publicKey === address ? {
        ...prev,
        balance: null,
        balanceLoading: false,
        balanceError: detail ? `Could not load balance: ${detail}` : 'Could not load balance',
      } : prev));
    } finally {
      if (balanceAbortRef.current === controller) balanceAbortRef.current = null;
    }
  }, []);

  const beginSession = useCallback((address: string) => {
    publicKeyRef.current = address;
    manualDisconnectRef.current = false;
    const session = ++sessionRef.current;
    balanceSeqRef.current += 1;
    balanceAbortRef.current?.abort();
    balanceAbortRef.current = null;

    setState(prev => {
      const sameAddress = prev.publicKey === address;
      return {
        ...prev,
        installed: true,
        connected: true,
        publicKey: address,
        loading: false,
        error: null,
        balance: sameAddress ? prev.balance : null,
        balanceLoading: true,
        balanceError: null,
        ...(sameAddress ? {} : EMPTY_NETWORK_STATE),
      };
    });

    void loadNetwork(address, session);
    void loadBalance(address, session);
  }, [loadNetwork, loadBalance]);

  const disconnect = useCallback(() => {
    manualDisconnectRef.current = true;
    sessionRef.current += 1;
    balanceSeqRef.current += 1;
    balanceAbortRef.current?.abort();
    balanceAbortRef.current = null;
    publicKeyRef.current = null;
    setState(prev => ({
      ...prev,
      connected: false,
      publicKey: null,
      error: null,
      loading: false,
      ...EMPTY_NETWORK_STATE,
      balance: null,
      balanceLoading: false,
      balanceError: null,
    }));
  }, []);

  const requestAccess = useCallback(async (): Promise<string | null> => {
    try {
      setState(prev => ({ ...prev, loading: true, error: null }));
      const result = await FreighterApi.requestAccess();
      if (result.error || !result.address) {
        throw new Error(result.error?.message || 'Freighter access was declined');
      }
      if (!mountedRef.current) return null;
      beginSession(result.address);
      return result.address;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to connect to Freighter';
      if (mountedRef.current) {
        setState(prev => ({ ...prev, error: message, loading: false }));
      }
      return null;
    }
  }, [beginSession]);

  const refreshBalance = useCallback(async (): Promise<void> => {
    const address = publicKeyRef.current;
    if (!address) return;
    setState(prev => (prev.publicKey === address ? {
      ...prev,
      balanceLoading: true,
      balanceError: null,
    } : prev));
    await loadBalance(address, sessionRef.current);
  }, [loadBalance]);

  const signTransaction = useCallback(async (
    xdr: string,
    networkPassphrase: string,
  ): Promise<string | null> => {
    try {
      setState(prev => ({ ...prev, loading: true, error: null }));
      const result = await FreighterApi.signTransaction(xdr, {
        networkPassphrase,
        address: publicKeyRef.current ?? undefined,
      });
      if (result.error || !result.signedTxXdr) {
        throw new Error(result.error?.message || 'Freighter did not return a signature');
      }
      if (mountedRef.current) setState(prev => ({ ...prev, loading: false }));
      return result.signedTxXdr;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to sign transaction';
      if (mountedRef.current) {
        setState(prev => ({ ...prev, error: message, loading: false }));
      }
      return null;
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    const detectFreighter = async () => {
      try {
        const detection = await FreighterApi.isConnected();
        if (cancelled) return;
        const installed = Boolean(detection.isConnected && !detection.error);
        if (!installed) {
          setState(prev => ({
            ...prev,
            installed: false,
            connected: false,
            publicKey: null,
            error: null,
            loading: false,
            ...EMPTY_NETWORK_STATE,
            balance: null,
            balanceLoading: false,
            balanceError: null,
          }));
          return;
        }

        try {
          const access = await FreighterApi.getAddress();
          if (cancelled) return;
          if (!access.error && access.address) {
            beginSession(access.address);
          } else {
            setState(prev => ({
              ...prev,
              installed: true,
              connected: false,
              publicKey: null,
              error: null,
              loading: false,
              ...EMPTY_NETWORK_STATE,
              balance: null,
              balanceLoading: false,
              balanceError: null,
            }));
          }
        } catch {
          if (!cancelled) {
            setState(prev => ({
              ...prev,
              installed: true,
              connected: false,
              publicKey: null,
              error: null,
              loading: false,
              ...EMPTY_NETWORK_STATE,
              balance: null,
              balanceLoading: false,
              balanceError: null,
            }));
          }
        }
      } catch {
        if (!cancelled) {
          setState(prev => ({
            ...prev,
            installed: false,
            connected: false,
            publicKey: null,
            error: null,
            loading: false,
            ...EMPTY_NETWORK_STATE,
            balance: null,
            balanceLoading: false,
            balanceError: null,
          }));
        }
      }
    };

    void detectFreighter();
    return () => { cancelled = true; };
  }, [beginSession]);

  useEffect(() => {
    if (!state.installed) return;
    let disposed = false;
    let lastRefresh = 0;

    const refreshFromFreighter = async () => {
      if (manualDisconnectRef.current || disposed) return;
      const now = Date.now();
      if (now - lastRefresh < 750) return;
      lastRefresh = now;

      try {
        const access = await FreighterApi.getAddress();
        if (disposed || manualDisconnectRef.current) return;

        if (access.error || !access.address) {
          // The extension account became unavailable/locked or access was revoked.
          if (publicKeyRef.current) {
            sessionRef.current += 1;
            balanceSeqRef.current += 1;
            balanceAbortRef.current?.abort();
            balanceAbortRef.current = null;
            publicKeyRef.current = null;
            setState(prev => (prev.connected ? {
              ...prev,
              connected: false,
              publicKey: null,
              loading: false,
              error: null,
              ...EMPTY_NETWORK_STATE,
              balance: null,
              balanceLoading: false,
              balanceError: null,
            } : prev));
          }
          return;
        }

        beginSession(access.address);
      } catch {
        // Transient focus refresh failure; explicit connect/sign actions surface errors.
      }
    };

    const onFocus = () => { void refreshFromFreighter(); };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void refreshFromFreighter();
    };

    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      disposed = true;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [state.installed, beginSession]);

  const balanceUnavailable = state.connected && !state.balanceLoading && state.balance === null;

  return {
    ...state,
    balanceUnavailable,
    requestAccess,
    signTransaction,
    disconnect,
    refreshBalance,
  };
}

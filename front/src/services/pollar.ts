import { useSyncExternalStore } from 'react';
import { PollarClient, type AuthState } from '@pollar/core';

const POLLAR_PUBLIC_KEY = import.meta.env.VITE_POLLAR_PUBLIC_KEY as string | undefined;

export const pollarConfigured = !!POLLAR_PUBLIC_KEY;

export const pollarClient: PollarClient | null = POLLAR_PUBLIC_KEY
  ? new PollarClient({ apiKey: POLLAR_PUBLIC_KEY })
  : null;

// Cache the auth state to prevent infinite loops in useSyncExternalStore
// (Pollar SDK returns a new object on each getAuthState() call)
let cachedAuthState: AuthState = { step: 'idle' } as AuthState;

export function usePollarAuth(): AuthState {
  return useSyncExternalStore(
    (onChange) => {
      if (!pollarClient) return () => {};
      // Update cache and notify subscriber when auth state changes
      return pollarClient.onAuthStateChange((newState) => {
        cachedAuthState = newState;
        onChange();
      });
    },
    () => cachedAuthState,
    () => cachedAuthState, // Use cached value for server-side rendering too
  );
}

/// <reference types="vite/client" />

declare const __STELLAR_NETWORK__: string | undefined;

interface ImportMetaEnv {
  readonly VITE_STELLAR_NETWORK?: string;
}

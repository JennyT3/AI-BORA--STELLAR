import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Buffer } from 'buffer';
// @stellar/stellar-sdk uses the Node Buffer global (e.g. memo hashes).
if (!(globalThis as any).Buffer) (globalThis as any).Buffer = Buffer;

import App from './App.tsx';
import './index.css';
import './styles/brand.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

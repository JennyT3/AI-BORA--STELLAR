import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Split large vendor libraries into their own long-cacheable chunks instead of
// one multi-megabyte bundle (see the "chunks larger than 500 kB" build warning).
const VENDOR_CHUNKS: Record<string, string[]> = {
  firebase: ['firebase', '@firebase'],
  stellar: ['@stellar', '@pollar'],
  pdf: ['jspdf', 'jspdf-autotable', 'html2canvas', 'dompurify'],
  xlsx: ['xlsx'],
  react: ['react', 'react-dom', 'scheduler', 'wouter'],
  motion: ['framer-motion', 'motion-dom', 'motion-utils'],
};

function vendorChunk(id: string): string | undefined {
  const match = id.match(/node_modules\/((?:@[^/]+\/)?[^/]+)/);
  if (!match) return undefined;
  const pkg = match[1];
  for (const [chunk, prefixes] of Object.entries(VENDOR_CHUNKS)) {
    if (prefixes.some((p) => pkg === p || pkg.startsWith(p + '/'))) return chunk;
  }
  return undefined;
}

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    rollupOptions: {
      output: {
        manualChunks: vendorChunk,
      },
    },
  },
  server: {
    port: 3000,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true
      }
    }
  }
});

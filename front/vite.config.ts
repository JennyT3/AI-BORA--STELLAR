import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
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
});

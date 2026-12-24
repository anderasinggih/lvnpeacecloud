import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:8080', changeOrigin: true, timeout: 0, proxyTimeout: 0 },
      '/auth': { target: 'http://localhost:8080', changeOrigin: true },
      '/health': { target: 'http://localhost:8080', changeOrigin: true },
      '^/s/[^/]+/(download|stream|thumbnail)$': { target: 'http://localhost:8080', changeOrigin: true, timeout: 0, proxyTimeout: 0 },
    },
  },
});

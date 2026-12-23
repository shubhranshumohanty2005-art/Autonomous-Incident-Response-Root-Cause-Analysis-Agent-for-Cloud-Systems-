import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5174,
    strictPort: false,
    proxy: {
      '/api': {
        target: process.env['VITE_PROXY_TARGET'] ?? 'http://localhost:4010',
        changeOrigin: true,
      },
      '/socket.io': {
        target: process.env['VITE_PROXY_TARGET'] ?? 'http://localhost:4010',
        ws: true,
        changeOrigin: true,
      },
    },
  },
  preview: {
    port: 5174,
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom', 'react-router-dom'],
          charts: ['recharts'],
          flow: ['@xyflow/react'],
          motion: ['framer-motion'],
          query: ['@tanstack/react-query', 'zustand'],
        },
      },
    },
  },
});

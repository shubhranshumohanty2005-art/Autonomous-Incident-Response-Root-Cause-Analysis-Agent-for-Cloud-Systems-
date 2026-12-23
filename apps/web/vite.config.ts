import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

const REPO_ROOT = path.resolve(__dirname, '../..');

function buildCsp(authDomain?: string): string {
  const cleanedDomain = authDomain?.trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '') ?? '';
  const safeAuthOrigin =
    cleanedDomain && /^[a-z0-9.-]+$/i.test(cleanedDomain) && !cleanedDomain.includes('*')
      ? ` https://${cleanedDomain}`
      : '';
  return [
    "default-src 'self'",
    "script-src 'self' https://apis.google.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: https:",
    "connect-src 'self' http://localhost:4000 http://127.0.0.1:4000 http://localhost:4010 http://127.0.0.1:4010 ws://localhost:4000 ws://127.0.0.1:4000 ws://localhost:4010 ws://127.0.0.1:4010 https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://apis.google.com",
    `frame-src 'self' https://accounts.google.com https://apis.google.com${safeAuthOrigin}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ') + ';';
}

function buildMetaCsp(authDomain?: string): string {
  // Meta CSP cannot contain frame-ancestors (enforced via HTTP response header).
  return buildCsp(authDomain).replace(/\s*frame-ancestors 'none';?/, '');
}

export default defineConfig(({ mode }) => {
  const loaded = loadEnv(mode, REPO_ROOT, 'VITE_');
  const cspHeader = buildCsp(loaded['VITE_FIREBASE_AUTH_DOMAIN']);
  const cspMeta = buildMetaCsp(loaded['VITE_FIREBASE_AUTH_DOMAIN']);

  const securityHeaders: Record<string, string> = {
    'Content-Security-Policy': cspHeader,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  };

  return {
    envDir: REPO_ROOT,
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'opspilot-csp-meta',
        transformIndexHtml(html) {
          return html.replace(
            /<meta\s+http-equiv="Content-Security-Policy"[^>]*>/i,
            `<meta http-equiv="Content-Security-Policy" content="${cspMeta}" />`,
          );
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
    server: {
      port: 5174,
      strictPort: false,
      headers: securityHeaders,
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
      headers: securityHeaders,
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
  };
});

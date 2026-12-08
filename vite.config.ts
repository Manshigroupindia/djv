import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import path from 'node:path';
import { localVercelApiPlugin } from './scripts/viteLocalApiPlugin';

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    localVercelApiPlugin(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'sw-src',
      filename: 'sw.ts',
      registerType: 'prompt',
      injectRegister: false,
      manifest: false,
      includeManifestIcons: false,
      injectManifest: {
        globDirectory: 'dist',
        globPatterns: [
          'assets/**/*.{js,css}',
          'offline.html',
          'favicon.svg',
          'icon-*.svg',
          'icon-*.png',
          'apple-touch-icon.png',
        ],
        globIgnores: ['**/models/**', '**/mediapipe/**', 'index.html', '**/*.map', 'sw.js'],
      },
      devOptions: {
        enabled: false,
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});

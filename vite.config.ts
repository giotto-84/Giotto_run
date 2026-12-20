import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };
function commit(): string {
  if (process.env.GITHUB_SHA) return process.env.GITHUB_SHA.slice(0, 7);
  try {
    return execSync('git rev-parse --short HEAD').toString().trim();
  } catch {
    return 'locale';
  }
}

// BASE_PATH permette di pubblicare su GitHub Pages (/Giotto_run/) o alla radice di un dominio.
const base = process.env.BASE_PATH ?? './';

export default defineConfig({
  base,
  // versione mostrata in Profilo: aiuta a capire se il telefono ha già l'ultimo aggiornamento
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    __BUILD_DATE__: JSON.stringify(new Date().toISOString()),
    __COMMIT__: JSON.stringify(commit()),
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'apple-touch-icon.png', 'exercises/**/*.jpg'],
      manifest: {
        name: 'Giotto Run',
        short_name: 'Giotto Run',
        description: 'Il tuo allenatore di corsa: piano su misura, allenamenti guidati a voce e progressi.',
        lang: 'it',
        theme_color: '#E2532D',
        background_color: '#14110F',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '.',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // con l'app si salva solo la voce predefinita; le altre quando si scelgono nel Profilo (cache "voci")
        globPatterns: ['**/*.{js,css,html,svg,png,jpg,woff2}', 'voice/paola/*.mp3'],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.includes('/voice/'),
            handler: 'CacheFirst',
            options: { cacheName: 'voci', expiration: { maxEntries: 2000 } },
          },
        ],
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
      },
    }),
  ],
  test: { include: ['tests/**/*.test.ts'] },
});

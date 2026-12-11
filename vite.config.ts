import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

interface ClientConfig {
  storeName: string;
  shortName: string;
  description: string;
  accentColor: string;
}

function loadClientConfig(): ClientConfig {
  try {
    const raw = fs.readFileSync(path.resolve(__dirname, 'client.config.json'), 'utf-8');
    return JSON.parse(raw) as ClientConfig;
  } catch {
    return {
      storeName: 'Leo Bakes',
      shortName: 'LeoBakes',
      description: 'Handcrafted custom cake ordering with UPI advance checkout and live baking tracker.',
      accentColor: '#D92D42',
    };
  }
}

export default defineConfig(() => {
  const clientConfig = loadClientConfig();
  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'inject-client-branding',
        transformIndexHtml(html: string) {
          return html
            .replace(/<title>.*?<\/title>/, `<title>${clientConfig.storeName} — Cake Delivery</title>`)
            .replace(
              /<meta property="og:title" content=".*?" \/>/,
              `<meta property="og:title" content="${clientConfig.storeName} — Cake Delivery" />`,
            )
            .replace(
              /<meta name="description" content=".*?" \/>/,
              `<meta name="description" content="${clientConfig.description}" />`,
            )
            .replace(
              /<meta name="theme-color" content=".*?" \/>/,
              `<meta name="theme-color" content="${clientConfig.accentColor}" />`,
            )
            .replace(
              /<meta name="apple-mobile-web-app-title" content=".*?" \/>/,
              `<meta name="apple-mobile-web-app-title" content="${clientConfig.shortName}" />`,
            );
        },
      },
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png'],
        manifest: {
          id: '/',
          name: `${clientConfig.storeName} — Cake Delivery`,
          short_name: clientConfig.shortName,
          description: clientConfig.description,
          theme_color: clientConfig.accentColor,
          background_color: '#FAF8F6',
          display: 'standalone',
          orientation: 'portrait',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,jpg,woff,woff2}'],
          navigateFallbackDenylist: [/^\/api\//, /^\/socket\.io\//],
          runtimeCaching: [
            {
              urlPattern: /^\/src\/assets\/images\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'cake-images-cache',
                expiration: {
                  maxEntries: 30,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});

import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { docsCaptureMocks } from './vite.docsCapture'
import { startGuard } from './vite.startGuard'
import publicPages from './config/public-pages.json'

function resolveBuildId(): string {
  const sha = process.env.GITHUB_SHA ?? process.env.CF_PAGES_COMMIT_SHA
  if (sha) return sha.slice(0, 7)
  return 'local'
}

export default defineConfig({
  define: {
    'import.meta.env.VITE_DOCS_CAPTURE': JSON.stringify(process.env.DOCS_CAPTURE === '1'),
    'import.meta.env.VITE_BUILD_ID': JSON.stringify(resolveBuildId()),
  },
  plugins: [
    react(),
    docsCaptureMocks(),
    startGuard(resolveBuildId()),
    VitePWA({
      registerType: 'autoUpdate',
      // Use the hand-written manifest in public/ rather than generating one.
      manifest: false,
      injectRegister: 'auto',
      // The worker is written in src/sw/sw.ts; the plugin bundles it as one classic script at /sw.js, the URL every
      // installed copy of the app already has registered, and fills in the precache manifest.
      strategies: 'injectManifest',
      srcDir: 'src/sw',
      filename: 'sw.ts',
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest,woff2}'],
        // The drawings the icon PNGs are made from, which nothing loads at run time, and the public pages with their files
        // (docs/PUBLIC-PAGES.md), which are always the server's: kept here they would be an old policy, and a download for
        // everyone who opens the app.
        globIgnores: ['icons/app-icon*.svg', ...publicPages.map(({ name }) => `${name}.html`), 'pages/**'],
        rollupFormat: 'iife',
      },
      devOptions: { enabled: false },
    }),
  ],
  publicDir: 'public',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    // Small pictures stay files: the Content-Security-Policy (`public/_headers`) allows no `data:` address.
    assetsInlineLimit: 0,
  },
  resolve: {
    dedupe: ['react', 'react-dom'],
  },
})

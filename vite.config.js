import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve, join } from 'node:path';
import { copyFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';

/**
 * Copy the FFmpeg/WASM core into dist/ffmpeg/ after every build.
 * The offscreen document lazy-loads these files only when the user
 * actually starts an extraction — they are never fetched from a CDN.
 */
function copyFfmpegCore() {
  return {
    name: 'audiosnap-copy-ffmpeg-core',
    closeBundle() {
      // ESM build: FFmpeg's internal worker is a *module* worker (no
      // importScripts), so the core must be dynamically importable.
      const coreSrcDir = resolve(__dirname, 'node_modules/@ffmpeg/core/dist/esm');
      const ffmpegSrcDir = resolve(__dirname, 'node_modules/@ffmpeg/ffmpeg/dist/esm');
      const outDir = resolve(__dirname, 'dist/ffmpeg');
      if (!existsSync(coreSrcDir)) {
        throw new Error('@ffmpeg/core not installed — run `npm install` first.');
      }
      if (!existsSync(ffmpegSrcDir)) {
        throw new Error('@ffmpeg/ffmpeg not installed — run `npm install` first.');
      }
      mkdirSync(outDir, { recursive: true });
      for (const file of ['ffmpeg-core.js', 'ffmpeg-core.wasm']) {
        copyFileSync(join(coreSrcDir, file), join(outDir, file));
      }
      // The library creates a same-origin worker for module-mode builds. MV3
      // blocks blob-based workers from extension pages, so we ship the full ESM
      // worker dependency set in the extension origin and reference it explicitly.
      // The worker imports sibling modules such as const.js, utils.js, errors.js,
      // so copying only worker.js is insufficient.
      for (const entry of readdirSync(ffmpegSrcDir, { withFileTypes: true })) {
        if (entry.isFile()) {
          copyFileSync(join(ffmpegSrcDir, entry.name), join(outDir, entry.name));
        }
      }
    },
  };
}

/**
 * Four build entries, one per extension context:
 *  - popup.html      → React UI (action popup)
 *  - offscreen.html  → hidden page that runs FFmpeg/WASM
 *  - background/…    → service worker (plain classic script, self-contained)
 *  - content/…       → content script (plain classic script, self-contained)
 *
 * `base: './'` so all asset URLs are relative to the extension root.
 */
export default defineConfig({
  base: './',
  plugins: [react(), copyFfmpegCore()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'chrome116',
    // FFmpeg's core files are copied verbatim; keep Vite from inlining them.
    assetsInlineLimit: 0,
    rollupOptions: {
      input: {
        popup: resolve(__dirname, 'popup.html'),
        offscreen: resolve(__dirname, 'offscreen.html'),
        serviceWorker: resolve(__dirname, 'src/background/serviceWorker.js'),
        content: resolve(__dirname, 'src/content/content.js'),
      },
      output: {
        // The manifest references stable file names for the two scripts.
        entryFileNames: (chunk) => {
          if (chunk.name === 'serviceWorker') return 'background.js';
          if (chunk.name === 'content') return 'content.js';
          return 'assets/[name]-[hash].js';
        },
        chunkFileNames: 'assets/[name]-[hash].js',
        assetFileNames: 'assets/[name]-[hash][extname]',
      },
    },
  },
});

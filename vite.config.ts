import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// The single-file build inlines all JS/CSS into one index.html,
// so the game can be hosted anywhere as one self-contained page.
export default defineConfig({
  plugins: [viteSingleFile()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    // Inline fonts and other assets too: the game ships as a single HTML file.
    assetsInlineLimit: 100_000_000,
  },
  test: {
    globals: true,
    environment: 'node',
  },
});

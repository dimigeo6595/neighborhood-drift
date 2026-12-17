import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

// The single-file build inlines all JS/CSS into one index.html,
// so the game can be hosted anywhere as one self-contained page.
export default defineConfig({
  plugins: [viteSingleFile()],
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
  },
  test: {
    globals: true,
    environment: 'node',
  },
});

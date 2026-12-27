import { defineConfig } from 'vite';

export default defineConfig({
  publicDir: 'other',
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**'] }
  }
});

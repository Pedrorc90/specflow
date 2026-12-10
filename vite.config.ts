import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Builds the webview as fixed-name assets; the extension host writes the HTML (CSP + nonce).
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist/webview',
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      input: 'src/webview/main.tsx',
      output: { entryFileNames: 'main.js', assetFileNames: 'main[extname]' },
    },
  },
});

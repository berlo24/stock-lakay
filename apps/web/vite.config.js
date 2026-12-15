import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base relative : la même compilation est servie par la caisse (Electron), le hub, et embarquée dans l'APK Android.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: { target: 'es2019', outDir: 'dist', chunkSizeWarningLimit: 600 },
  server: { proxy: { '/api': 'http://127.0.0.1:4100' } },
});

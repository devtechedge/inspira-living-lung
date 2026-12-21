import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

const aa3d = process.env.AA3D === '1' || process.env.AA3D === 'true';

export default defineConfig({
  base: aa3d ? './' : '/',
  plugins: [react()],
  esbuild: {
    legalComments: 'none',
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    assetsDir: 'static',
    chunkSizeWarningLimit: 1800,
    rollupOptions: {
      output: {
        manualChunks: {
          three: ['three'],
          react: ['react', 'react-dom'],
        },
      },
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
    strictPort: true,
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
});


import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { aiPlugin } from './vite-plugin-ai.ts';
import { studiesPlugin } from './vite-plugin-studies.ts';

export default defineConfig({
  plugins: [
    react(),
    studiesPlugin({
      studiesDir: path.resolve(__dirname, '../../studies'),
    }),
    aiPlugin({
      knowledgeDir: path.resolve(__dirname, '../../knowledge/bass'),
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  server: {
    port: 5173,
    open: false,
  },
});

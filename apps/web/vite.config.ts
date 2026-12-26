import path from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { aiPlugin } from './vite-plugin-ai.ts';
import { practicePlugin } from './vite-plugin-practice.ts';
import { recordingsPlugin } from './vite-plugin-recordings.ts';
import { studiesPlugin } from './vite-plugin-studies.ts';

const rootDir = path.resolve(__dirname, '../..');
// Personal, so out of git. The browser tests use a folder of their own
const dataDir = process.env.EPART_DATA_DIR ?? path.join(rootDir, 'data');
const repertoireDir = path.join(dataDir, 'repertoire');

export default defineConfig(({ mode }) => ({
  // Vite restarts the server when the `.env` in here changes
  envDir: rootDir,
  plugins: [
    react(),
    studiesPlugin({
      studiesDir: path.join(dataDir, 'studies'),
      repertoireDir,
    }),
    recordingsPlugin({
      repertoireDir,
      toolDir: path.join(rootDir, 'tools/transcribe'),
    }),
    practicePlugin({
      file: path.join(dataDir, 'progress.json'),
      earFile: path.join(dataDir, 'ear.json'),
    }),
    aiPlugin({
      knowledgeDir: path.join(rootDir, 'knowledge'),
      // Stays in the server: only VITE_* variables reach the browser
      env: loadEnv(mode, rootDir, 'AI_'),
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
}));

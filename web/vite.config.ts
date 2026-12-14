import { defineConfig } from 'vite'; import react from '@vitejs/plugin-react'; export default defineConfig({
  build: { outDir: '../site', emptyOutDir: true }, plugins:[react()] });

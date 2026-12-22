import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// 纯静态站点，可直接部署到 GitHub Pages。
// 若部署到 https://<user>.github.io/<repo>/ 子路径，设置 BASE_PATH=/<repo>/ 即可。
const base = process.env.BASE_PATH || './';

export default defineConfig({
  base,
  plugins: [react()],
  worker: { format: 'es' },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 1024,
  },
});

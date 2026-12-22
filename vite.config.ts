import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Dev server only (`pnpm dev`). The CDN bundle is produced by scripts/build.mjs.
export default defineConfig({
  plugins: [react()],
  worker: { format: 'es' },
})

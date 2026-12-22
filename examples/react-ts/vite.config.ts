import { createReadStream } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/** Stands in for your own backend, so the example runs by itself. */
const fakeBackend: Plugin = {
  name: 'fake-backend',
  configureServer({ middlewares }) {
    middlewares.use('/files/sample.pdf', (_req, res) => {
      res.setHeader('Content-Type', 'application/pdf')
      createReadStream(new URL('../../demo/sample.pdf', import.meta.url)).pipe(res)
    })
    middlewares.use('/api/documents', (req, res) => {
      req.resume().on('end', () => {
        res.statusCode = 204
        res.end()
      })
    })
  },
}

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react(), fakeBackend],
  server: { port: 4175, strictPort: true },
})

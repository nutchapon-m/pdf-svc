/**
 * Local try-out: the CDN on one port and a "customer" site on another, so that
 * cross-origin behaviour is the same as in production. Not for production use.
 */
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { pipeline } from 'node:stream'
import { extname, join, normalize, resolve } from 'node:path'

const TYPES = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.pdf': 'application/pdf',
  '.ttf': 'font/ttf',
  '.ts': 'text/plain; charset=utf-8',
}

function serve(folder, port, headers = {}) {
  const root = resolve(folder)
  createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname)
    const file = join(root, normalize(path.endsWith('/') ? `${path}index.html` : path))
    const info = file.startsWith(root) ? await stat(file).catch(() => null) : null
    if (!info?.isFile()) {
      res.writeHead(404, headers).end('Not found')
      return
    }
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '')
    const start = range ? Number(range[1]) : 0
    const end = Math.min(range?.[2] ? Number(range[2]) : Infinity, info.size - 1)
    if (range && start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${info.size}`, ...headers }).end()
      return
    }
    res.writeHead(range ? 206 : 200, {
      'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
      'Content-Length': range ? end - start + 1 : info.size,
      'Accept-Ranges': 'bytes',
      ETag: `"${info.size}-${info.mtimeMs}"`,
      ...(range && { 'Content-Range': `bytes ${start}-${end}/${info.size}` }),
      ...headers,
    })
    pipeline(createReadStream(file, range ? { start, end } : {}), res, () => {}) // the page may stop early
  }).listen(port, () => console.log(`${folder.padEnd(5)} http://localhost:${port}`))
}

serve('dist', 4173, { 'Access-Control-Allow-Origin': '*' })
// A strict policy, so the demo proves what the README says a host page must allow.
const cdn = 'http://localhost:4173'
serve('demo', 4174, {
  'Content-Security-Policy': [
    "default-src 'self'",
    `script-src 'self' ${cdn} 'wasm-unsafe-eval'`,
    `connect-src 'self' ${cdn}`,
    `font-src 'self' ${cdn}`,
    'worker-src blob:',
    "img-src 'self' blob:",
  ].join('; '),
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { RemoteFile, openRemote } from '../src/core/remoteFile'

const URL_ = 'https://files.test/a.pdf?secret=1'
const file = Uint8Array.from({ length: 6 * 1024 * 1024 }, (_, i) => (i * 7) % 251)

interface Server {
  etag?: string
  /** Status for a range that starts here, or null to answer normally. */
  fail?: (begin: number, call: number, url: string) => number | null
  size?: number
  noRange?: boolean
  hideRange?: boolean
}

function serve(server: Server) {
  const ranges: (string | null)[] = []
  const calls = vi.fn(async (url: unknown, init: RequestInit = {}) => {
    const range = new Headers(init.headers).get('Range')
    ranges.push(range)
    const data = file.subarray(0, server.size ?? file.length)
    const match = /bytes=(\d+)-(\d*)/.exec(range ?? '')
    if (!match || server.noRange) return new Response(data)
    const begin = Number(match[1])
    const status = server.fail?.(begin, ranges.length, String(url))
    if (status) return new Response(null, { status })
    const end = match[2] ? Number(match[2]) + 1 : data.length
    const headers = new Headers({ ETag: server.etag ?? 'a' })
    if (!server.hideRange) headers.set('Content-Range', `bytes ${begin}-${end - 1}/${data.length}`)
    return new Response(data.slice(begin, end), { status: 206, headers })
  })
  vi.stubGlobal('fetch', calls)
  return ranges
}

/** Plays the part of pdf.js. */
function listen(remote: RemoteFile) {
  const parts = new Map<number, Uint8Array>()
  remote.transportReady((event: { type: string; begin: number; chunk: Uint8Array }) => {
    if (event.type === 'range') parts.set(event.begin, event.chunk)
  })
  return parts
}

async function open(server: Server, background = false) {
  const ranges = serve(server)
  const remote = await openRemote(URL_, { headers: { Authorization: 'x' } }, background)
  if (!(remote instanceof RemoteFile)) throw new Error('expected a RemoteFile')
  return { remote, ranges, parts: listen(remote) }
}

afterEach(() => vi.unstubAllGlobals())

describe('remote file', () => {
  it.each<[string, Server]>([
    ['no range support', { noRange: true }],
    ['Content-Range hidden by CORS', { hideRange: true }],
    ['a small file', { size: 1000 }],
  ])('downloads everything with %s', async (_, server) => {
    serve(server)
    const result = await openRemote(URL_)
    expect(result).toBeInstanceOf(Uint8Array)
    expect(Buffer.compare(result as Uint8Array, file.subarray(0, server.size))).toBe(0)
  })

  it('fetches a long range in pieces', async () => {
    const { remote, ranges, parts } = await open({})
    remote.requestDataRange(65536, file.length)
    await vi.waitFor(() => expect(parts.size).toBe(1))
    expect(Buffer.compare(parts.get(65536)!, file.subarray(65536))).toBe(0)
    expect(ranges).toEqual(['bytes=0-', 'bytes=65536-4259839', 'bytes=4259840-6291455'])
  })

  it('tries again after a server error', async () => {
    const { remote, parts } = await open({ fail: (begin, call) => (begin > 0 && call < 4 ? 503 : null) })
    remote.requestDataRange(65536, 131072)
    await vi.waitFor(() => expect(parts.size).toBe(1), 5000)
  })

  it('rejects what is waiting, then recovers when it is asked again', async () => {
    let expired = true
    const { remote, parts } = await open({ fail: (begin) => (begin > 0 && expired ? 403 : null) })
    const forever = new Promise<void>(() => {})
    const waiting = remote.guard(forever)
    remote.requestDataRange(65536, 131072)
    await expect(waiting).rejects.toThrow('HTTP 403 for https://files.test/a.pdf')
    expired = false
    void remote.guard(forever)
    await vi.waitFor(() => expect(parts.has(65536)).toBe(true))
  })

  it('asks once for a new URL when several parts find it expired', async () => {
    const { remote, parts } = await open({ fail: (begin, _, url) => (begin > 0 && !url.includes('new') ? 403 : null) })
    remote.onError = vi.fn()
    remote.renewUrl = vi.fn(async () => 'https://files.test/a.pdf?new')
    remote.requestDataRange(65536, 131072)
    remote.requestDataRange(262144, 327680)
    await vi.waitFor(() => expect(parts.size).toBe(2))
    expect(remote.renewUrl).toHaveBeenCalledOnce()
    expect(remote.onError).not.toHaveBeenCalled()
  })

  it.each<[string, () => Promise<string>, string]>([
    ['is refused too', async () => 'https://files.test/a.pdf?other', 'HTTP 403'],
    ['cannot be had', () => Promise.reject(new Error('offline')), 'offline'],
  ])('gives up when the new URL %s', async (_, renewUrl, message) => {
    const { remote } = await open({ fail: (begin) => (begin > 0 ? 403 : null) })
    remote.renewUrl = vi.fn(renewUrl)
    const waiting = remote.guard(new Promise<void>(() => {}))
    remote.requestDataRange(65536, 131072)
    await expect(waiting).rejects.toThrow(message)
    expect(remote.renewUrl).toHaveBeenCalledOnce()
  })

  it('asks the host page once per attempt when it has no new URL', async () => {
    const { remote } = await open({ fail: (begin) => (begin > 0 ? 403 : null) })
    remote.renewUrl = vi.fn(() => Promise.reject(new Error('offline')))
    remote.onError = vi.fn()
    remote.requestDataRange(65536, 131072)
    remote.requestDataRange(262144, 327680)
    const slow = globalThis.fetch
    vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
      await new Promise((resolve) => setTimeout(resolve, 30)) // refused after the first two gave up
      return slow(...args)
    })
    remote.requestDataRange(393216, 458752)
    await vi.waitFor(() => expect(remote.onError).toHaveBeenCalledTimes(3))
    expect(remote.renewUrl).toHaveBeenCalledOnce()
    await expect(remote.guard(new Promise<void>(() => {}))).rejects.toThrow('offline')
    expect(remote.renewUrl).toHaveBeenCalledTimes(2)
  })

  it('does not mix two versions of a file', async () => {
    const server: Server = {}
    const { remote, parts } = await open(server)
    const onError = vi.fn()
    remote.onError = onError
    server.etag = 'b'
    remote.requestDataRange(65536, 131072)
    await vi.waitFor(() => expect(onError).toHaveBeenCalledOnce())
    expect(parts.size).toBe(0)
  })

  it('needs nothing more once the background download is complete', async () => {
    const { remote, ranges } = await open({ fail: (begin) => (begin > 0 ? 403 : null) }, true)
    await remote.whenStreamed()
    const onError = vi.fn()
    remote.onError = onError
    remote.requestDataRange(65536, 131072)
    await expect(remote.guard(Promise.resolve('saved'))).resolves.toBe('saved')
    expect(ranges.length).toBe(2)
    expect(onError).not.toHaveBeenCalled()
  })
})

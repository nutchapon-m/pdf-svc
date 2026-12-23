import { PDFDataRangeTransport } from 'pdfjs-dist/legacy/build/pdf.mjs'

/** Smaller files are not worth the extra requests. */
const MIN_SIZE = 1024 * 1024
/** A long range is fetched in pieces, so that a dropped connection costs one piece. */
const PIECE = 4 * 1024 * 1024
const ATTEMPTS = 4

/** The file could not be downloaded, as opposed to a file that is damaged. */
export class DownloadError extends Error {
  /** Trying again right away would give the same answer. */
  readonly permanent: boolean
  /** The server refused this URL, but may accept a newly signed one. */
  readonly expired: boolean
  constructor(message: string, permanent = false, expired = false) {
    super(message)
    this.permanent = permanent
    this.expired = expired
  }
}

export function checkStatus(response: Response, url: string | URL): void {
  if (response.ok) return
  // Without the query: signed URLs carry secrets there, and this message ends up in logs.
  const { origin, pathname } = new URL(url, globalThis.location?.href)
  const { status } = response
  const permanent = status < 500 && status !== 408 && status !== 429
  // Storage services answer an expired link with 403, some with 400 or 401.
  const expired = status === 400 || status === 401 || status === 403
  throw new DownloadError(`HTTP ${status} for ${origin}${pathname}`, permanent, expired)
}

/** Changes when the file does. Null when the server does not let the page read it. */
const versionOf = ({ headers }: Response) => headers.get('ETag') ?? headers.get('Last-Modified')

function rangeOf(response: Response) {
  const match = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('Content-Range') ?? '')
  return response.status === 206 && match
    ? { begin: Number(match[1]), end: Number(match[2]) + 1, total: Number(match[3]) }
    : null
}

/**
 * Starts downloading `url`. Gives a `RemoteFile`, which is usable before the download is complete,
 * or all the bytes when the file is small or the server cannot send parts of it.
 *
 * `background`: also download the parts that nobody asked for yet.
 */
export async function openRemote(
  url: string | URL,
  init: RequestInit = {},
  background = true,
): Promise<RemoteFile | Uint8Array> {
  const whole = async () => {
    const response = await fetch(url, init)
    checkStatus(response, url)
    return new Uint8Array(await response.arrayBuffer())
  }
  const { protocol } = new URL(url, globalThis.location?.href)
  if (!/^https?:$/.test(protocol) || (init.method ?? 'GET').toUpperCase() !== 'GET') return whole()

  const abort = new AbortController()
  let response: Response
  try {
    response = await fetch(url, rangeInit(init, 'bytes=0-', abort.signal))
  } catch {
    return whole() // e.g. CORS rules without the Range header
  }
  checkStatus(response, url)
  if (response.status !== 206) return new Uint8Array(await response.arrayBuffer())

  const range = rangeOf(response) // null when CORS hides Content-Range
  if (range?.begin === 0 && range.total >= MIN_SIZE) {
    return new RemoteFile(url, init, response, range.total, abort, background)
  }
  abort.abort()
  return whole()
}

function rangeInit(init: RequestInit, range: string, signal: AbortSignal): RequestInit {
  const headers = new Headers(init.headers)
  headers.set('Range', range)
  // Chrome's cache makes requests for one URL wait for each other.
  return { cache: 'no-store', ...init, headers, signal }
}

/**
 * Gives pdf.js the parts of a file it asks for. pdf.js can do that itself, but there a part that
 * fails is never asked for again, so that reading or saving the document would wait forever.
 */
export class RemoteFile extends PDFDataRangeTransport {
  readonly background: boolean
  /** A part failed while nothing in `guard` was waiting for it. */
  onError: ((error: Error) => void) | null = null
  /** Gives a new URL for the same file once the current one has expired. */
  renewUrl: (() => Promise<string | URL>) | null = null

  private url: string | URL
  /**
   * Shared by all parts that find the URL expired. A failed one is kept until the next `retry`:
   * dozens of parts may be under way, and each would ask the host page again.
   */
  private renewal: Promise<void> | null = null
  private renewalFailed = false
  /** Counts the URLs, because a renewed one may look the same (e.g. a new cookie). */
  private urlNumber = 0
  private readonly init: RequestInit
  private readonly size: number
  private readonly version: string | null
  private readonly controller: AbortController
  private readonly failed = new Map<number, number>()
  private readonly waiting = new Set<(error: Error) => void>()
  /** Settles when the background download is over, complete or not. */
  private readonly streamed: Promise<void>
  private complete = false

  constructor(
    url: string | URL,
    init: RequestInit,
    first: Response,
    size: number,
    controller: AbortController,
    background: boolean,
  ) {
    super(size, null)
    this.url = url
    this.init = init
    this.size = size
    this.version = versionOf(first)
    this.controller = controller
    this.background = background
    globalThis.addEventListener?.('online', this.retry)
    this.streamed = background ? this.stream(first) : Promise.resolve()
    if (!background) void first.body?.cancel().catch(() => {})
  }

  /** The rest of the first response. If it breaks off, pdf.js still asks for what it needs. */
  private async stream(response: Response): Promise<void> {
    let received = 0
    try {
      const reader = response.body!.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        received += value.byteLength
        this.onDataProgressiveRead(value)
      }
    } catch {
      return
    }
    if (received !== this.size) return
    this.complete = true
    this.failed.clear()
    this.onDataProgressiveDone()
  }

  /** Called by pdf.js. */
  override requestDataRange(begin: number, end: number): void {
    this.retry()
    void this.load(begin, end)
  }

  /** Called by pdf.js when the document is destroyed. */
  override abort(): void {
    globalThis.removeEventListener?.('online', this.retry)
    this.failed.clear()
    this.controller.abort()
  }

  /** Waits for something that reads the file, and rejects if a part of it cannot be downloaded. */
  guard<T>(job: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.waiting.add(reject)
      job.then(resolve, reject).finally(() => this.waiting.delete(reject))
      this.retry()
    })
  }

  /** Before reading the whole file: what is on its way should not be requested again. */
  whenStreamed(): Promise<void> {
    return this.streamed
  }

  private readonly retry = (): void => {
    if (this.renewalFailed) {
      this.renewalFailed = false
      this.renewal = null
    }
    const ranges = [...this.failed]
    this.failed.clear()
    for (const [begin, end] of ranges) void this.load(begin, end)
  }

  private async load(begin: number, end: number): Promise<void> {
    const bytes = new Uint8Array(end - begin)
    let at = begin
    let attempt = 0
    let renewed = false
    while (at < end) {
      const { urlNumber } = this
      try {
        const piece = await this.fetchPiece(at, Math.min(at + PIECE, end))
        bytes.set(piece, at - begin)
        at += piece.byteLength
        attempt = 0
        renewed = false
      } catch (cause) {
        if (this.controller.signal.aborted || this.complete) return
        let error = cause instanceof Error ? cause : new Error(String(cause))
        if (error instanceof DownloadError && error.expired && this.renewUrl && !renewed) {
          renewed = true
          try {
            if (urlNumber === this.urlNumber) await (this.renewal ??= this.renew(this.renewUrl))
            continue
          } catch (reason) {
            if (this.controller.signal.aborted || this.complete) return
            error = new DownloadError(`Could not renew the URL: ${String(reason)}`, true)
          }
        }
        if (++attempt >= ATTEMPTS || (error instanceof DownloadError && error.permanent)) {
          this.failed.set(begin, end)
          this.report(error instanceof DownloadError ? error : new DownloadError(error.message))
          return
        }
        await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** attempt))
      }
    }
    if (!this.controller.signal.aborted) this.onDataRange(begin, bytes)
  }

  private async renew(ask: () => Promise<string | URL>): Promise<void> {
    try {
      this.url = await ask()
      this.urlNumber++
      this.renewal = null
    } catch (error) {
      this.renewalFailed = true
      throw error
    }
  }

  private async fetchPiece(begin: number, end: number): Promise<Uint8Array> {
    const range = `bytes=${begin}-${end - 1}`
    const response = await fetch(this.url, rangeInit(this.init, range, this.controller.signal))
    checkStatus(response, this.url)
    const got = rangeOf(response)
    if (got?.total !== this.size || versionOf(response) !== this.version) {
      // Parts of two versions would make a damaged document.
      throw new DownloadError('The file changed on the server while it was open', true)
    }
    const bytes = new Uint8Array(await response.arrayBuffer())
    if (got.begin !== begin || bytes.byteLength !== end - begin) {
      throw new DownloadError(`Incomplete response for ${range}`)
    }
    return bytes
  }

  private report(error: Error): void {
    if (this.waiting.size === 0) this.onError?.(error)
    for (const reject of this.waiting) reject(error)
  }
}

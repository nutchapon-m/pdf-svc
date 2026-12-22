/**
 * Script of mobile.html, the page a mobile app opens in a WebView.
 *
 * The app hands over the PDF and receives the result, so the page never needs a login or the
 * address of a file. Bytes travel as base64 in pieces: a WebView only passes strings, and one
 * huge string can exhaust the memory of a phone.
 *
 * App to page:  PDFMobile.write(base64) … then PDFMobile.open(options)
 *               PDFMobile.saveDone(id, error) after a save
 * Page to app:  PDFServiceApp.postMessage(json), see `Message`
 */
import type { EditorOptions, Feature, PdfEditor } from '../api'

type MobileOptions = Pick<
  EditorOptions,
  'fileName' | 'locale' | 'theme' | 'features' | 'readOnly' | 'flattenForms'
>

type Message =
  /** Ready for a document. Sent again if the page had to reload. */
  | { type: 'ready' }
  | { type: 'load'; pageCount: number }
  | { type: 'change'; pageCount: number; dirty: boolean }
  /** The pieces of a save follow, then `saveEnd`. */
  | { type: 'saveStart'; id: number; name: string; size: number }
  | { type: 'saveChunk'; id: number; data: string }
  | { type: 'saveEnd'; id: number }
  /** `fatal`: the editor itself could not start. */
  | { type: 'error'; message: string; fatal: boolean }

declare global {
  interface Window {
    /** Added by the app. */
    PDFServiceApp?: { postMessage(message: string): void }
    PDFMobile: {
      write(base64: string): void
      open(options: MobileOptions): void
      saveDone(id: number, error?: string | null): void
    }
  }
}

/** Divisible by 3, so that the base64 pieces have no padding in the middle. */
const CHUNK = 768 * 1024

/** Without `open` (the app picks the document) or features that need browser downloads. */
const FEATURES: Feature[] = ['merge', 'pages', 'text', 'signature', 'image', 'highlight']

const send = (message: Message) => window.PDFServiceApp?.postMessage(JSON.stringify(message))

let received: Uint8Array<ArrayBuffer>[] = []
let editor: PdfEditor | undefined
/** Opening is async; running one at a time never leaves two editors on the page. */
let queue: Promise<void> = Promise.resolve()
let lastSave = 0
const saves = new Map<number, { resolve: () => void; reject: (error: Error) => void }>()

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve((reader.result as string).split(',')[1])
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

/** Settles when the app has stored the file, so a failure keeps the work marked as unsaved. */
async function deliver(name: string, blob: Blob): Promise<void> {
  const id = ++lastSave
  const done = new Promise<void>((resolve, reject) => saves.set(id, { resolve, reject }))
  send({ type: 'saveStart', id, name, size: blob.size })
  for (let at = 0; at < blob.size; at += CHUNK) {
    send({ type: 'saveChunk', id, data: await toBase64(blob.slice(at, at + CHUNK)) })
  }
  send({ type: 'saveEnd', id })
  return done
}

async function start(src: Blob, options: MobileOptions): Promise<void> {
  editor?.destroy()
  editor = undefined
  try {
    editor = await window.PDFService.create({
      ...options,
      features: (options.features ?? FEATURES).filter((f) => FEATURES.includes(f)),
      target: '#pdf',
      src,
      onSave: ({ name, blob }) => deliver(name, blob),
      onLoad: ({ pageCount }) => send({ type: 'load', pageCount }),
      onChange: ({ pageCount, dirty }) => send({ type: 'change', pageCount, dirty }),
      onError: ({ error }) => send({ type: 'error', message: error.message, fatal: false }),
    })
  } catch (error) {
    send({ type: 'error', message: String(error), fatal: true })
  }
}

// Nothing here returns a promise: iOS reports an error for results it cannot convert.
window.PDFMobile = {
  write(base64) {
    received.push(Uint8Array.from(atob(base64), (c) => c.charCodeAt(0)))
  },
  open(options) {
    const src = new Blob(received, { type: 'application/pdf' })
    received = []
    queue = queue.then(() => start(src, options))
  },
  saveDone(id, error) {
    const save = saves.get(id)
    saves.delete(id)
    if (error) save?.reject(new Error(error))
    else save?.resolve()
  },
}

if (window.PDFService) send({ type: 'ready' })
else send({ type: 'error', message: 'pdf-service.js did not load', fatal: true })

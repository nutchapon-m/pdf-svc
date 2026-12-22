/// <reference types="vite/client" />
/**
 * The file host pages put in <script src>. Deliberately tiny: the editor itself is
 * downloaded from the same CDN on first use.
 */
import type { EditorOptions, PdfServiceGlobal } from './api'

/** Injected by scripts/build.mjs: version, and editor file relative to this script. */
declare const __VERSION__: string
declare const __ENTRY__: string

type EditorModule = { create: PdfServiceGlobal['create'] }

const script =
  (document.currentScript as HTMLScriptElement | null) ??
  // currentScript is null for type="module" and some tag managers.
  document.querySelector<HTMLScriptElement>('script[src*="pdf-service.js"]')

let editor: Promise<EditorModule> | undefined

function load(): Promise<EditorModule> {
  if (!editor) {
    if (!script?.src) {
      return Promise.reject(new Error('[pdf-service] cannot tell which URL this script came from'))
    }
    const url = new URL(__ENTRY__, script.src).href
    editor = (import(/* @vite-ignore */ url) as Promise<EditorModule>).catch((error) => {
      editor = undefined // allow a retry after a network failure
      throw error
    })
  }
  return editor
}

const api: PdfServiceGlobal = {
  version: __VERSION__,
  create: async (options) => (await load()).create(options),
  preload: async () => void (await load()),
}
window.PDFService = api

// No-code embedding: <script src="…" data-target="#pdf" data-src="/file.pdf">
const { target, src, locale, fileName } = script?.dataset ?? {}
if (target) {
  const mount = () =>
    void api
      .create({ target, src, fileName, locale: locale as EditorOptions['locale'] })
      .catch((error) => console.error('[pdf-service]', error))
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount)
  else mount()
}

window.dispatchEvent(new CustomEvent('pdfservice:ready', { detail: api }))

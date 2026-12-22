/**
 * Public API of the PDF service. This file has no imports: the build ships it as
 * pdf-service.d.ts so that host apps can use it for types.
 */

/** A URL, a File/Blob, or raw bytes. */
export type PdfSource = string | URL | Blob | ArrayBuffer | Uint8Array

export type ToolName = 'select' | 'text' | 'signature' | 'image' | 'highlight'

/** Language of the editor's menus and messages. */
export type Locale = 'th' | 'en'

export type Feature =
  | 'open'
  | 'merge'
  | 'split'
  | 'pages'
  | 'text'
  | 'signature'
  | 'image'
  | 'highlight'
  | 'download'

export interface OutputFile {
  name: string
  blob: Blob
}

export interface ExportOptions {
  /** Bake form fields into the page so they can no longer be edited. Default: false. */
  flattenForms?: boolean
}

export interface EditorEvents {
  /** A document was opened or pages were added. */
  load: { pageCount: number }
  /** Pages, annotations or form values changed, or the document was saved. */
  change: { pageCount: number; dirty: boolean }
  /** The current page changed while scrolling (1-based). */
  pagechange: { page: number }
  error: { error: Error }
}

export interface EditorOptions {
  /** Element, or CSS selector, to render into. Give it a height; the editor fills it. */
  target: string | HTMLElement
  /** Document to open. An array is merged in order. */
  src?: PdfSource | PdfSource[]
  /** Name used for downloads. */
  fileName?: string
  /** Default: "th". Change it later with `setLocale`. */
  locale?: Locale
  /** Features to show. Default: all. */
  features?: Feature[]
  /** View only: no editing tools and form fields are locked. */
  readOnly?: boolean
  /** Any CSS colour. */
  primaryColor?: string
  /** Passed to fetch() when `src` is a URL, e.g. auth headers or credentials. */
  fetchOptions?: RequestInit
  /** Default state of the "lock form fields" option. */
  flattenForms?: boolean
  /** Shows a Save button. It stays busy until the returned promise settles. */
  onSave?: (file: OutputFile) => void | Promise<void>
  /** Receives split files instead of downloading them as a zip. */
  onSplit?: (files: OutputFile[]) => void | Promise<void>
  onLoad?: (event: EditorEvents['load']) => void
  onChange?: (event: EditorEvents['change']) => void
  onError?: (event: EditorEvents['error']) => void
}

/** Page numbers are 1-based everywhere in this API. */
export interface PdfEditor {
  readonly pageCount: number
  /** True when there are changes that have not been saved. */
  readonly dirty: boolean
  /** Replaces the current document. */
  open(src: PdfSource | PdfSource[], fileName?: string): Promise<void>
  /** Adds the pages of more documents, at the end or after a given page (0 = at the start). */
  merge(src: PdfSource | PdfSource[], afterPage?: number): Promise<void>
  rotatePages(pages: number[], degrees: 90 | 180 | 270 | -90): void
  deletePages(pages: number[]): void
  /** Moves pages, keeping their relative order, so that the first lands on position `to`. */
  movePages(pages: number[], to: number): void
  /** The edited document. */
  export(options?: ExportOptions): Promise<Blob>
  /** One file per range: "1-3, 5, 8-" gives three files. */
  split(ranges: string, options?: ExportOptions): Promise<OutputFile[]>
  setFormValues(values: Record<string, string | string[] | boolean>): Promise<void>
  goToPage(page: number): void
  undo(): void
  redo(): void
  setTool(tool: ToolName): void
  /** Switches the language in place: the document, edits and undo history are untouched. */
  setLocale(locale: Locale): void
  on<K extends keyof EditorEvents>(event: K, handler: (event: EditorEvents[K]) => void): () => void
  /** Removes the editor from the page and frees its memory. */
  destroy(): void
}

export interface PdfServiceGlobal {
  readonly version: string
  create(options: EditorOptions): Promise<PdfEditor>
  /** Downloads the editor ahead of time, e.g. on hover. */
  preload(): Promise<void>
}

declare global {
  interface Window {
    PDFService: PdfServiceGlobal
  }
}

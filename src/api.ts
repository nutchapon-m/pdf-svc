/**
 * Public API of the PDF service. This file has no imports: the build ships it as
 * pdf-service.d.ts so that host apps can use it for types.
 */

/** A URL, a File/Blob, or raw bytes. */
export type PdfSource = string | URL | Blob | ArrayBuffer | Uint8Array

export type ToolName = 'select' | 'text' | 'signature' | 'image' | 'highlight'

/** Language of the editor's menus and messages. */
export type Locale = 'th' | 'en'

/** Look of the editor. Anything left out keeps its default. Never affects the PDF itself. */
export interface Theme {
  /** Main buttons, selection and focus. Any CSS colour, like the other colours here. */
  primary?: string
  /** Text on top of `primary`. Default: white. */
  onPrimary?: string
  text?: string
  mutedText?: string
  border?: string
  /** Toolbar, dialogs and inputs. */
  surface?: string
  /** Area behind the pages. */
  background?: string
  danger?: string
  /** Corner radius of buttons and inputs, e.g. "0px"; larger boxes scale with it. Default: "6px". */
  radius?: string
  /** Font of the menus. Load it in your page; text placed on the PDF always uses Sarabun. */
  fontFamily?: string
  /** Scrollbars and native controls. Set "dark" when `surface` is dark. */
  colorScheme?: 'light' | 'dark'
  /**
   * Extra CSS rules for anything the options above don't cover, applied inside the editor only.
   * Class names may change between versions, so pin an exact version if you use this.
   */
  css?: string
}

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

/** What each logged action reports. Page numbers are 1-based. */
export interface Activities {
  'document.open': { files: string[]; pageCount: number }
  'document.merge': { files: string[]; pages: number[] }
  /** `onSave` finished without an error. */
  'document.save': { file: string; size: number }
  'document.download': { file: string; size: number }
  'document.split': { files: string[] }
  'page.rotate': { pages: number[]; degrees: number }
  /** Numbers the pages had before they were deleted or moved. */
  'page.delete': { pages: number[] }
  /** `copies`: where the new pages are now. */
  'page.duplicate': { pages: number[]; copies: number[] }
  'page.move': { pages: number[]; to: number }
  'annotation.add': { type: AnnotationType; page: number }
  /** Moved, resized or edited. One event per gesture, not per keystroke. */
  'annotation.update': { type: AnnotationType; page: number }
  'annotation.remove': { type: AnnotationType; page: number }
  'signature.apply-all': { pages: number[] }
  'signature.remove-all': { pages: number[] }
  /** Names only: the values may be personal data. */
  'form.change': { fields: string[] }
  'history.undo': Record<string, never>
  'history.redo': Record<string, never>
  error: { operation: 'open' | 'save' | 'export' | 'render'; message: string }
}

export type AnnotationType = 'text' | 'signature' | 'image' | 'highlight'

/** Something the user (or your code) did, ready to be stored as JSON. */
export type ActivityEvent = {
  [K in keyof Activities]: {
    name: K
    /** ISO 8601, from the user's clock. */
    time: string
    /** Name of the open document, without ".pdf". */
    document: string
    detail: Activities[K]
  }
}[keyof Activities]

export interface EditorEvents {
  /** Every action, for logs and audit trails. */
  activity: ActivityEvent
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
  /** Change it later with `setTheme`. */
  theme?: Theme
  /** Short for `theme.primary`. */
  primaryColor?: string
  /** Passed to fetch() when `src` is a URL, e.g. auth headers or credentials. */
  fetchOptions?: RequestInit
  /**
   * Show a document from a URL before all of it has arrived. The server must support range requests
   * (and expose `Content-Range` to other origins); otherwise the whole file is downloaded first.
   * If the URL can expire while the document is open, also set `onUrlExpired`. Default: false.
   */
  stream?: boolean
  /**
   * With `stream`: the server refused the URL (400, 401 or 403) while the document was open. Return
   * a new URL for the same, unchanged file. Receives the URL that was opened.
   */
  onUrlExpired?: (url: string) => string | URL | Promise<string | URL>
  /** Default state of the "lock form fields" option. */
  flattenForms?: boolean
  /** Shows a Save button. It stays busy until the returned promise settles. */
  onSave?: (file: OutputFile) => void | Promise<void>
  /** Receives split files instead of downloading them as a zip. */
  onSplit?: (files: OutputFile[]) => void | Promise<void>
  onLoad?: (event: EditorEvents['load']) => void
  onChange?: (event: EditorEvents['change']) => void
  onError?: (event: EditorEvents['error']) => void
  /** Every action, for logs. Holds no form values, typed text or signature images. */
  onActivity?: (event: ActivityEvent) => void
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
  /**
   * Copies pages with everything placed on them, right after the last one given. Form fields on
   * the copies are separate: filling one does not change the other.
   */
  duplicatePages(pages: number[]): Promise<void>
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
  /** Replaces the whole theme in place; `{}` goes back to the default look. */
  setTheme(theme: Theme): void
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

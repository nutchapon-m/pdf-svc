import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type {
  EditorEvents,
  EditorOptions,
  ExportOptions,
  Feature,
  Locale,
  OutputFile,
  PdfEditor,
  PdfSource,
  ToolName,
} from '../api'
import { chunkPages, parseRanges } from '../engine/ranges'
import type {
  Annotation,
  BuildResult,
  DocState,
  FieldValue,
  ImageAsset,
  PageRef,
  SourceDoc,
} from '../engine/types'
import { copyBox } from './geometry'
import { toLocale, translator, type Translate } from './i18n'
import { PasswordCancelled, downloadBlob, loadFonts, newId, openPdf } from './resources'

export interface Source extends SourceDoc {
  pdf: PDFDocumentProxy
}

export interface PasswordPrompt {
  name: string
  wrong: boolean
  resolve: (password: string | null) => void
}

export type Dialog = 'signature' | 'split' | 'download' | null

export interface UiState {
  locale: Locale
  doc: DocState
  canUndo: boolean
  canRedo: boolean
  tool: ToolName
  /** Image waiting to be placed by the next click on a page. */
  pending: { kind: 'image' | 'signature'; assetId: string } | null
  /** Signatures used in this session, newest first. */
  signatures: string[]
  selectedPages: string[]
  selectedAnnotation: string | null
  editingText: string | null
  currentPage: number
  /** null = fit width */
  zoom: number | null
  sidebar: boolean
  dialog: Dialog
  password: PasswordPrompt | null
  loading: boolean
  /** Goes up each time a different document is opened. */
  opened: number
  busy: 'save' | 'export' | null
  toast: { id: number; message: string; tone: 'error' | 'info' } | null
  textStyle: { size: number; color: string; bold: boolean }
  highlightColor: string
}

const EMPTY: DocState = { pages: [], annotations: [], forms: {} }
const HISTORY_LIMIT = 100
/** Small files finish in a few frames; a shorter spinner reads as a flicker. */
const MIN_BUSY_MS = 600

/** All editor state and behaviour. The React tree only reads `state` and calls methods. */
export class EditorCore implements PdfEditor {
  readonly options: EditorOptions
  /** Follows `state.locale`. */
  t: Translate
  readonly sources = new Map<string, Source>()
  readonly assets = new Map<string, ImageAsset>()
  readonly assetUrls = new Map<string, string>()
  fileName: string
  state: UiState
  private scrollToPage: ((pageId: string) => void) | null = null
  onDestroy: (() => void) | null = null

  private readonly listeners = new Set<() => void>()
  private readonly handlers = new Map<string, Set<(event: never) => void>>()
  private past: DocState[] = []
  private future: DocState[] = []
  private coalesceKey: string | null = null
  private savedDoc: DocState = EMPTY
  private destroyed = false
  /** Opening files is async; running one at a time keeps page order predictable. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(options: EditorOptions) {
    this.options = options
    const locale = toLocale(options.locale)
    this.t = translator(locale)
    this.fileName = withoutExtension(options.fileName ?? 'document')
    this.state = {
      locale,
      doc: EMPTY,
      canUndo: false,
      canRedo: false,
      tool: 'select',
      pending: null,
      signatures: [],
      selectedPages: [],
      selectedAnnotation: null,
      editingText: null,
      currentPage: 1,
      zoom: null,
      sidebar: true,
      dialog: null,
      password: null,
      loading: false,
      opened: 0,
      busy: null,
      toast: null,
      textStyle: { size: 16, color: '#1a1a1a', bold: false },
      highlightColor: '#ffe14d',
    }
    if (options.onLoad) this.on('load', options.onLoad)
    if (options.onChange) this.on('change', options.onChange)
    if (options.onError) this.on('error', options.onError)
  }

  // ---- state plumbing ----

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  getState = () => this.state

  set(patch: Partial<UiState>): void {
    if (this.destroyed) return
    this.state = { ...this.state, ...patch }
    this.listeners.forEach((listener) => listener())
  }

  setLocale(value: Locale): void {
    const locale = toLocale(value)
    if (locale === this.state.locale) return
    this.t = translator(locale)
    this.set({ locale })
  }

  has(feature: Feature): boolean {
    const viewer: Feature[] = ['download']
    if (this.options.readOnly && !viewer.includes(feature)) return false
    return this.options.features?.includes(feature) ?? true
  }

  on<K extends keyof EditorEvents>(event: K, handler: (event: EditorEvents[K]) => void) {
    const set = this.handlers.get(event) ?? new Set()
    this.handlers.set(event, set)
    set.add(handler as (event: never) => void)
    return () => void set.delete(handler as (event: never) => void)
  }

  private emit<K extends keyof EditorEvents>(event: K, payload: EditorEvents[K]): void {
    this.handlers.get(event)?.forEach((handler) => {
      try {
        ;(handler as (event: EditorEvents[K]) => void)(payload)
      } catch (error) {
        console.error(`[pdf-service] "${event}" handler failed`, error)
      }
    })
  }

  /**
   * Records an undoable change. Consecutive changes with the same `key` (typing, dragging)
   * become one undo step.
   */
  commit(patch: Partial<DocState>, key: string | null = null): void {
    if (key === null || key !== this.coalesceKey) {
      this.past = [...this.past, this.state.doc].slice(-HISTORY_LIMIT)
    }
    this.coalesceKey = key
    this.future = []
    this.applyDoc({ ...this.state.doc, ...patch })
  }

  /** Ends the current coalesced change, e.g. on pointer up. */
  endGesture(): void {
    this.coalesceKey = null
  }

  private applyDoc(doc: DocState): void {
    const pageIds = new Set(doc.pages.map((p) => p.id))
    const annotationIds = new Set(doc.annotations.map((a) => a.id))
    const keep = (id: string | null) => (id && annotationIds.has(id) ? id : null)
    this.set({
      doc,
      canUndo: this.past.length > 0,
      canRedo: this.future.length > 0,
      selectedPages: this.state.selectedPages.filter((id) => pageIds.has(id)),
      selectedAnnotation: keep(this.state.selectedAnnotation),
      editingText: keep(this.state.editingText),
      currentPage: Math.max(1, Math.min(this.state.currentPage, doc.pages.length)),
    })
    this.emit('change', { pageCount: this.pageCount, dirty: this.dirty })
  }

  undo(): void {
    const previous = this.past.at(-1)
    if (!previous) return
    this.past = this.past.slice(0, -1)
    this.future = [this.state.doc, ...this.future]
    this.coalesceKey = null
    this.applyDoc(previous)
  }

  redo(): void {
    const [next, ...rest] = this.future
    if (!next) return
    this.future = rest
    this.past = [...this.past, this.state.doc]
    this.coalesceKey = null
    this.applyDoc(next)
  }

  toast(message: string, tone: 'error' | 'info' = 'error'): void {
    const id = Date.now() + Math.random()
    this.set({ toast: { id, message, tone } })
    setTimeout(() => {
      if (this.state.toast?.id === id) this.set({ toast: null })
    }, 6000)
  }

  private fail(error: unknown, message: string): Error {
    const wrapped = error instanceof Error ? error : new Error(String(error))
    console.error('[pdf-service]', wrapped)
    this.toast(message)
    this.emit('error', { error: wrapped })
    return wrapped
  }

  reportCrash(error: unknown): void {
    const wrapped = error instanceof Error ? error : new Error(String(error))
    console.error('[pdf-service] the editor UI crashed', wrapped)
    this.emit('error', { error: wrapped })
  }

  // ---- opening ----

  get pageCount(): number {
    return this.state.doc.pages.length
  }

  get dirty(): boolean {
    return this.state.doc !== this.savedDoc
  }

  open(src: PdfSource | PdfSource[], fileName?: string): Promise<void> {
    return this.enqueue(async () => {
      const { pages, names } = await this.loadAll(src)
      if (this.destroyed) return
      this.past = []
      this.future = []
      this.coalesceKey = null
      this.fileName = withoutExtension(fileName ?? this.options.fileName ?? names[0] ?? 'document')
      this.savedDoc = { pages, annotations: [], forms: {} }
      this.set({
        opened: this.state.opened + 1,
        currentPage: 1,
        selectedPages: [],
        tool: 'select',
        pending: null,
      })
      this.applyDoc(this.savedDoc)
      // History is gone too, so nothing refers to the old sources any more.
      const used = new Set(pages.map((p) => p.sourceId))
      for (const [id, source] of this.sources) {
        if (!used.has(id)) {
          this.sources.delete(id)
          void source.pdf.loadingTask.destroy()
        }
      }
      this.emit('load', { pageCount: this.pageCount })
    })
  }

  merge(src: PdfSource | PdfSource[], afterPage?: number): Promise<void> {
    if (this.pageCount === 0) return this.open(src)
    return this.enqueue(async () => {
      const { pages: added } = await this.loadAll(src)
      if (this.destroyed) return
      const pages = [...this.state.doc.pages]
      pages.splice(afterPage ?? pages.length, 0, ...added)
      this.commit({ pages })
      this.set({ selectedPages: added.map((p) => p.id) })
      this.emit('load', { pageCount: this.pageCount })
    })
  }

  private enqueue(job: () => Promise<void>): Promise<void> {
    const run = this.queue.then(async () => {
      this.set({ loading: true })
      try {
        await job()
      } finally {
        this.set({ loading: false })
      }
    })
    this.queue = run.catch(() => {})
    return run
  }

  private async loadAll(src: PdfSource | PdfSource[]) {
    const list = Array.isArray(src) ? src : [src]
    const pages: PageRef[] = []
    const names: string[] = []
    for (const item of list) {
      const name = sourceName(item)
      let bytes: Uint8Array
      try {
        bytes = await this.readBytes(item)
      } catch (error) {
        throw this.fail(error, this.t('errFetch', { name }))
      }
      try {
        pages.push(...(await this.addSource(bytes, name)))
        names.push(name)
      } catch (error) {
        if (error instanceof PasswordCancelled) throw error
        throw this.fail(error, this.t('errOpen', { name }))
      }
    }
    return { pages, names }
  }

  private async readBytes(src: PdfSource): Promise<Uint8Array> {
    if (src instanceof Uint8Array) return src.slice()
    if (src instanceof ArrayBuffer) return new Uint8Array(src.slice(0))
    if (src instanceof Blob) return new Uint8Array(await src.arrayBuffer())
    const response = await fetch(src, this.options.fetchOptions)
    if (!response.ok) throw new Error(`HTTP ${response.status} for ${String(src)}`)
    return new Uint8Array(await response.arrayBuffer())
  }

  private async addSource(bytes: Uint8Array, name: string): Promise<PageRef[]> {
    const { pdf, password } = await openPdf(
      bytes,
      (wrong) =>
        new Promise((resolve) => {
          this.set({
            password: {
              name,
              wrong,
              resolve: (value) => {
                this.set({ password: null })
                resolve(value)
              },
            },
          })
        }),
    )
    const id = newId()
    const pages: PageRef[] = []
    for (let index = 0; index < pdf.numPages; index++) {
      const page = await pdf.getPage(index + 1)
      pages.push({
        id: newId(),
        sourceId: id,
        index,
        view: page.view as PageRef['view'],
        baseRotation: page.rotate,
        rotation: 0,
      })
    }
    this.sources.set(id, { id, name, bytes, password, pdf })
    return pages
  }

  // ---- pages (ids are used by the UI, 1-based numbers by the public API) ----

  private idsOf(numbers: number[]): string[] {
    return numbers.map((n) => {
      const page = this.state.doc.pages[n - 1]
      if (!page) throw new RangeError(`Page ${n} does not exist (document has ${this.pageCount})`)
      return page.id
    })
  }

  rotatePages(pages: number[], degrees: 90 | 180 | 270 | -90): void {
    this.rotate(this.idsOf(pages), degrees)
  }
  deletePages(pages: number[]): void {
    this.remove(this.idsOf(pages))
  }
  movePages(pages: number[], to: number): void {
    const moving = new Set(this.idsOf(pages))
    const rest = this.state.doc.pages.filter((p) => !moving.has(p.id))
    this.place(moving, rest[to - 1]?.id ?? null)
  }

  rotate(ids: string[], degrees: number): void {
    const pages = this.state.doc.pages.map((p) =>
      ids.includes(p.id) ? { ...p, rotation: (p.rotation + degrees + 360) % 360 } : p,
    )
    this.commit({ pages })
  }

  remove(ids: string[]): void {
    const { pages, annotations } = this.state.doc
    const gone = new Set(ids)
    const left = pages.filter((p) => !gone.has(p.id))
    if (left.length === pages.length) return
    if (left.length === 0) {
      this.toast(this.t('errLastPage'))
      return
    }
    this.commit({ pages: left, annotations: annotations.filter((a) => !gone.has(a.pageId)) })
  }

  /** Moves pages in front of `beforeId`, or to the end when it is null. */
  place(moving: Set<string>, beforeId: string | null): void {
    const all = this.state.doc.pages
    const rest = all.filter((p) => !moving.has(p.id))
    const at = beforeId ? rest.findIndex((p) => p.id === beforeId) : rest.length
    if (at < 0) return
    const pages = [...rest.slice(0, at), ...all.filter((p) => moving.has(p.id)), ...rest.slice(at)]
    if (pages.some((p, i) => p !== all[i])) this.commit({ pages })
  }

  /** Moves the selection by one position. */
  nudge(ids: string[], direction: -1 | 1): void {
    const all = this.state.doc.pages
    const moving = new Set(ids)
    const indexes = all.flatMap((p, i) => (moving.has(p.id) ? [i] : []))
    if (indexes.length === 0) return
    if (direction < 0) {
      const before = all[indexes[0] - 1]
      if (before) this.place(moving, before.id)
    } else {
      const last = indexes.at(-1)!
      if (last + 1 < all.length) this.place(moving, all[last + 2]?.id ?? null)
    }
  }

  goToPage(page: number): void {
    const [id] = this.idsOf([page])
    this.scrollToPage?.(id)
  }

  /** Registers how to scroll; returns a function that unregisters it. */
  onScrollRequest(scroll: (pageId: string) => void): () => void {
    this.scrollToPage = scroll
    return () => {
      this.scrollToPage = null
    }
  }

  setCurrentPage(page: number): void {
    if (page === this.state.currentPage) return
    this.set({ currentPage: page })
    this.emit('pagechange', { page })
  }

  // ---- annotations and forms ----

  setTool(tool: ToolName): void {
    if (tool !== 'select' && !this.has(tool)) return
    this.set({ tool, pending: null, selectedAnnotation: null, editingText: null })
    if (tool === 'signature') this.set({ dialog: 'signature' })
  }

  addAsset(asset: ImageAsset): string {
    this.assets.set(asset.id, asset)
    this.assetUrls.set(
      asset.id,
      URL.createObjectURL(new Blob([asset.bytes as BlobPart], { type: asset.mime })),
    )
    return asset.id
  }

  addAnnotation(annotation: Annotation, key: string | null = null): void {
    this.commit({ annotations: [...this.state.doc.annotations, annotation] }, key)
  }

  updateAnnotation(id: string, patch: Partial<Annotation>, key: string | null = null): void {
    const annotations = this.state.doc.annotations.map((a) =>
      a.id === id ? ({ ...a, ...patch } as Annotation) : a,
    )
    this.commit({ annotations }, key)
  }

  removeAnnotation(id: string): void {
    this.commit({ annotations: this.state.doc.annotations.filter((a) => a.id !== id) })
  }

  /**
   * What the document looks like with this signature on every page. Copies from an earlier run are
   * moved instead of duplicated. Returns null when every page already matches.
   */
  private spread(id: string): Annotation[] | null {
    const { pages, annotations } = this.state.doc
    const source = annotations.find((a) => a.id === id)
    const from = pages.find((p) => p.id === source?.pageId)
    if (source?.type !== 'signature' || !from) return null
    const groupId = source.groupId ?? newId()
    const copies = new Map(
      annotations.flatMap((a) =>
        a.type === 'signature' && a.groupId === groupId ? [[a.pageId, a] as const] : [],
      ),
    )
    const changed = new Map<string, Annotation>()
    for (const page of pages) {
      if (page === from) continue
      const box = copyBox(source, from, page)
      const old = copies.get(page.id)
      if (old && (['cx', 'cy', 'w', 'h', 'rot'] as const).every((k) => Math.abs(old[k] - box[k]) < 0.01)) continue
      const copy = { ...source, ...box, groupId, id: old?.id ?? newId(), pageId: page.id }
      changed.set(copy.id, copy)
    }
    if (changed.size === 0) return null
    const kept = annotations.map((a) => {
      if (a === source) return { ...source, groupId }
      const next = changed.get(a.id)
      changed.delete(a.id)
      return next ?? a
    })
    return [...kept, ...changed.values()]
  }

  canSignAllPages(id: string): boolean {
    return this.spread(id) !== null
  }

  /** Puts a placed signature on every page, in the same spot. One undo step. */
  signAllPages(id: string): void {
    const annotations = this.spread(id)
    if (annotations) this.commit({ annotations })
  }

  removeSignatureGroup(groupId: string): void {
    this.commit({
      annotations: this.state.doc.annotations.filter(
        (a) => a.type !== 'signature' || a.groupId !== groupId,
      ),
    })
  }

  setField(sourceId: string, name: string, value: FieldValue): void {
    const { forms } = this.state.doc
    this.commit(
      { forms: { ...forms, [sourceId]: { ...forms[sourceId], [name]: value } } },
      `field:${sourceId}:${name}`,
    )
  }

  async setFormValues(values: Record<string, string | string[] | boolean>): Promise<void> {
    const forms = { ...this.state.doc.forms }
    const unknown = new Set(Object.keys(values))
    const inUse = new Set(this.state.doc.pages.map((p) => p.sourceId))
    for (const id of inUse) {
      const fields = await this.sources.get(id)!.pdf.getFieldObjects()
      for (const [name, value] of Object.entries(values)) {
        const field = fields?.get(name) as { exportValues?: string }[] | undefined
        if (!field) continue
        unknown.delete(name)
        const on = field.find((f) => f.exportValues)?.exportValues ?? 'Yes'
        const next = typeof value === 'boolean' ? (value ? on : 'Off') : value
        forms[id] = { ...forms[id], [name]: next }
      }
    }
    if (unknown.size > 0) throw new Error(`Unknown form fields: ${[...unknown].join(', ')}`)
    this.commit({ forms })
  }

  // ---- output ----

  private async build(pages: PageRef[], options: ExportOptions = {}): Promise<Blob> {
    // Taken before waiting: edits made during an export belong to the next one.
    const { annotations, forms } = this.state.doc
    // The writer is only needed here, so it is not part of the initial download.
    const [{ buildPdf }, fonts] = await Promise.all([import('../engine/build'), loadFonts()])
    const result: BuildResult = await buildPdf({
      sources: [...this.sources.values()],
      pages,
      annotations,
      forms,
      assets: [...this.assets.values()],
      fonts,
      flattenForms: options.flattenForms ?? this.options.flattenForms,
    })
    if (result.warnings.length > 0) {
      const lines = result.warnings.map(({ code, detail }) =>
        this.t(code === 'field-failed' ? 'warnField' : 'warnChars', { detail }),
      )
      this.toast([...new Set(lines)].join('\n'))
    }
    return new Blob([result.bytes as BlobPart], { type: 'application/pdf' })
  }

  export(options?: ExportOptions): Promise<Blob> {
    return this.build(this.state.doc.pages, options)
  }

  split(ranges: string, options?: ExportOptions): Promise<OutputFile[]> {
    return this.buildGroups(parseRanges(ranges, this.pageCount), options)
  }

  private async buildGroups(groups: number[][], options?: ExportOptions): Promise<OutputFile[]> {
    const { pages } = this.state.doc
    const files: OutputFile[] = []
    for (const [i, group] of groups.entries()) {
      const label =
        group.length === 1 ? `p${group[0] + 1}` : `p${group[0] + 1}-${group.at(-1)! + 1}`
      const number = String(i + 1).padStart(String(groups.length).length, '0')
      files.push({
        name: `${this.fileName}_${number}_${label}.pdf`,
        blob: await this.build(group.map((n) => pages[n]), options),
      })
    }
    return files
  }

  /** Runs an export from the UI: shows progress, reports failure, returns success. */
  private async run(busy: 'save' | 'export', message: string, job: () => Promise<void>) {
    if (this.state.busy) return false
    this.set({ busy, toast: null })
    const shown = new Promise((resolve) => setTimeout(resolve, MIN_BUSY_MS))
    try {
      await job()
      return true
    } catch (error) {
      this.fail(error, message)
      return false
    } finally {
      await shown
      this.set({ busy: null })
    }
  }

  async save(): Promise<boolean> {
    const saved = await this.run('save', this.t('errSave'), async () => {
      const doc = this.state.doc
      const blob = await this.export()
      await this.options.onSave?.({ name: `${this.fileName}.pdf`, blob })
      this.savedDoc = doc // edits made while saving stay dirty
      this.emit('change', { pageCount: this.pageCount, dirty: this.dirty })
    })
    // Don't cover a warning about something that could not be written.
    if (saved && this.state.toast?.tone !== 'error') this.toast(this.t('saved'), 'info')
    return saved
  }

  download(name: string, flattenForms: boolean): Promise<boolean> {
    return this.run('export', this.t('errExport'), async () => {
      downloadBlob(await this.export({ flattenForms }), `${withoutExtension(name) || 'document'}.pdf`)
    })
  }

  splitAndDeliver(groups: number[][]): Promise<boolean> {
    return this.run('export', this.t('errExport'), async () => {
      const files = await this.buildGroups(groups)
      if (this.options.onSplit) {
        await this.options.onSplit(files)
      } else if (files.length === 1) {
        downloadBlob(files[0].blob, files[0].name)
      } else {
        const { zipSync } = await import('fflate')
        const entries: Record<string, Uint8Array> = {}
        for (const f of files) entries[f.name] = new Uint8Array(await f.blob.arrayBuffer())
        // PDFs are already compressed.
        const zip = zipSync(entries, { level: 0 })
        downloadBlob(new Blob([zip as BlobPart], { type: 'application/zip' }), `${this.fileName}.zip`)
      }
    })
  }

  extractPages(ids: string[]): Promise<boolean> {
    const group = this.state.doc.pages.flatMap((p, i) => (ids.includes(p.id) ? [i] : []))
    return this.splitAndDeliver([group])
  }

  chunk(size: number): number[][] {
    return chunkPages(size, this.pageCount)
  }

  destroy(): void {
    if (this.destroyed) return
    this.state.password?.resolve(null)
    this.destroyed = true
    this.onDestroy?.()
    this.assetUrls.forEach((url) => URL.revokeObjectURL(url))
    this.sources.forEach((source) => void source.pdf.loadingTask.destroy())
    this.sources.clear()
    this.assets.clear()
    this.listeners.clear()
    this.handlers.clear()
  }
}

function withoutExtension(name: string): string {
  return name.replace(/\.pdf$/i, '')
}

function sourceName(src: PdfSource): string {
  if (src instanceof File) return src.name
  if (typeof src === 'string' || src instanceof URL) {
    const last = new URL(src, location.href).pathname.split('/').at(-1)
    try {
      return decodeURIComponent(last || 'document.pdf')
    } catch {
      return last || 'document.pdf'
    }
  }
  return 'document.pdf'
}

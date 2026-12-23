import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type {
  Activities,
  ActivityEvent,
  EditorEvents,
  EditorOptions,
  ExportOptions,
  Feature,
  Locale,
  OutputFile,
  PdfEditor,
  PdfSource,
  Theme,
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
import { DownloadError, RemoteFile, checkStatus, openRemote } from './remoteFile'
import { PasswordCancelled, downloadBlob, loadFonts, newId, onPhone, openPdf, readBlob } from './resources'

/** Without the bytes: pdf.js has them already, and a second copy could be 100 MB. */
export interface Source extends Omit<SourceDoc, 'bytes'> {
  pdf: PDFDocumentProxy
  /** Set while pdf.js may still be waiting for parts of the file. */
  remote?: RemoteFile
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
  /** Two fingers are scrolling or zooming the document. */
  pinching: boolean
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
  applyTheme: ((theme: Theme) => void) | null = null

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
      pinching: false,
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
    if (options.onActivity) this.on('activity', options.onActivity)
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

  setTheme(theme: Theme): void {
    this.applyTheme?.({ ...theme, primary: theme.primary ?? this.options.primaryColor })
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

  private log<K extends keyof Activities>(name: K, detail: Activities[K]): void {
    const event = { name, time: new Date().toISOString(), document: this.fileName, detail }
    this.emit('activity', event as ActivityEvent)
  }

  /** 1-based numbers of these pages, in document order. */
  private numbersOf(ids: Iterable<string>): number[] {
    const wanted = new Set(ids)
    return this.state.doc.pages.flatMap((p, i) => (wanted.has(p.id) ? [i + 1] : []))
  }

  /**
   * Records an undoable change. Consecutive changes with the same `key` (typing, dragging)
   * become one undo step. Returns whether this started a new step.
   */
  commit(patch: Partial<DocState>, key: string | null = null): boolean {
    const isNew = key === null || key !== this.coalesceKey
    if (isNew) {
      this.past = [...this.past, this.state.doc].slice(-HISTORY_LIMIT)
    }
    this.coalesceKey = key
    this.future = []
    this.applyDoc({ ...this.state.doc, ...patch })
    return isNew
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
    this.log('history.undo', {})
  }

  redo(): void {
    const [next, ...rest] = this.future
    if (!next) return
    this.future = rest
    this.past = [...this.past, this.state.doc]
    this.coalesceKey = null
    this.applyDoc(next)
    this.log('history.redo', {})
  }

  toast(message: string, tone: 'error' | 'info' = 'error'): void {
    const id = Date.now() + Math.random()
    this.set({ toast: { id, message, tone } })
    setTimeout(() => {
      if (this.state.toast?.id === id) this.set({ toast: null })
    }, 6000)
  }

  private fail(error: unknown, message: string, operation: Activities['error']['operation']): Error {
    const wrapped = error instanceof Error ? error : new Error(String(error))
    console.error('[pdf-service]', wrapped)
    this.toast(message)
    this.emit('error', { error: wrapped })
    this.log('error', { operation, message: wrapped.message })
    return wrapped
  }

  reportCrash(error: unknown): void {
    const wrapped = error instanceof Error ? error : new Error(String(error))
    console.error('[pdf-service] the editor UI crashed', wrapped)
    this.emit('error', { error: wrapped })
    this.log('error', { operation: 'render', message: wrapped.message })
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
      this.log('document.open', { files: names, pageCount: this.pageCount })
    })
  }

  merge(src: PdfSource | PdfSource[], afterPage?: number): Promise<void> {
    if (this.pageCount === 0) return this.open(src)
    return this.enqueue(async () => {
      const { pages: added, names } = await this.loadAll(src)
      if (this.destroyed) return
      const pages = [...this.state.doc.pages]
      pages.splice(afterPage ?? pages.length, 0, ...added)
      this.commit({ pages })
      this.set({ selectedPages: added.map((p) => p.id) })
      this.emit('load', { pageCount: this.pageCount })
      this.log('document.merge', { files: names, pages: this.numbersOf(added.map((p) => p.id)) })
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
      let file: Uint8Array | RemoteFile
      try {
        file = await this.readSource(item)
        const { onUrlExpired } = this.options
        if (file instanceof RemoteFile && onUrlExpired) {
          file.renewUrl = async () => onUrlExpired(String(item))
        }
      } catch (error) {
        throw this.fail(error, this.t('errFetch', { name }), 'open')
      }
      try {
        pages.push(...(await this.addSource(file, name)))
        names.push(name)
      } catch (error) {
        if (error instanceof PasswordCancelled) throw error
        const message = error instanceof DownloadError ? 'errFetch' : 'errOpen'
        throw this.fail(error, this.t(message, { name }), 'open')
      }
    }
    return { pages, names }
  }

  private async readSource(src: PdfSource): Promise<Uint8Array | RemoteFile> {
    if (src instanceof Uint8Array) return src.slice()
    if (src instanceof ArrayBuffer) return new Uint8Array(src.slice(0))
    if (src instanceof Blob) return readBlob(src)
    // Phones only download what is looked at: the rest would take memory until it is needed.
    if (this.options.stream) return openRemote(src, this.options.fetchOptions, !onPhone)
    const response = await fetch(src, this.options.fetchOptions)
    checkStatus(response, src)
    return new Uint8Array(await response.arrayBuffer())
  }

  private async addSource(file: Uint8Array | RemoteFile, name: string): Promise<PageRef[]> {
    const { pdf, password } = await openPdf(
      file,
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
    const remote = file instanceof RemoteFile ? file : undefined
    for (let index = 0; index < pdf.numPages; index++) {
      const page = await reading(remote, pdf.getPage(index + 1)).catch((error) => {
        void pdf.loadingTask.destroy()
        throw error
      })
      pages.push({
        id: newId(),
        sourceId: id,
        index,
        view: page.view as PageRef['view'],
        baseRotation: page.rotate,
        rotation: 0,
      })
    }
    if (this.destroyed) void pdf.loadingTask.destroy() // or it would keep downloading
    if (remote) remote.onError = (error) => this.fail(error, this.t('errFetch', { name }), 'render')
    this.sources.set(id, { id, name, password, pdf, remote })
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
  duplicatePages(pages: number[]): Promise<void> {
    return this.duplicate(this.idsOf(pages))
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
    this.log('page.rotate', { pages: this.numbersOf(ids), degrees })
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
    const numbers = this.numbersOf(gone)
    this.commit({ pages: left, annotations: annotations.filter((a) => !gone.has(a.pageId)) })
    this.log('page.delete', { pages: numbers })
  }

  async duplicate(ids: string[]): Promise<void> {
    const withFields = new Set<string>()
    for (const page of this.state.doc.pages.filter((p) => ids.includes(p.id))) {
      const { pdf, remote } = this.sources.get(page.sourceId)!
      const items = await reading(remote, pdf.getPage(page.index + 1).then((p) => p.getAnnotations()))
      if (items.some((item) => item.subtype === 'Widget')) withFields.add(page.id)
    }
    if (this.destroyed) return

    // Read after waiting: the document may have changed.
    const { pages, annotations, forms } = this.state.doc
    const originals = pages.filter((p) => ids.includes(p.id))
    if (originals.length === 0) return

    // Values belong to a source, so a page with fields gets a source of its own: same file, new
    // id. Fields that span several of the copied pages stay linked among the copies.
    const newSources = new Map<string, string>()
    const newForms = { ...forms }
    const copies = originals.map((page) => {
      const copy = { ...page, id: newId() }
      if (!withFields.has(page.id)) return copy
      let sourceId = newSources.get(page.sourceId)
      if (!sourceId) {
        sourceId = newId()
        newSources.set(page.sourceId, sourceId)
        this.sources.set(sourceId, { ...this.sources.get(page.sourceId)!, id: sourceId })
        if (forms[page.sourceId]) newForms[sourceId] = { ...forms[page.sourceId] }
      }
      return { ...copy, sourceId }
    })
    const copyOf = new Map(originals.map((page, i) => [page.id, copies[i].id]))
    const newAnnotations = annotations.flatMap((a) => {
      const pageId = copyOf.get(a.pageId)
      return pageId ? [{ ...a, id: newId(), pageId }] : []
    })

    const at = pages.indexOf(originals.at(-1)!) + 1
    this.commit({
      pages: [...pages.slice(0, at), ...copies, ...pages.slice(at)],
      annotations: [...annotations, ...newAnnotations],
      forms: newForms,
    })
    const copyIds = copies.map((p) => p.id)
    this.set({ selectedPages: copyIds })
    this.log('page.duplicate', { pages: this.numbersOf(ids), copies: this.numbersOf(copyIds) })
  }

  /** Moves pages in front of `beforeId`, or to the end when it is null. */
  place(moving: Set<string>, beforeId: string | null): void {
    const all = this.state.doc.pages
    const rest = all.filter((p) => !moving.has(p.id))
    const at = beforeId ? rest.findIndex((p) => p.id === beforeId) : rest.length
    if (at < 0) return
    const pages = [...rest.slice(0, at), ...all.filter((p) => moving.has(p.id)), ...rest.slice(at)]
    if (pages.every((p, i) => p === all[i])) return
    const numbers = this.numbersOf(moving)
    this.commit({ pages })
    this.log('page.move', { pages: numbers, to: at + 1 })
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
    this.logAnnotation('annotation.add', annotation)
  }

  private logAnnotation(
    name: 'annotation.add' | 'annotation.update' | 'annotation.remove',
    { type, pageId }: Annotation,
  ): void {
    this.log(name, { type, page: this.numbersOf([pageId])[0] })
  }

  updateAnnotation(id: string, patch: Partial<Annotation>, key: string | null = null): void {
    const annotations = this.state.doc.annotations.map((a) =>
      a.id === id ? ({ ...a, ...patch } as Annotation) : a,
    )
    const isNew = this.commit({ annotations }, key)
    const changed = annotations.find((a) => a.id === id)
    if (isNew && changed) this.logAnnotation('annotation.update', changed)
  }

  removeAnnotation(id: string): void {
    const removed = this.state.doc.annotations.find((a) => a.id === id)
    if (!removed) return
    this.commit({ annotations: this.state.doc.annotations.filter((a) => a.id !== id) })
    this.logAnnotation('annotation.remove', removed)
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
    if (!annotations) return
    this.commit({ annotations })
    this.log('signature.apply-all', { pages: this.state.doc.pages.map((_, i) => i + 1) })
  }

  removeSignatureGroup(groupId: string): void {
    const { annotations } = this.state.doc
    const inGroup = (a: Annotation) => a.type === 'signature' && a.groupId === groupId
    const pages = this.numbersOf(annotations.filter(inGroup).map((a) => a.pageId))
    this.commit({ annotations: annotations.filter((a) => !inGroup(a)) })
    this.log('signature.remove-all', { pages })
  }

  setField(sourceId: string, name: string, value: FieldValue): void {
    const { forms } = this.state.doc
    const isNew = this.commit(
      { forms: { ...forms, [sourceId]: { ...forms[sourceId], [name]: value } } },
      `field:${sourceId}:${name}`,
    )
    if (isNew) this.log('form.change', { fields: [name] })
  }

  async setFormValues(values: Record<string, string | string[] | boolean>): Promise<void> {
    const forms = { ...this.state.doc.forms }
    const unknown = new Set(Object.keys(values))
    const inUse = new Set(this.state.doc.pages.map((p) => p.sourceId))
    for (const id of inUse) {
      const { pdf, remote } = this.sources.get(id)!
      const fields = await reading(remote, pdf.getFieldObjects())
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
    this.log('form.change', { fields: Object.keys(values) })
  }

  // ---- output ----

  private async build(pages: PageRef[], options: ExportOptions = {}): Promise<Blob> {
    // Taken before waiting: edits made during an export belong to the next one.
    const { annotations, forms } = this.state.doc
    // The writer is only needed here, so it is not part of the initial download.
    const [{ buildPdf }, fonts] = await Promise.all([import('../engine/build'), loadFonts()])
    const used = new Set(pages.map((p) => p.sourceId))
    const data = new Map<PDFDocumentProxy, Promise<Uint8Array>>() // copies of pages share a file
    const sources = await Promise.all(
      [...this.sources.values()]
        .filter((s) => used.has(s.id))
        .map(async ({ id, name, password, pdf, remote }): Promise<SourceDoc> => {
          if (!data.has(pdf)) {
            const all = remote ? remote.whenStreamed().then(() => pdf.getData()) : pdf.getData()
            data.set(pdf, reading(remote, all))
          }
          return { id, name, password, bytes: await data.get(pdf)! }
        }),
    )
    const result: BuildResult = await buildPdf({
      sources,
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
      this.fail(error, message, busy)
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
      this.log('document.save', { file: `${this.fileName}.pdf`, size: blob.size })
    })
    // Don't cover a warning about something that could not be written.
    if (saved && this.state.toast?.tone !== 'error') this.toast(this.t('saved'), 'info')
    return saved
  }

  download(name: string, flattenForms: boolean): Promise<boolean> {
    return this.run('export', this.t('errExport'), async () => {
      const file = `${withoutExtension(name) || 'document'}.pdf`
      const blob = await this.export({ flattenForms })
      downloadBlob(blob, file)
      this.log('document.download', { file, size: blob.size })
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
      this.log('document.split', { files: files.map((f) => f.name) })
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
    // Duplicated form pages share one open file between sources.
    new Set([...this.sources.values()].map((s) => s.pdf)).forEach((pdf) => void pdf.loadingTask.destroy())
    this.sources.clear()
    this.assets.clear()
    this.listeners.clear()
    this.handlers.clear()
  }
}

/** pdf.js waits forever for a part that cannot be downloaded. */
function reading<T>(remote: RemoteFile | undefined, job: Promise<T>): Promise<T> {
  return remote ? remote.guard(job) : job
}

function withoutExtension(name: string): string {
  return name.replace(/\.pdf$/i, '')
}

function sourceName(src: PdfSource): string {
  if (src instanceof File) return src.name
  if (typeof src === 'string' || src instanceof URL) {
    const url = new URL(src, location.href)
    if (url.protocol === 'data:') return 'document.pdf' // the path would be file content
    const last = url.pathname.split('/').at(-1)
    try {
      return decodeURIComponent(last || 'document.pdf')
    } catch {
      return last || 'document.pdf'
    }
  }
  return 'document.pdf'
}

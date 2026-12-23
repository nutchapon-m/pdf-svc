import fontkit from '@cantoo/fontkit'
import {
  BlendMode,
  EncryptedPDFError,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFObjectCopier,
  PDFPage,
  PDFPageLeaf,
  PDFRef,
  PDFString,
  beginText,
  concatTransformationMatrix,
  degrees,
  drawObject,
  endText,
  moveText,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  fill,
  rgb,
  scale,
  setFillingColor,
  setFontAndSize,
  setGraphicsState,
  type PDFFont,
  type PDFImage,
  type PDFOperator,
} from '@cantoo/pdf-lib'
import { saveInParts, shared } from './bytes'
import { fillForm, hasForm, pruneFields, refsIn } from './forms'
import { baselineOffset, shapedText, unsupportedCharacters } from './text'
import {
  LINE_HEIGHT,
  type Annotation,
  type BuildInput,
  type BuildResult,
  type BuildWarning,
  type PageRef,
  type SourceDoc,
} from './types'

/** Document-level entries worth keeping from the first source: bookmarks, layers, language. */
const CATALOG_KEYS = ['Outlines', 'Dests', 'Names', 'OCProperties', 'Lang', 'ViewerPreferences']

async function loadSource(source: SourceDoc): Promise<PDFDocument> {
  const options = { updateMetadata: false }
  const bytes = shared(source.bytes)
  if (source.password !== undefined) {
    return PDFDocument.load(bytes, { ...options, password: source.password })
  }
  try {
    return await PDFDocument.load(bytes, options)
  } catch (error) {
    // Files with only an owner password open with an empty user password.
    if (error instanceof EncryptedPDFError) {
      return PDFDocument.load(bytes, { ...options, password: '' })
    }
    throw error
  }
}

/** Produces a PDF from the working state. Pure: inputs are not modified. */
export async function buildPdf(input: BuildInput): Promise<BuildResult> {
  if (input.pages.length === 0) throw new Error('Cannot build a PDF with no pages')

  const warnings: BuildWarning[] = []
  const out = await PDFDocument.create()
  out.registerFontkit(fontkit as never)

  const usedSources = input.sources.filter((s) => input.pages.some((p) => p.sourceId === s.id))
  const copiedPages = new Map<string, PDFPage>()
  const fields = new FieldCollector(out)

  for (const [i, source] of usedSources.entries()) {
    const wanted = input.pages.filter((p) => p.sourceId === source.id)
    const pages = await copySource(out, source, wanted, input, i === 0, fields, warnings)
    for (const [id, page] of pages) copiedPages.set(id, page)
  }
  fields.finish()

  const draw = new Painter(out, input, warnings)
  for (const ref of input.pages) {
    const page = copiedPages.get(ref.id)
    if (!page) throw new Error(`Page ${ref.index + 1} is missing from its source`)
    out.addPage(page)
    page.setRotation(degrees((ref.baseRotation + ref.rotation) % 360))
    const annotations = input.annotations.filter((a) => a.pageId === ref.id)
    for (const annotation of annotations) await draw.annotation(page, ref, annotation)
  }

  out.setProducer('pdf-service')
  out.setModificationDate(new Date())
  // Appearances were generated above with a Thai-capable font; don't let pdf-lib redo them.
  return { parts: await saveInParts(out), warnings }
}

async function copySource(
  out: PDFDocument,
  source: SourceDoc,
  wanted: PageRef[],
  input: BuildInput,
  primary: boolean,
  fields: FieldCollector,
  warnings: BuildWarning[],
): Promise<Map<string, PDFPage>> {
  const src = await loadSource(source)

  if (hasForm(src)) {
    const values = input.forms[source.id] ?? {}
    if (Object.keys(values).length > 0 || input.flattenForms) {
      src.registerFontkit(fontkit as never)
      const font = await src.embedFont(input.fonts.regular, { subset: true })
      fillForm(src, values, font, !!input.flattenForms, warnings)
      if (input.flattenForms) src.getForm().flatten({ updateFieldAppearances: false })
    }
  }
  await src.flush()

  // Form fields, links and bookmarks point at pages. Without this, copying a kept page would
  // drag deleted pages (and their content) into the new file through those references.
  const srcPages = src.getPages()
  const keep = new Set(wanted.map((p) => p.index))
  const keptAnnots = new Set<PDFRef>()
  const droppedAnnots: PDFRef[] = []
  srcPages.forEach((page, index) => {
    const annots = page.node.Annots()
    const refs = annots instanceof PDFArray ? refsIn(annots) : []
    if (keep.has(index)) refs.forEach((ref) => keptAnnots.add(ref))
    else droppedAnnots.push(...refs)
  })
  const fieldRefs = input.flattenForms ? [] : pruneFields(src, keptAnnots)
  for (const ref of droppedAnnots) if (!keptAnnots.has(ref)) src.context.assign(ref, PDFNull)
  srcPages.forEach((page, index) => {
    if (!keep.has(index)) src.context.assign(page.ref, PDFNull)
  })

  const copier = PDFObjectCopier.for(src.context, out.context)
  const result = new Map<string, PDFPage>()
  const used = new Set<number>()
  for (const { id, index } of wanted) {
    const srcPage = srcPages[index]
    if (!srcPage) continue
    // Copy by reference so that links and widgets resolve to this same page object.
    let ref = copier.copy(srcPage.ref)
    if (used.has(index)) ref = duplicatePage(out, ref)
    used.add(index)
    const leaf = out.context.lookup(ref)
    if (!(leaf instanceof PDFPageLeaf)) throw new Error(`Page ${index + 1} is not readable`)
    // Pages may share one /Contents array; drawing on one must not touch the others.
    const contents = leaf.lookup(PDFName.of('Contents'))
    if (contents instanceof PDFArray) {
      leaf.set(PDFName.of('Contents'), contents.clone(out.context))
    }
    result.set(id, PDFPage.of(leaf, ref, out))
  }

  if (fieldRefs.length > 0) {
    const form = src.catalog.lookup(PDFName.of('AcroForm'), PDFDict)
    fields.add(copier, form, fieldRefs)
  }
  if (primary) copyDocumentInfo(src, out, copier)
  return result
}

/** A second page object showing the same content. Fonts and images are shared, not repeated. */
function duplicatePage(out: PDFDocument, original: PDFRef): PDFRef {
  const { context } = out
  const page = context.lookup(original, PDFDict).clone(context)
  const ref = context.register(page)
  page.delete(PDFName.of('B')) // article threads list each page once
  const annots = page.lookup(PDFName.of('Annots'))
  if (!(annots instanceof PDFArray)) return ref

  // An annotation may belong to one page only.
  const copies = new Map<PDFRef, PDFRef>([[original, ref]])
  const dicts: PDFDict[] = []
  const list = annots.asArray().map((item) => {
    const dict = context.lookup(item)
    if (!(dict instanceof PDFDict)) return item
    const copy = dict.clone(context)
    dicts.push(copy)
    const copyRef = context.register(copy)
    if (item instanceof PDFRef) copies.set(item, copyRef)
    return copyRef
  })
  // Comments and their pop-ups point at each other and at their page.
  for (const dict of dicts) {
    for (const [key, value] of dict.entries()) {
      const copy = value instanceof PDFRef && copies.get(value)
      if (copy) dict.set(key, copy)
    }
  }
  page.set(PDFName.of('Annots'), context.obj(list))
  return ref
}

function copyDocumentInfo(src: PDFDocument, out: PDFDocument, copier: PDFObjectCopier): void {
  for (const key of CATALOG_KEYS) {
    const value = src.catalog.get(PDFName.of(key))
    if (!value) continue
    try {
      out.catalog.set(PDFName.of(key), copier.copy(value))
    } catch (error) {
      console.warn(`[pdf-service] could not keep /${key}`, error)
    }
  }
  try {
    const title = src.getTitle()
    const author = src.getAuthor()
    const subject = src.getSubject()
    if (title) out.setTitle(title)
    if (author) out.setAuthor(author)
    if (subject) out.setSubject(subject)
  } catch {
    // Malformed metadata is not worth failing an export over.
  }
}

/** Rebuilds one /AcroForm out of the fields of several files. */
class FieldCollector {
  private readonly out: PDFDocument
  private readonly refs: PDFRef[] = []
  private readonly names = new Set<string>()
  private resources: PDFDict | undefined
  private defaultAppearance: PDFString | PDFHexString | undefined

  constructor(out: PDFDocument) {
    this.out = out
  }

  add(copier: PDFObjectCopier, form: PDFDict, refs: PDFRef[]): void {
    const T = PDFName.of('T')
    for (const ref of refs) {
      const copied = copier.copy(ref)
      const dict = this.out.context.lookup(copied, PDFDict)
      const rawName = dict.lookup(T)
      const name =
        rawName instanceof PDFString || rawName instanceof PDFHexString ? rawName.decodeText() : ''
      // Same-named fields in different files are unrelated; sharing a name would link their values.
      let unique = name
      for (let n = 2; this.names.has(unique); n++) unique = `${name}_${n}`
      this.names.add(unique)
      if (unique !== name) dict.set(T, PDFHexString.fromText(unique))
      this.refs.push(copied)
    }

    const DR = form.lookup(PDFName.of('DR'))
    if (DR instanceof PDFDict) {
      const copied = copier.copy(DR)
      if (!this.resources) this.resources = copied
      else this.mergeFonts(this.resources, copied)
    }
    const DA = form.lookup(PDFName.of('DA'))
    if (!this.defaultAppearance && (DA instanceof PDFString || DA instanceof PDFHexString)) {
      this.defaultAppearance = DA
    }
  }

  private mergeFonts(target: PDFDict, extra: PDFDict): void {
    const key = PDFName.of('Font')
    const from = extra.lookup(key)
    if (!(from instanceof PDFDict)) return
    const into = target.lookup(key)
    if (!(into instanceof PDFDict)) {
      target.set(key, from)
      return
    }
    for (const [name, font] of from.entries()) if (!into.has(name)) into.set(name, font)
  }

  finish(): void {
    if (this.refs.length === 0) return
    const { context, catalog } = this.out
    const form = context.obj({}) as PDFDict
    form.set(PDFName.of('Fields'), context.obj(this.refs))
    if (this.resources) form.set(PDFName.of('DR'), this.resources)
    if (this.defaultAppearance) form.set(PDFName.of('DA'), this.defaultAppearance)
    catalog.set(PDFName.of('AcroForm'), context.register(form))
  }
}

function parseColor(hex: string) {
  const match = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  if (!match) throw new Error(`Expected a #rrggbb colour, got "${hex}"`)
  const [r, g, b] = match.slice(1).map((part) => parseInt(part, 16) / 255)
  return rgb(r, g, b)
}

class Painter {
  private readonly out: PDFDocument
  private readonly input: BuildInput
  private readonly warnings: BuildWarning[]
  private readonly fonts = new Map<boolean, PDFFont>()
  private readonly images = new Map<string, PDFImage>()

  constructor(out: PDFDocument, input: BuildInput, warnings: BuildWarning[]) {
    this.out = out
    this.input = input
    this.warnings = warnings
  }

  async annotation(page: PDFPage, ref: PageRef, a: Annotation): Promise<void> {
    const [x0, , , y1] = ref.view
    // Local frame: origin at the box centre, y up. `rot` is clockwise on screen.
    const angle = (-a.rot * Math.PI) / 180
    const cos = Math.cos(angle)
    const sin = Math.sin(angle)
    page.pushOperators(
      pushGraphicsState(),
      concatTransformationMatrix(cos, sin, -sin, cos, x0 + a.cx, y1 - a.cy),
      ...(await this.body(page, a)),
      popGraphicsState(),
    )
  }

  private async body(page: PDFPage, a: Annotation): Promise<PDFOperator[]> {
    const left = -a.w / 2
    const top = a.h / 2

    if (a.type === 'highlight') {
      const state = page.node.newExtGState(
        'Highlight',
        this.out.context.obj({ Type: 'ExtGState', BM: BlendMode.Multiply }),
      )
      return [
        setGraphicsState(state),
        setFillingColor(parseColor(a.color)),
        ...a.rects.flatMap((r) => [
          rectangle(left + r.x * a.w, top - (r.y + r.h) * a.h, r.w * a.w, r.h * a.h),
          fill(),
        ]),
      ]
    }

    if (a.type === 'text') {
      const font = await this.font(a.bold)
      const bad = unsupportedCharacters(font, a.text)
      if (bad.length) {
        this.warnings.push({ code: 'unsupported-characters', detail: bad.join(' ') })
      }
      const key = page.node.newFontDictionary(font.name, font.ref)
      const firstBaseline = top - baselineOffset(font, a.size, LINE_HEIGHT)
      return [
        beginText(),
        setFillingColor(parseColor(a.color)),
        setFontAndSize(key, a.size),
        moveText(left, firstBaseline),
        ...a.text.split('\n').flatMap((line, i) => [
          ...(i > 0 ? [moveText(0, -a.size * LINE_HEIGHT)] : []),
          ...shapedText(this.out.context, font, line, a.size),
        ]),
        endText(),
      ]
    }

    const image = await this.image(a.assetId)
    const key = page.node.newXObject('Image', image.ref)
    return [
      concatTransformationMatrix(1, 0, 0, 1, left, -a.h / 2),
      scale(a.w, a.h),
      drawObject(key),
    ]
  }

  private async font(bold: boolean): Promise<PDFFont> {
    let font = this.fonts.get(bold)
    if (!font) {
      const bytes = bold ? this.input.fonts.bold : this.input.fonts.regular
      font = await this.out.embedFont(bytes, { subset: true })
      this.fonts.set(bold, font)
    }
    return font
  }

  private async image(id: string): Promise<PDFImage> {
    let image = this.images.get(id)
    if (!image) {
      const asset = this.input.assets.find((a) => a.id === id)
      if (!asset) throw new Error(`Image ${id} is missing`)
      image =
        asset.mime === 'image/png'
          ? await this.out.embedPng(asset.bytes)
          : await this.out.embedJpg(asset.bytes)
      this.images.set(id, image)
    }
    return image
  }
}

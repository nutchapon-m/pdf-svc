import { readFileSync } from 'node:fs'
import { PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from '@cantoo/pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { describe, expect, it } from 'vitest'
import { copyBox, displaySize, toDisplay, toPage, totalRotation, visibleArea } from '../src/core/geometry'
import { toLocale } from '../src/core/i18n'
import { saveInParts, shared } from '../src/engine/bytes'
import { buildPdf as buildParts } from '../src/engine/build'
import { chunkPages, parseRanges } from '../src/engine/ranges'
import type { BuildInput, PageRef, SourceDoc, TextAnnotation } from '../src/engine/types'

const font = (name: string) =>
  new Uint8Array(readFileSync(`node_modules/@expo-google-fonts/sarabun/${name}`))
const fonts = {
  regular: font('400Regular/Sarabun_400Regular.ttf'),
  bold: font('700Bold/Sarabun_700Bold.ttf'),
}
const PNG = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='),
  (c) => c.charCodeAt(0),
)

async function buildPdf(input: BuildInput) {
  const before = input.sources.map((s) => s.bytes.slice())
  const { parts, warnings } = await buildParts(input)
  // The writer works on the memory of the sources, which the editor may use again.
  input.sources.forEach((s, i) => expect(Buffer.compare(s.bytes, before[i])).toBe(0))
  return { bytes: new Uint8Array(Buffer.concat(parts)), warnings }
}

async function makeSource(id: string, labels: string[], form = false): Promise<SourceDoc> {
  const doc = await PDFDocument.create()
  doc.setTitle(`Title ${id}`)
  const pages = labels.map((label) => {
    const page = doc.addPage([400, 600])
    page.drawText(label, { x: 50, y: 500, size: 20 })
    return page
  })
  if (form) {
    const f = doc.getForm()
    const name = f.createTextField('person.name')
    // One field with a widget on every page: the case that drags deleted pages along.
    pages.forEach((page) => name.addToPage(page, { x: 50, y: 400, width: 200, height: 24 }))
    const note = f.createTextField('note')
    note.enableMultiline()
    note.addToPage(pages[0], { x: 50, y: 250, width: 120, height: 100 })
    f.createCheckBox('agree').addToPage(pages[0], { x: 50, y: 220, width: 16, height: 16 })
    const radio = f.createRadioGroup('size')
    radio.addOptionToPage('S', pages[0], { x: 50, y: 190, width: 16, height: 16 })
    radio.addOptionToPage('L', pages[0], { x: 80, y: 190, width: 16, height: 16 })
    const city = f.createDropdown('city')
    city.setOptions(['Bangkok', 'Phuket'])
    city.addToPage(pages[0], { x: 50, y: 150, width: 120, height: 20 })
    const secret = f.createTextField('secret')
    secret.setText('SECRETVALUE')
    secret.addToPage(pages.at(-1)!, { x: 50, y: 100, width: 120, height: 20 })
  }
  return { id, name: `${id}.pdf`, bytes: await doc.save() }
}

const page = (sourceId: string, index: number, extra: Partial<PageRef> = {}): PageRef => ({
  id: `${sourceId}:${index}`,
  sourceId,
  index,
  view: [0, 0, 400, 600],
  baseRotation: 0,
  rotation: 0,
  ...extra,
})
const input = (partial: Partial<BuildInput>): BuildInput => ({
  sources: [],
  pages: [],
  annotations: [],
  forms: {},
  assets: [],
  fonts,
  ...partial,
})
const text = (pageId: string, value: string, extra: Partial<TextAnnotation> = {}): TextAnnotation => ({
  id: 't', type: 'text', pageId, text: value, size: 20, color: '#112233', bold: false,
  cx: 150, cy: 100, w: 200, h: 30, rot: 0, ...extra,
})

async function readPages(bytes: Uint8Array): Promise<string[]> {
  const pdf = await getDocument({ data: bytes.slice(), verbosity: 0 }).promise
  const result: string[] = []
  for (let i = 1; i <= pdf.numPages; i++) {
    const content = await (await pdf.getPage(i)).getTextContent()
    result.push(content.items.map((item) => ('str' in item ? item.str : '')).join(''))
  }
  await pdf.loadingTask.destroy()
  return result
}

/** Everything in the file, with streams decompressed, for "is this really gone?" checks. */
function dump(doc: PDFDocument): string {
  return doc.context
    .enumerateIndirectObjects()
    .map(([, object]) =>
      object instanceof PDFRawStream && !object.dict.has(PDFName.of('Length1'))
        ? object.dict.toString() + new TextDecoder('latin1').decode(decodePDFRawStream(object).decode())
        : object.toString(),
    )
    .join('\n')
}
const hex = (s: string) => Buffer.from(s, 'latin1').toString('hex').toUpperCase()

describe('page operations', () => {
  it('merges, reorders and rotates', async () => {
    const a = await makeSource('a', ['A1', 'A2'])
    const b = await makeSource('b', ['B1'])
    const { bytes } = await buildPdf(
      input({ sources: [a, b], pages: [page('b', 0), page('a', 1, { baseRotation: 270, rotation: 180 }), page('a', 0)] }),
    )
    expect(await readPages(bytes)).toEqual(['B1', 'A2', 'A1'])
    const out = await PDFDocument.load(bytes)
    expect(out.getPages().map((p) => p.getRotation().angle)).toEqual([0, 90, 0])
    expect(out.getTitle()).toBe('Title a')
  })

  it('leaves nothing of a deleted page in the file', async () => {
    const a = await makeSource('a', ['KEEP', 'REMOVED'], true)
    const { bytes } = await buildPdf(input({ sources: [a], pages: [page('a', 0)] }))
    const out = await PDFDocument.load(bytes)
    const all = dump(out)
    expect(all).toContain(hex('KEEP'))
    expect(all).not.toContain(hex('REMOVED'))
    expect(all).not.toContain('SECRETVALUE')
    expect(all).not.toContain(hex('SECRETVALUE'))
    expect(all.match(/\/Type \/Page\b(?!s)/g)).toHaveLength(1)
    expect(out.getForm().getFields().map((f) => f.getName())).not.toContain('secret')
  })

  it('duplicates a page without repeating its content or linking the two', async () => {
    const doc = await PDFDocument.create()
    const original = doc.addPage([400, 600])
    original.drawText('ORIGINAL', { x: 50, y: 500, size: 20 })
    const link = doc.context.register(
      doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 9, 9], P: original.ref }),
    )
    original.node.addAnnot(link)
    const a = { id: 'a', name: 'a.pdf', bytes: await doc.save() }
    const { bytes } = await buildPdf(
      input({
        sources: [a],
        pages: [page('a', 0), page('a', 0, { id: 'copy', rotation: 90 }), page('a', 0, { id: 'copy2' })],
        annotations: [text('copy', 'NOTE')],
      }),
    )
    const [first, second, third] = await readPages(bytes)
    expect([first, third]).toEqual(['ORIGINAL', 'ORIGINAL'])
    expect(second).toContain('NOTE')
    const out = await PDFDocument.load(bytes)
    expect(out.getPages().map((p) => p.getRotation().angle)).toEqual([0, 90, 0])
    expect(dump(out).split(hex('ORIGINAL'))).toHaveLength(2)
    const annots = out.getPages().map((p) => p.node.Annots()!.get(0))
    expect(new Set(annots).size).toBe(3)
    out.getPages().forEach((p, i) => {
      expect(out.context.lookup(annots[i], PDFDict).get(PDFName.of('P'))).toBe(p.ref)
    })
  })

  it('refuses to build an empty document', async () => {
    await expect(buildPdf(input({}))).rejects.toThrow('no pages')
  })
})

describe('forms', () => {
  const thai = 'กตัญญู ที่ปรึกษา'

  it('fills every field type and keeps the form editable', async () => {
    const a = await makeSource('a', ['P1', 'P2'], true)
    const { bytes, warnings } = await buildPdf(
      input({
        sources: [a],
        pages: [page('a', 0), page('a', 1)],
        forms: { a: { 'person.name': thai, note: 'ข้อความยาวมากที่ต้องตัดบรรทัดเอง', agree: 'Yes', size: await onValue(a, 'L'), city: ['Phuket'] } },
      }),
    )
    expect(warnings).toEqual([])
    const form = (await PDFDocument.load(bytes)).getForm()
    expect(form.getTextField('person.name').getText()).toBe(thai)
    expect(form.getTextField('secret').getText()).toBe('SECRETVALUE')
    expect(form.getCheckBox('agree').isChecked()).toBe(true)
    expect(form.getRadioGroup('size').getSelected()).toBe('L')
    expect(form.getDropdown('city').getSelected()).toEqual(['Phuket'])
  })

  it('accepts radio values as reported by pdf.js', async () => {
    const a = await makeSource('a', ['P1'], true)
    const pdf = await getDocument({ data: a.bytes.slice(), verbosity: 0 }).promise
    const widgets = await (await pdf.getPage(1)).getAnnotations()
    const large = widgets.filter((w) => w.fieldName === 'size')[1]
    await pdf.loadingTask.destroy()
    const { bytes, warnings } = await buildPdf(
      input({ sources: [a], pages: [page('a', 0)], forms: { a: { size: large.buttonValue } } }),
    )
    expect(warnings).toEqual([])
    const saved = await PDFDocument.load(bytes)
    expect(saved.getForm().getRadioGroup('size').getSelected()).toBe('L')

    // The saved file must also show the choice when it is opened again.
    const again = await getDocument({ data: bytes, verbosity: 0 }).promise
    const reread = (await (await again.getPage(1)).getAnnotations()).filter((w) => w.fieldName === 'size')
    expect(reread.map((w) => w.fieldValue === w.buttonValue)).toEqual([false, true])
  })

  it('flattens fields into page content', async () => {
    const a = await makeSource('a', ['P1'], true)
    const { bytes } = await buildPdf(
      input({ sources: [a], pages: [page('a', 0)], forms: { a: { 'person.name': 'Somchai' } }, flattenForms: true }),
    )
    expect((await PDFDocument.load(bytes)).getForm().getFields()).toHaveLength(0)
    expect((await readPages(bytes))[0]).toContain('Somchai')
  })

  it('renames clashing fields when merging', async () => {
    const a = await makeSource('a', ['A'], true)
    const b = await makeSource('b', ['B'], true)
    const { bytes } = await buildPdf(
      input({
        sources: [a, b],
        pages: [page('a', 0), page('b', 0)],
        forms: { a: { 'person.name': 'one' }, b: { 'person.name': 'two' } },
      }),
    )
    const form = (await PDFDocument.load(bytes)).getForm()
    expect(form.getTextField('person.name').getText()).toBe('one')
    expect(form.getTextField('person_2.name').getText()).toBe('two')
  })

  it('keeps a duplicated form page independent', async () => {
    const a = await makeSource('a', ['A', 'LAST'], true)
    const { bytes, warnings } = await buildPdf(
      input({
        sources: [a, { ...a, id: 'copy' }], // what the editor does for pages with fields
        pages: [page('a', 0), page('copy', 0), page('a', 1)],
        forms: { a: { note: 'one' }, copy: { note: 'two' } },
      }),
    )
    expect(warnings).toEqual([])
    expect((await readPages(bytes)).map((t) => t.slice(0, 4))).toEqual(['A', 'A', 'LAST'])
    const form = (await PDFDocument.load(bytes)).getForm()
    expect(form.getTextField('note').getText()).toBe('one')
    expect(form.getTextField('note_2').getText()).toBe('two')
  })

  it('reports unknown fields instead of failing', async () => {
    const a = await makeSource('a', ['A'], true)
    const { warnings } = await buildPdf(
      input({ sources: [a], pages: [page('a', 0)], forms: { a: { nope: 'x' } } }),
    )
    expect(warnings).toEqual([{ code: 'field-failed', detail: 'nope' }])
  })
})

async function onValue(source: SourceDoc, option: string): Promise<string> {
  const radio = (await PDFDocument.load(source.bytes)).getForm().getRadioGroup('size')
  const index = radio.getOptions().indexOf(option)
  return radio.acroField.getOnValues()[index].decodeText()
}

describe('annotations', () => {
  it('writes searchable Thai text', async () => {
    const a = await makeSource('a', [''])
    const { bytes, warnings } = await buildPdf(
      input({ sources: [a], pages: [page('a', 0)], annotations: [text('a:0', 'สวัสดี Hello\nบรรทัดสอง', { bold: true })] }),
    )
    expect(warnings).toEqual([])
    const [content] = await readPages(bytes)
    expect(content).toContain('สวัสดี Hello')
    expect(content).toContain('บรรทัดสอง')
  })

  it('places text relative to the visible box', async () => {
    const a = await makeSource('a', [''])
    const { bytes } = await buildPdf(
      input({
        sources: [a],
        pages: [page('a', 0, { view: [10, 20, 390, 580] })],
        annotations: [text('a:0', 'X')],
      }),
    )
    const pdf = await getDocument({ data: bytes, verbosity: 0 }).promise
    const { items } = await (await pdf.getPage(1)).getTextContent()
    const item = items.find((i) => 'str' in i && i.str === 'X') as { transform: number[] }
    expect(item.transform[4]).toBeCloseTo(10 + 150 - 100)
    // Box top is 580 - 85 = 495; the baseline sits inside the 30pt line below it.
    expect(item.transform[5]).toBeGreaterThan(465)
    expect(item.transform[5]).toBeLessThan(495)
  })

  it('warns about characters the font cannot draw', async () => {
    const a = await makeSource('a', [''])
    const { warnings } = await buildPdf(
      input({ sources: [a], pages: [page('a', 0)], annotations: [text('a:0', 'ok 漢')] }),
    )
    expect(warnings).toEqual([{ code: 'unsupported-characters', detail: '漢' }])
  })

  it('embeds images, signatures and highlights', async () => {
    const a = await makeSource('a', [''])
    const box = { pageId: 'a:0', cx: 100, cy: 100, w: 50, h: 20, rot: 90 }
    const { bytes } = await buildPdf(
      input({
        sources: [a],
        pages: [page('a', 0)],
        assets: [{ id: 'img', bytes: PNG, mime: 'image/png', width: 1, height: 1 }],
        annotations: [
          { id: '1', type: 'image', assetId: 'img', ...box },
          { id: '2', type: 'signature', assetId: 'img', ...box },
          { id: '3', type: 'highlight', color: '#ffee00', rects: [{ x: 0, y: 0, w: 1, h: 1 }], ...box },
        ],
      }),
    )
    const all = dump(await PDFDocument.load(bytes))
    expect(all.match(/\/Subtype \/Image/g)?.length).toBeGreaterThanOrEqual(1)
    expect(all).toContain('/BM /Multiply')
  })
})

describe('encrypted sources', () => {
  it.each([{ userPassword: 'pw', password: 'pw' }, { userPassword: '', password: undefined }])(
    'opens with user password "$userPassword"',
    async ({ userPassword, password }) => {
      const a = await makeSource('a', ['LOCKED'])
      const doc = await PDFDocument.load(a.bytes)
      doc.encrypt({ userPassword, ownerPassword: 'owner' })
      const { bytes } = await buildPdf(
        input({ sources: [{ ...a, bytes: await doc.save(), password }], pages: [page('a', 0)] }),
      )
      expect(await readPages(bytes)).toEqual(['LOCKED'])
    },
  )
})

describe('saving in parts', () => {
  it('gives the same file as pdf-lib, without copying large streams', async () => {
    const scan = Uint8Array.from({ length: 300_000 }, (_, i) => (i * 31) % 256)
    const make = async () => {
      const doc = await PDFDocument.create()
      const stream = doc.context.stream(scan, { Type: 'XObject' })
      doc.addPage().node.setXObject(PDFName.of('Scan'), doc.context.register(stream))
      return doc.save()
    }
    const bytes = await make()
    const load = () => PDFDocument.load(shared(bytes), { updateMetadata: false })
    const parts = await saveInParts(await load())
    const expected = await (await load()).save({ updateFieldAppearances: false })
    expect(Buffer.compare(Buffer.concat(parts), expected)).toBe(0)
    expect(parts.find((p) => p.length === scan.length)?.buffer).toBe(bytes.buffer)
  })
})

describe('ranges', () => {
  it('parses ranges', () => {
    expect(parseRanges('1-3, 5,8-', 9)).toEqual([[0, 1, 2], [4], [7, 8]])
  })
  it.each(['', '0', '3-1', '10', 'a', '1--2'])('rejects "%s"', (value) => {
    expect(() => parseRanges(value, 9)).toThrow(RangeError)
  })
  it('chunks pages', () => {
    expect(chunkPages(2, 5)).toEqual([[0, 1], [2, 3], [4]])
  })
})

describe('copying a signature to other pages', () => {
  const sized = (w: number, h: number, baseRotation = 0, rotation = 0) =>
    page('a', 0, { view: [0, 0, w, h], baseRotation, rotation })
  const a4 = sized(595, 842)
  // 20 pt from the right edge, 30 pt from the bottom.
  const box = { cx: 595 - 20 - 60, cy: 842 - 30 - 25, w: 120, h: 50, rot: 0 }
  const shown = (b: typeof box, p: PageRef) => ({ ...toDisplay({ x: b.cx, y: b.cy }, p), rot: (b.rot + totalRotation(p)) % 360 })

  it('converts points both ways at every rotation', () => {
    for (const r of [0, 90, 180, 270]) {
      const p = sized(400, 600, r)
      const back = toDisplay(toPage({ x: 30, y: 70 }, p), p)
      expect(back).toEqual({ x: 30, y: 70 })
    }
  })

  it('keeps the exact place on pages of the same size', () => {
    const copy = copyBox(box, a4, sized(595, 842))
    expect(copy.cx).toBeCloseTo(box.cx)
    expect(copy.cy).toBeCloseTo(box.cy)
    expect(copy).toMatchObject({ w: 120, h: 50, rot: 0 })
  })

  it('looks upright and in the same place on rotated pages', () => {
    for (const r of [90, 180, 270]) {
      // Stored so that it is shown as A4 portrait once rotated.
      const target = r === 180 ? sized(595, 842, 180) : sized(842, 595, 0, r)
      const at = shown(copyBox(box, a4, target), target)
      expect(at.x).toBeCloseTo(box.cx)
      expect(at.y).toBeCloseTo(box.cy)
      expect(at.rot).toBe(0)
    }
  })

  it('stays inside smaller and landscape pages', () => {
    for (const target of [sized(842, 595), sized(300, 400), sized(100, 100), sized(300, 400, 90)]) {
      const copy = copyBox(box, a4, target)
      const at = shown(copy, target)
      const size = displaySize(target)
      expect(at.x - copy.w / 2).toBeGreaterThanOrEqual(-0.001)
      expect(at.x + copy.w / 2).toBeLessThanOrEqual(size.w + 0.001)
      expect(at.y - copy.h / 2).toBeGreaterThanOrEqual(-0.001)
      expect(at.y + copy.h / 2).toBeLessThanOrEqual(size.h + 0.001)
      expect(copy.w / copy.h).toBeCloseTo(2.4)
    }
  })
})

describe('language', () => {
  it('accepts browser-style tags and falls back to Thai', () => {
    expect(['en', 'en-US', 'EN', 'th', 'th-TH', 'fr', '', undefined].map(toLocale)).toEqual([
      'en', 'en', 'en', 'th', 'th', 'th', 'th', 'th',
    ])
  })
})

describe('visible part of a page', () => {
  const view = { left: 0, top: 0, width: 400, height: 800 }
  // A 500 x 1000 pt page at 4x, scrolled 400 px right and 1000 px down.
  const page = { left: -400, top: -1000, width: 2000, height: 4000 }
  const size = { w: 500, h: 1000 }

  it('is given in points', () => {
    expect(visibleArea(page, view, size)).toEqual({ x: 100, y: 250, w: 100, h: 200 })
  })
  it('grows by the margin but stays on the page', () => {
    expect(visibleArea(page, view, size, 0.125)).toEqual({ x: 87.5, y: 225, w: 125, h: 250 })
    expect(visibleArea({ ...page, left: 0, top: 0 }, view, size, 0.125)).toEqual({ x: 0, y: 0, w: 112.5, h: 225 })
  })
  it('is null when the page is out of view', () => {
    expect(visibleArea({ ...page, top: 900 }, view, size)).toBeNull()
  })
})

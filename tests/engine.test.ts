import { readFileSync } from 'node:fs'
import { PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from '@cantoo/pdf-lib'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { describe, expect, it } from 'vitest'
import { buildPdf } from '../src/engine/build'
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

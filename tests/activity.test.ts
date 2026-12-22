import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ActivityEvent } from '../src/api'
import { EditorCore } from '../src/core/editor'
import type { PageRef } from '../src/engine/types'

// The real module needs a browser: it sets up pdf.js workers and fonts on import.
vi.mock('../src/core/resources', () => ({ newId: () => crypto.randomUUID() }))

const pages = ['a', 'b', 'c'].map(
  (id, index): PageRef => ({ id, sourceId: 's', index, view: [0, 0, 400, 600], baseRotation: 0, rotation: 0 }),
)
const box = { cx: 50, cy: 50, w: 40, h: 20, rot: 0 }

describe('activity log', () => {
  let events: ActivityEvent[]
  let editor: EditorCore
  const summary = () => events.map((e) => [e.name, e.detail])

  beforeEach(() => {
    events = []
    editor = new EditorCore({ target: '#x', fileName: 'contract.pdf', onActivity: (e) => events.push(e) })
    editor.set({ doc: { pages, annotations: [], forms: {} } })
  })

  it('reports page work with the numbers the user saw', () => {
    editor.rotatePages([2], 90)
    editor.movePages([3], 1)
    editor.deletePages([1, 2])
    editor.undo()
    editor.redo()
    expect(summary()).toEqual([
      ['page.rotate', { pages: [2], degrees: 90 }],
      ['page.move', { pages: [3], to: 1 }],
      ['page.delete', { pages: [1, 2] }],
      ['history.undo', {}],
      ['history.redo', {}],
    ])
    expect(events[0].document).toBe('contract')
    expect(new Date(events[0].time).toISOString()).toBe(events[0].time)
  })

  it('duplicates pages with their items, apart from the originals', async () => {
    const pdf = (subtype: string) => ({ getPage: async () => ({ getAnnotations: async () => [{ subtype }] }) })
    editor.sources.set('s', { id: 's', name: 's.pdf', bytes: new Uint8Array(), pdf: pdf('Widget') as never })
    editor.setField('s', 'salary', '1')
    editor.addAnnotation({ id: 'g', pageId: 'b', type: 'signature', assetId: 'x', ...box })
    events.length = 0
    await editor.duplicatePages([1, 2])
    const { doc } = editor.state
    expect(doc.pages.map((p) => p.index)).toEqual([0, 1, 0, 1, 2])
    expect(new Set(doc.pages.map((p) => p.id)).size).toBe(5)
    expect(doc.annotations.map((a) => a.pageId)).toEqual(['b', doc.pages[3].id])
    expect(summary()).toEqual([['page.duplicate', { pages: [1, 2], copies: [3, 4] }]])

    const copy = doc.pages[2].sourceId
    expect(copy).not.toBe('s')
    expect(doc.pages[3].sourceId).toBe(copy)
    editor.setField(copy, 'salary', '2')
    expect(editor.state.doc.forms).toEqual({ s: { salary: '1' }, [copy]: { salary: '2' } })
    editor.undo()
    editor.undo()
    expect(editor.pageCount).toBe(3)
  })

  it('stays silent when nothing changed', () => {
    editor.movePages([1], 1)
    editor.undo()
    editor.removeAnnotation('nope')
    expect(events).toEqual([])
  })

  it('logs typing once and never the typed value', () => {
    for (const value of ['S', 'SE', 'SECRET']) editor.setField('s', 'salary', value)
    editor.endGesture()
    editor.addAnnotation({ id: 't', pageId: 'b', type: 'text', text: '', size: 16, color: '#000', bold: false, ...box }, 'text:t')
    editor.updateAnnotation('t', { text: 'SECRET' }, 'text:t')
    editor.endGesture()
    editor.updateAnnotation('t', { cx: 60 }, 'move:t')
    editor.updateAnnotation('t', { cx: 70 }, 'move:t')
    expect(summary()).toEqual([
      ['form.change', { fields: ['salary'] }],
      ['annotation.add', { type: 'text', page: 2 }],
      ['annotation.update', { type: 'text', page: 2 }],
    ])
    expect(JSON.stringify(events)).not.toContain('SECRET')
  })

  it('logs a signature on every page as one action', () => {
    editor.addAnnotation({ id: 'g', pageId: 'a', type: 'signature', assetId: 'x', ...box })
    editor.signAllPages('g')
    editor.signAllPages('g')
    const [signature] = editor.state.doc.annotations
    if (signature.type === 'signature') editor.removeSignatureGroup(signature.groupId!)
    expect(summary()).toEqual([
      ['annotation.add', { type: 'signature', page: 1 }],
      ['signature.apply-all', { pages: [1, 2, 3] }],
      ['signature.remove-all', { pages: [1, 2, 3] }],
    ])
  })
})

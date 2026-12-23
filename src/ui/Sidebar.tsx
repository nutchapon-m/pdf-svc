import { memo, useRef, useState, type DragEvent, type MouseEvent } from 'react'
import { displaySize } from '../core/geometry'
import { onPhone } from '../core/resources'
import type { PageRef } from '../engine/types'
import { StaticAnnotations } from './annotations'
import { useEditor, useNear, useUi } from './context'
import { Icon, type IconName } from './icons'
import { PdfCanvas } from './PdfCanvas'

const DRAG_TYPE = 'application/x-pdfservice-pages'
const THUMB = 116

export function Sidebar() {
  const editor = useEditor()
  const pages = useUi((s) => s.doc.pages)
  const selected = useUi((s) => s.selectedPages)
  const current = useUi((s) => s.currentPage)
  const anchor = useRef<string | null>(null)
  const [dropAt, setDropAt] = useState<number | null>(null)
  const canEdit = editor.has('pages')

  const select = (page: PageRef, index: number, e: MouseEvent) => {
    editor.goToPage(index + 1)
    if (!canEdit) return
    if (e.shiftKey && anchor.current) {
      const from = pages.findIndex((p) => p.id === anchor.current)
      const [a, b] = from < index ? [from, index] : [index, from]
      if (a >= 0) return editor.set({ selectedPages: pages.slice(a, b + 1).map((p) => p.id) })
    }
    anchor.current = page.id
    if (e.metaKey || e.ctrlKey) return toggle(page.id)
    editor.set({ selectedPages: [page.id] })
  }
  const toggle = (id: string) =>
    editor.set({
      selectedPages: selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id],
    })

  const onDragOver = (e: DragEvent, index: number) => {
    if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
    e.preventDefault()
    const rect = e.currentTarget.getBoundingClientRect()
    setDropAt(e.clientY < rect.top + rect.height / 2 ? index : index + 1)
  }
  const onDrop = (e: DragEvent) => {
    if (dropAt === null || !e.dataTransfer.types.includes(DRAG_TYPE)) return
    e.preventDefault()
    const moving = new Set(editor.state.selectedPages)
    const before = pages.slice(dropAt).find((p) => !moving.has(p.id))
    editor.place(moving, before?.id ?? null)
    setDropAt(null)
  }

  const action = (icon: IconName, label: string, run: () => void) => (
    <button type="button" title={label} aria-label={label} onClick={run} disabled={selected.length === 0}>
      <Icon name={icon} />
    </button>
  )

  return (
    <aside className="sidebar" aria-label={editor.t('pages')}>
      {canEdit && (
        <div className="page-actions">
          <label>
            <input
              type="checkbox"
              checked={selected.length === pages.length}
              ref={(el) => {
                if (el) el.indeterminate = selected.length > 0 && selected.length < pages.length
              }}
              aria-label={editor.t('selectAll')}
              onChange={(e) =>
                editor.set({ selectedPages: e.target.checked ? pages.map((p) => p.id) : [] })
              }
            />
            {selected.length ? editor.t('selected', { n: selected.length }) : editor.t('selectAll')}
          </label>
          {/* Always shown: appearing on selection would shift the list and abort a drag. */}
          <div className="row">
            {action('rotateLeft', editor.t('rotateLeft'), () => editor.rotate(selected, -90))}
            {action('rotateRight', editor.t('rotateRight'), () => editor.rotate(selected, 90))}
            {action('up', editor.t('moveUp'), () => editor.nudge(selected, -1))}
            {action('down', editor.t('moveDown'), () => editor.nudge(selected, 1))}
            {action('duplicate', editor.t('duplicate'), () => void editor.duplicate(selected))}
            {editor.has('split') &&
              action('extract', editor.t('extract'), () => void editor.extractPages(selected))}
            {action('delete', editor.t('delete'), () => editor.remove(selected))}
          </div>
        </div>
      )}
      <ol data-scroller="" onDrop={onDrop} onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropAt(null)
      }}>
        {pages.map((page, i) => (
          <li
            key={page.id}
            className={[
              selected.includes(page.id) && 'selected',
              current === i + 1 && 'current',
              dropAt === i && 'drop-before',
              dropAt === pages.length && i === pages.length - 1 && 'drop-after',
            ].filter(Boolean).join(' ')}
            draggable={canEdit}
            onDragStart={(e) => {
              e.dataTransfer.setData(DRAG_TYPE, page.id)
              e.dataTransfer.effectAllowed = 'move'
              // Chrome cancels a drag if the DOM changes inside dragstart.
              if (!selected.includes(page.id)) {
                setTimeout(() => editor.set({ selectedPages: [page.id] }))
              }
            }}
            onDragEnd={() => setDropAt(null)}
            onDragOver={(e) => onDragOver(e, i)}
          >
            <button type="button" onClick={(e) => select(page, i, e)} aria-label={editor.t('page', { n: i + 1 })}>
              <Thumb page={page} />
            </button>
            <div className="caption">
              {canEdit && (
                <input
                  type="checkbox"
                  checked={selected.includes(page.id)}
                  aria-label={editor.t('page', { n: i + 1 })}
                  onChange={() => {
                    anchor.current = page.id
                    toggle(page.id)
                  }}
                />
              )}
              {i + 1}
            </div>
          </li>
        ))}
      </ol>
    </aside>
  )
}

const Thumb = memo(function Thumb({ page }: { page: PageRef }) {
  const ref = useRef<HTMLDivElement>(null)
  const near = useNear(ref, onPhone ? 100 : 400)
  const { w, h } = displaySize(page)
  const scale = Math.min(THUMB / w, (THUMB * 1.42) / h)
  return (
    <div ref={ref} className="thumb" style={{ width: w * scale, height: h * scale }}>
      <PdfCanvas page={page} scale={scale} active={near} hideFields={false} />
      {near && <StaticAnnotations page={page} scale={scale} />}
    </div>
  )
})

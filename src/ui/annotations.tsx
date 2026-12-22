import { useEffect, useRef, type CSSProperties, type PointerEvent } from 'react'
import { pageSize, resizeFromTopLeft, rotate, totalRotation } from '../core/geometry'
import { FONT_FAMILY } from '../core/resources'
import { LINE_HEIGHT, type Annotation, type PageRef, type TextAnnotation } from '../engine/types'
import { useEditor, useUi } from './context'
import { boxStyle, layerStyle, textPatch } from './layout'
import { Icon } from './icons'
import { useOnPinch } from './usePinch'

function Content({ a, scale }: { a: Annotation; scale: number }) {
  const editor = useEditor()
  if (a.type === 'highlight') {
    return a.rects.map((r, i) => (
      <div
        key={i}
        className="bar"
        style={{
          left: `${r.x * 100}%`,
          top: `${r.y * 100}%`,
          width: `${r.w * 100}%`,
          height: `${r.h * 100}%`,
          background: a.color,
        }}
      />
    ))
  }
  if (a.type === 'text') {
    return (
      <div className="text" style={textStyle(a, scale)}>
        {a.text}
      </div>
    )
  }
  return <img src={editor.assetUrls.get(a.assetId)} alt="" draggable={false} />
}

function textStyle(a: TextAnnotation, scale: number): CSSProperties {
  return {
    fontFamily: `"${FONT_FAMILY}"`,
    fontSize: a.size * scale,
    lineHeight: LINE_HEIGHT,
    fontWeight: a.bold ? 700 : 400,
    color: a.color,
  }
}

/** Non-interactive copy, for thumbnails. */
export function StaticAnnotations({ page, scale }: { page: PageRef; scale: number }) {
  const all = useUi((s) => s.doc.annotations)
  return (
    <div className="layer" style={layerStyle(page, scale)}>
      {all
        .filter((a) => a.pageId === page.id)
        .map((a) => (
          <div key={a.id} className={`annotation ${a.type}`} style={boxStyle(a, scale)}>
            <Content a={a} scale={scale} />
          </div>
        ))}
    </div>
  )
}

export function AnnotationView({ a, page, scale }: { a: Annotation; page: PageRef; scale: number }) {
  const editor = useEditor()
  const selected = useUi((s) => s.selectedAnnotation === a.id)
  const editing = useUi((s) => s.editingText === a.id)
  const drag = useRef<{ x: number; y: number; start: Annotation; mode: 'move' | 'resize' } | null>(null)

  /** The tap that is going on started on this item while it was already selected. */
  const again = useRef(false)

  const begin = (mode: 'move' | 'resize') => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !e.isPrimary || editing) return
    const touch = e.pointerType === 'touch'
    again.current = touch && selected
    // A finger on an unselected item may be scrolling past it; a tap selects, see onClick.
    if (touch && !selected) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    editor.set({ selectedAnnotation: a.id })
    editor.endGesture()
    drag.current = { x: e.clientX, y: e.clientY, start: a, mode }
  }
  const move = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current
    if (!d) return
    const screen = { x: (e.clientX - d.x) / scale, y: (e.clientY - d.y) / scale }
    if (Math.hypot(screen.x, screen.y) * scale < 3 && a === d.start) return
    const { start } = d
    const onPage = rotate(screen, -totalRotation(page))
    if (d.mode === 'move') {
      const { w, h } = pageSize(page)
      const cx = Math.min(Math.max(start.cx + onPage.x, 0), w)
      const cy = Math.min(Math.max(start.cy + onPage.y, 0), h)
      editor.updateAnnotation(a.id, { cx, cy }, `move:${a.id}`)
      return
    }
    const local = rotate(onPage, -start.rot)
    if (start.type === 'highlight') {
      const box = resizeFromTopLeft(start, Math.max(6, start.w + local.x), Math.max(6, start.h + local.y))
      editor.updateAnnotation(a.id, box, `resize:${a.id}`)
      return
    }
    // Everything else keeps its proportions.
    const factor = Math.max((start.w + local.x) / start.w, (start.h + local.y) / start.h, 0.05)
    if (start.type === 'text') {
      const size = Math.round(Math.min(Math.max(start.size * factor, 4), 400) * 2) / 2
      editor.updateAnnotation(a.id, textPatch(start, { size }), `resize:${a.id}`)
    } else {
      const f = Math.max(factor, 8 / Math.min(start.w, start.h))
      editor.updateAnnotation(a.id, resizeFromTopLeft(start, start.w * f, start.h * f), `resize:${a.id}`)
    }
  }
  const end = () => {
    if (drag.current) editor.endGesture()
    drag.current = null
  }
  useOnPinch(end)
  const onClick = () => {
    if (editing || editor.state.tool !== 'select') return
    editor.set({ selectedAnnotation: a.id })
    // Double-tap is unreliable in WebViews, so a tap on selected text edits it.
    if (again.current && a.type === 'text') editor.set({ editingText: a.id })
  }
  const handlers = { onPointerMove: move, onPointerUp: end, onPointerCancel: end }

  return (
    <div
      className={`annotation ${a.type} ${selected ? 'selected' : ''} ${editing ? 'editing' : ''}`}
      style={boxStyle(a, scale)}
      data-annotation={a.id}
      onPointerDown={begin('move')}
      onClick={onClick}
      onDoubleClick={() => a.type === 'text' && editor.set({ editingText: a.id })}
      {...handlers}
    >
      {editing && a.type === 'text' ? <TextEditor a={a} scale={scale} /> : <Content a={a} scale={scale} />}
      {selected && !editing && (
        <>
          <button
            type="button"
            className="handle remove"
            aria-label={editor.t('delete')}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation()
              // This button is about to disappear; keep keyboard focus inside the editor.
              e.currentTarget.closest<HTMLElement>('.app')?.focus({ preventScroll: true })
              editor.removeAnnotation(a.id)
            }}
          >
            <Icon name="close" />
          </button>
          <span className="handle resize" onClick={(e) => e.stopPropagation()} onPointerDown={begin('resize')} {...handlers} />
        </>
      )}
    </div>
  )
}

function TextEditor({ a, scale }: { a: TextAnnotation; scale: number }) {
  const editor = useEditor()
  const ref = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    ref.current?.focus()
    ref.current?.select()
  }, [])
  const finish = () => {
    const current = editor.state.doc.annotations.find((x) => x.id === a.id)
    editor.set({ editingText: null })
    editor.endGesture()
    if (current?.type === 'text' && !current.text.trim()) editor.removeAnnotation(a.id)
  }
  return (
    <textarea
      ref={ref}
      className="text"
      style={textStyle(a, scale)}
      value={a.text}
      wrap="off"
      spellCheck={false}
      aria-label={editor.t('text')}
      onPointerDown={(e) => e.stopPropagation()}
      onChange={(e) => editor.updateAnnotation(a.id, textPatch(a, { text: e.target.value }), `text:${a.id}`)}
      onBlur={finish}
    />
  )
}

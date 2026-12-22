import { Util } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { memo, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react'
import {
  displaySize,
  rectToPage,
  toPage,
  totalRotation,
  type Point,
  type Rect,
} from '../core/geometry'
import { groupLines, highlightBars, type TextLine } from '../core/highlight'
import { newId } from '../core/resources'
import type { PageRef } from '../engine/types'
import { AnnotationView } from './annotations'
import { layerStyle, measureText } from './layout'
import { onPhone, useEditor, useNear, useUi } from './context'
import { FormLayer } from './FormLayer'
import { PdfCanvas } from './PdfCanvas'
import { useOnPinch } from './usePinch'

interface Props {
  page: PageRef
  number: number
  scale: number
}

export const PageView = memo(function PageView({ page, number, scale }: Props) {
  const editor = useEditor()
  const root = useRef<HTMLDivElement>(null)
  const near = useNear(root, onPhone ? 300 : 900)
  const tool = useUi((s) => s.tool)
  const pending = useUi((s) => s.pending)
  const annotations = useUi((s) => s.doc.annotations)
  const color = useUi((s) => s.highlightColor)
  const [bars, setBars] = useState<Rect[]>([])
  const dragStart = useRef<Point | null>(null)
  const lines = useTextLines(page, near && tool === 'highlight')
  const size = displaySize(page)

  const pointAt = (e: MouseEvent): Point => {
    // Uses the rendered size so it stays right if the host page is CSS-scaled.
    const rect = root.current!.getBoundingClientRect()
    return {
      x: ((e.clientX - rect.left) / rect.width) * size.w,
      y: ((e.clientY - rect.top) / rect.height) * size.h,
    }
  }

  /** Adds a box that looks upright now, whatever the page rotation. */
  const uprightBox = (r: Rect) => {
    const centre = toPage({ x: r.x + r.w / 2, y: r.y + r.h / 2 }, page)
    return { cx: centre.x, cy: centre.y, w: r.w, h: r.h, rot: (360 - totalRotation(page)) % 360 }
  }

  const addText = (p: Point) => {
    const { textStyle } = editor.state
    const id = newId()
    const { w, h } = measureText('', textStyle.size, textStyle.bold)
    editor.addAnnotation(
      {
        id,
        pageId: page.id,
        type: 'text',
        text: '',
        ...textStyle,
        ...uprightBox({ x: p.x, y: p.y - h / 2, w, h }),
      },
      `text:${id}`, // typing continues the same undo step
    )
    editor.set({ tool: 'select', selectedAnnotation: id, editingText: id })
  }

  const placeImage = (p: Point) => {
    if (!pending) return
    const asset = editor.assets.get(pending.assetId)!
    const maxW = Math.min(pending.kind === 'signature' ? 160 : 240, size.w * 0.6)
    const maxH = Math.min(pending.kind === 'signature' ? 80 : 240, size.h * 0.6)
    const f = Math.min(maxW / asset.width, maxH / asset.height)
    const [w, h] = [asset.width * f, asset.height * f]
    const id = newId()
    editor.addAnnotation({
      id,
      pageId: page.id,
      type: pending.kind,
      assetId: pending.assetId,
      ...uprightBox({ x: p.x - w / 2, y: p.y - h / 2, w, h }),
    })
    editor.set({ tool: 'select', pending: null, selectedAnnotation: id })
  }

  const cancelHighlight = () => {
    dragStart.current = null
    setBars([])
  }
  useOnPinch(cancelHighlight)

  const finishHighlight = () => {
    cancelHighlight()
    const rects = bars.map((r) => rectToPage(r, page)).filter((r) => r.w > 2 && r.h > 2)
    if (rects.length === 0) return
    const x = Math.min(...rects.map((r) => r.x))
    const y = Math.min(...rects.map((r) => r.y))
    const w = Math.max(...rects.map((r) => r.x + r.w)) - x
    const h = Math.max(...rects.map((r) => r.y + r.h)) - y
    editor.addAnnotation({
      id: newId(),
      pageId: page.id,
      type: 'highlight',
      color,
      cx: x + w / 2,
      cy: y + h / 2,
      w,
      h,
      rot: 0,
      rects: rects.map((r) => ({ x: (r.x - x) / w, y: (r.y - y) / h, w: r.w / w, h: r.h / h })),
    })
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !e.isPrimary) return
    if (tool === 'highlight') {
      e.currentTarget.setPointerCapture(e.pointerId)
      dragStart.current = pointAt(e)
    } else if (tool === 'select' && !(e.target as Element).closest('.annotation')) {
      editor.set({ selectedAnnotation: null })
    }
  }

  /**
   * On click rather than pointer down: a finger may be about to scroll, and phones only open the
   * keyboard for a text box that a finished tap has focused.
   */
  const onClick = (e: MouseEvent<HTMLDivElement>) => {
    if (tool === 'text') addText(pointAt(e))
    else if (pending) placeImage(pointAt(e))
  }

  return (
    <div
      ref={root}
      className={`page tool-${pending ? 'place' : tool}`}
      data-page-id={page.id}
      role="group"
      aria-label={editor.t('page', { n: number })}
      style={{ width: size.w * scale, height: size.h * scale }}
      onPointerDown={onPointerDown}
      onClick={onClick}
      onPointerMove={(e) => {
        if (dragStart.current) setBars(highlightBars(lines, dragStart.current, pointAt(e)))
      }}
      onPointerUp={() => dragStart.current && finishHighlight()}
      onPointerCancel={cancelHighlight}
    >
      <PdfCanvas page={page} scale={scale} active={near} hideFields />
      {near && (
        <div className="layer" style={layerStyle(page, scale)}>
          <FormLayer page={page} scale={scale} />
          {annotations
            .filter((a) => a.pageId === page.id)
            .map((a) => (
              <AnnotationView key={a.id} a={a} page={page} scale={scale} />
            ))}
        </div>
      )}
      {bars.map((r, i) => (
        <div
          key={i}
          className="bar preview"
          style={{ left: r.x * scale, top: r.y * scale, width: r.w * scale, height: r.h * scale, background: color }}
        />
      ))}
    </div>
  )
})

function useTextLines(page: PageRef, enabled: boolean): TextLine[] {
  const editor = useEditor()
  const [lines, setLines] = useState<TextLine[]>([])
  const { sourceId, index } = page
  const rotation = totalRotation(page)
  useEffect(() => {
    if (!enabled) return
    let cancelled = false
    void (async () => {
      const pdfPage = await editor.sources.get(sourceId)?.pdf.getPage(index + 1)
      if (!pdfPage) return
      const viewport = pdfPage.getViewport({ scale: 1, rotation })
      const { items } = await pdfPage.getTextContent()
      const runs: Rect[] = []
      for (const item of items) {
        if (!('str' in item) || !item.str.trim()) continue
        const [a, b, c, d, x, y] = Util.transform(viewport.transform, item.transform) as number[]
        if (a <= 0 || Math.abs(b) > 0.01 * a) continue // only text that reads left to right
        const h = Math.hypot(c, d)
        runs.push({ x, y: y - h * 0.95, w: item.width, h: h * 1.25 })
      }
      if (!cancelled) setLines(groupLines(runs))
    })().catch((error) => console.error('[pdf-service] text positions', error))
    return () => {
      cancelled = true
    }
  }, [editor, sourceId, index, rotation, enabled])
  return lines
}

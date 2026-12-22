import { AnnotationMode, RenderingCancelledException } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { useEffect, useRef } from 'react'
import { totalRotation } from '../core/geometry'
import type { PageRef } from '../engine/types'
import { useEditor } from './context'

/** While zooming, the old bitmap is stretched; drawing every step would be wasted work. */
const SETTLE_MS = 120

/** iOS Safari refuses larger canvases. */
const MAX_PIXELS = 16_000_000

interface Props {
  page: PageRef
  scale: number
  active: boolean
  /** Leave form fields blank because live inputs are drawn on top. */
  hideFields: boolean
}

export function PdfCanvas({ page, scale, active, hideFields }: Props) {
  const editor = useEditor()
  const box = useRef<HTMLDivElement>(null)
  const { sourceId, index } = page
  const rotation = totalRotation(page)

  useEffect(() => {
    const container = box.current
    const source = editor.sources.get(sourceId)
    if (!container || !source) return
    if (!active) {
      container.replaceChildren() // frees the bitmap of far-away pages
      return
    }
    let cancelled = false
    let stop: (() => void) | undefined
    const render = async () => {
      const pdfPage = await source.pdf.getPage(index + 1)
      if (cancelled) return
      const base = pdfPage.getViewport({ scale: 1, rotation })
      const dpr = Math.min(window.devicePixelRatio || 1, 3)
      const limit = Math.sqrt(MAX_PIXELS / (base.width * base.height))
      const viewport = pdfPage.getViewport({ scale: Math.min(scale * dpr, limit), rotation })
      const canvas = document.createElement('canvas')
      canvas.width = Math.ceil(viewport.width)
      canvas.height = Math.ceil(viewport.height)
      const task = pdfPage.render({
        canvas,
        viewport,
        annotationMode: hideFields ? AnnotationMode.ENABLE_FORMS : AnnotationMode.ENABLE,
      })
      stop = () => task.cancel()
      await task.promise
      // Swap only when finished, so zooming doesn't flash white.
      if (!cancelled) container.replaceChildren(canvas)
    }
    const timer = setTimeout(
      () =>
        render().catch((error: unknown) => {
          if (!cancelled && !(error instanceof RenderingCancelledException)) {
            console.error('[pdf-service] page render failed', error)
          }
        }),
      container.firstChild ? SETTLE_MS : 0,
    )
    return () => {
      cancelled = true
      clearTimeout(timer)
      stop?.()
    }
  }, [editor, sourceId, index, rotation, scale, active, hideFields])

  return <div className="canvas" ref={box} />
}

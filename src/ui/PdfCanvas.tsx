import { AnnotationMode, RenderingCancelledException } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { useEffect, useRef } from 'react'
import { totalRotation } from '../core/geometry'
import { onPhone } from '../core/resources'
import type { PageRef } from '../engine/types'
import { useEditor } from './context'

/** While zooming, the old bitmap is stretched; drawing every step would be wasted work. */
const SETTLE_MS = 120

/**
 * iOS Safari refuses larger canvases. Each pixel takes 4 bytes, and iOS stops a WebView that uses
 * too much memory, so phones get half: 32 MB a page.
 */
const MAX_PIXELS = onPhone ? 8_000_000 : 16_000_000

/**
 * Decoding a scan takes several times the memory of the result, so phones draw one page at a time.
 * Pages that were scrolled away while waiting return at once.
 */
let lastTurn: Promise<unknown> = Promise.resolve()
function inTurn(job: () => Promise<void>): Promise<void> {
  if (!onPhone) return job()
  const turn = lastTurn.then(job)
  lastTurn = turn.catch(() => {})
  return turn
}

/** Safari keeps the bitmap of a removed canvas until some later garbage collection. */
function release(canvas: Element | null) {
  if (canvas instanceof HTMLCanvasElement) canvas.width = canvas.height = 0
}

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
      release(container.firstElementChild) // frees the bitmap of far-away pages
      container.replaceChildren()
      return
    }
    let cancelled = false
    let stop: (() => void) | undefined
    const render = async () => {
      if (cancelled) return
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
      try {
        await task.promise
      } catch (error) {
        release(canvas)
        throw error
      } finally {
        // The decoded images: 34 MB for a large scan, also when only a thumbnail was drawn. With the
        // page list open, a dozen pages are near at once, and iOS stops the WebView.
        if (onPhone) pdfPage.cleanup()
      }
      if (cancelled) return release(canvas)
      // Swap only when finished, so zooming doesn't flash white.
      const old = container.firstElementChild
      container.replaceChildren(canvas)
      release(old)
    }
    const timer = setTimeout(
      () =>
        inTurn(render).catch((error: unknown) => {
          if (!cancelled && !(error instanceof RenderingCancelledException)) {
            console.error('[pdf-service] page render failed', error)
          }
        }),
      // Phones also wait for a new page: a fast scroll would otherwise decode every page it passes.
      container.firstChild || onPhone ? SETTLE_MS : 0,
    )
    return () => {
      cancelled = true
      clearTimeout(timer)
      stop?.()
    }
  }, [editor, sourceId, index, rotation, scale, active, hideFields])

  // Computers keep the decoded images while the page is near, which makes zooming faster.
  useEffect(() => {
    if (!active) return
    const pdf = editor.sources.get(sourceId)?.pdf
    return () => {
      // Does nothing while the page is still being drawn elsewhere, e.g. as a thumbnail.
      void pdf?.getPage(index + 1).then((pdfPage) => pdfPage.cleanup(), () => {})
    }
  }, [editor, sourceId, index, active])

  return <div className="canvas" ref={box} />
}

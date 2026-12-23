import { AnnotationMode, RenderingCancelledException, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { useEffect, useRef } from 'react'
import { displaySize, totalRotation, visibleArea, type Rect } from '../core/geometry'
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

/** The detail reaches this far past the visible part, so a short scroll needs no new one. */
const DETAIL_MARGIN = 0.125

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

function clear(container: Element) {
  release(container.firstElementChild)
  container.replaceChildren()
}

/** Swaps only finished canvases, so zooming doesn't flash white. */
function show(container: Element, canvas: HTMLCanvasElement) {
  const old = container.firstElementChild
  container.replaceChildren(canvas)
  release(old)
}

function report(error: unknown) {
  if (!(error instanceof RenderingCancelledException)) console.error('[pdf-service] page render failed', error)
}

/** Pixels per point that the screen can show at this zoom. */
const sharpScale = (scale: number) => scale * Math.min(window.devicePixelRatio || 1, 3)
/** The most pixels per point that fit in one canvas of this size in points. */
const scaleLimit = ({ w, h }: { w: number; h: number }) => Math.sqrt(MAX_PIXELS / (w * h))

/** Starts drawing `area` of the page (in points, as shown) at `density` pixels per point. */
function draw(pdfPage: PDFPageProxy, page: PageRef, area: Rect, density: number, hideFields: boolean) {
  const rotation = totalRotation(page)
  // Not always the size in points: pdf.js also applies the page's /UserUnit.
  const unit = displaySize(page).w / pdfPage.getViewport({ scale: 1, rotation }).width
  const canvas = document.createElement('canvas')
  canvas.width = Math.ceil(area.w * density)
  canvas.height = Math.ceil(area.h * density)
  const task = pdfPage.render({
    canvas,
    viewport: pdfPage.getViewport({ scale: density * unit, rotation }),
    transform: area.x || area.y ? [1, 0, 0, 1, -area.x * density, -area.y * density] : undefined,
    annotationMode: hideFields ? AnnotationMode.ENABLE_FORMS : AnnotationMode.ENABLE,
  })
  const done = task.promise
    .catch((error: unknown) => {
      release(canvas)
      throw error
    })
    .finally(() => {
      // The decoded images: 34 MB for a large scan, also when only a thumbnail was drawn. With the
      // page list open, a dozen pages are near at once, and iOS stops the WebView.
      if (onPhone) pdfPage.cleanup()
    })
  return { canvas, done, cancel: () => task.cancel() }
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
  const limit = scaleLimit(displaySize(page))
  // Stays the same when zooming past the limit, so the page is not drawn again for nothing.
  const density = Math.min(sharpScale(scale), limit)

  useEffect(() => {
    const container = box.current
    const source = editor.sources.get(sourceId)
    if (!container || !source) return
    if (!active) return clear(container) // frees the bitmap of far-away pages
    let cancelled = false
    let stop: (() => void) | undefined
    const render = async () => {
      if (cancelled) return
      const pdfPage = await source.pdf.getPage(index + 1)
      if (cancelled) return
      const { canvas, done, cancel } = draw(pdfPage, page, { x: 0, y: 0, ...displaySize(page) }, density, hideFields)
      stop = cancel
      await done
      if (cancelled) return release(canvas)
      show(container, canvas)
    }
    const timer = setTimeout(
      () => inTurn(render).catch((error: unknown) => cancelled || report(error)),
      // Phones also wait for a new page: a fast scroll would otherwise decode every page it passes.
      container.firstChild || onPhone ? SETTLE_MS : 0,
    )
    return () => {
      cancelled = true
      clearTimeout(timer)
      stop?.()
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `page` only matters through these
  }, [editor, sourceId, index, rotation, density, active, hideFields])

  // Computers keep the decoded images while the page is near, which makes zooming faster.
  useEffect(() => {
    if (!active) return
    const pdf = editor.sources.get(sourceId)?.pdf
    return () => {
      // Does nothing while the page is still being drawn elsewhere, e.g. as a thumbnail.
      void pdf?.getPage(index + 1).then((pdfPage) => pdfPage.cleanup(), () => {})
    }
  }, [editor, sourceId, index, active])

  return (
    <>
      <div className="canvas" ref={box} />
      {active && sharpScale(scale) > limit && (
        // The key drops the old detail at once when the page turns: it would be in the wrong place.
        <DetailCanvas key={`${sourceId}:${index}:${rotation}`} page={page} scale={scale} hideFields={hideFields} />
      )}
    </>
  )
}

/**
 * Zoomed in far enough, a sharp canvas of the whole page would take too much memory. This draws only
 * the part in view, on top of the blurry page, and again when another part scrolls into view.
 */
function DetailCanvas({ page, scale, hideFields }: Omit<Props, 'active'>) {
  const editor = useEditor()
  const box = useRef<HTMLDivElement>(null)
  /** What the canvas shows now. */
  const shown = useRef<{ area: Rect; scale: number } | null>(null)

  useEffect(() => {
    const container = box.current!
    return () => {
      clear(container)
      shown.current = null
    }
  }, [])

  useEffect(() => {
    const container = box.current!
    const scroller = container.closest('[data-scroller]')
    const source = editor.sources.get(page.sourceId)
    if (!scroller || !source) return
    const size = displaySize(page)
    let timer: ReturnType<typeof setTimeout> | undefined
    let stop: (() => void) | undefined
    let latest = 0

    const render = async (turn: number) => {
      if (turn !== latest) return
      const [box, view] = [container.getBoundingClientRect(), scroller.getBoundingClientRect()]
      const inView = visibleArea(box, view, size)
      if (!inView) {
        clear(container) // the page is only near the visible part
        shown.current = null
        return
      }
      const old = shown.current
      if (old?.scale === scale && contains(old.area, inView)) return
      const wanted = visibleArea(box, view, size, DETAIL_MARGIN)!
      const density = Math.min(sharpScale(scale), scaleLimit(wanted))
      // Whole pixels, or the detail would be drawn slightly off and look soft.
      const x = Math.floor(wanted.x * density) / density
      const y = Math.floor(wanted.y * density) / density
      const pdfPage = await source.pdf.getPage(page.index + 1)
      if (turn !== latest) return
      const area = { x, y, w: wanted.x + wanted.w - x, h: wanted.y + wanted.h - y }
      const { canvas, done, cancel } = draw(pdfPage, page, area, density, hideFields)
      stop = cancel
      await done
      if (turn !== latest) return release(canvas)
      // In percent, so it stretches along with the page during the next zoom.
      const percent = (part: number, whole: number) => `${(part / whole) * 100}%`
      Object.assign(canvas.style, {
        left: percent(x, size.w),
        top: percent(y, size.h),
        width: percent(canvas.width / density, size.w),
        height: percent(canvas.height / density, size.h),
      })
      show(container, canvas)
      shown.current = { area, scale }
    }

    const cancel = () => {
      latest++
      clearTimeout(timer)
      stop?.()
      stop = undefined
    }
    const schedule = () => {
      cancel()
      const turn = latest
      timer = setTimeout(
        () => inTurn(() => render(turn)).catch((error: unknown) => turn !== latest || report(error)),
        SETTLE_MS,
      )
    }
    schedule()
    scroller.addEventListener('scroll', schedule, { passive: true })
    const observer = new ResizeObserver(schedule)
    observer.observe(scroller)
    return () => {
      cancel()
      scroller.removeEventListener('scroll', schedule)
      observer.disconnect()
    }
  }, [editor, page, scale, hideFields])

  return <div className="canvas detail" ref={box} />
}

/** Half a point of slack for rounding. */
const contains = (a: Rect, b: Rect) =>
  a.x <= b.x + 0.5 && a.y <= b.y + 0.5 && a.x + a.w >= b.x + b.w - 0.5 && a.y + a.h >= b.y + b.h - 0.5

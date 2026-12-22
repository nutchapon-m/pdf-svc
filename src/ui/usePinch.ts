import { useEffect, useRef, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { clamp, displaySize } from '../core/geometry'
import { useEditor, useUi } from './context'

/** Fingers are never perfectly still: below this change, two fingers only scroll. */
const ZOOM_THRESHOLD = 0.06

/**
 * Two fingers zoom and scroll the document in every tool, keeping the spot between them in place.
 * The browser's own pinch would zoom the toolbar and the host page as well.
 */
export function usePinch(scroller: RefObject<HTMLElement | null>) {
  const editor = useEditor()
  useEffect(() => {
    const view = scroller.current!
    let gesture: {
      page: HTMLElement
      /** Spot between the fingers, as a fraction of the page. */
      x: number
      y: number
      scale: number
      distance: number
      zooming: boolean
    } | null = null

    const measure = ([a, b]: TouchList) => ({
      x: (a.clientX + b.clientX) / 2,
      y: (a.clientY + b.clientY) / 2,
      distance: Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
    })

    const update = (e: TouchEvent) => {
      if (e.touches.length !== 2) {
        if (gesture) editor.set({ pinching: false })
        gesture = null
        return
      }
      const target = (e.touches[0].target as Element).closest<HTMLElement>('.page')
      const page = editor.state.doc.pages.find((p) => p.id === target?.dataset.pageId)
      if (!target || !page) return
      const { x, y, distance } = measure(e.touches)
      const rect = target.getBoundingClientRect()
      gesture = {
        page: target,
        x: (x - rect.left) / rect.width,
        y: (y - rect.top) / rect.height,
        scale: target.offsetWidth / displaySize(page).w,
        distance,
        zooming: false,
      }
      editor.set({ pinching: true })
    }

    const move = (e: TouchEvent) => {
      if (!gesture || e.touches.length !== 2) return
      if (e.cancelable) e.preventDefault()
      const { x, y, distance } = measure(e.touches)
      if (!gesture.zooming && Math.abs(distance / gesture.distance - 1) > ZOOM_THRESHOLD) {
        gesture.zooming = true
        gesture.distance = distance // start from here, so the page doesn't jump
      }
      if (gesture.zooming) {
        const zoom = clamp((gesture.scale * distance) / gesture.distance, 0.2, 6)
        flushSync(() => editor.set({ zoom })) // the new layout is measured below
      }
      const rect = gesture.page.getBoundingClientRect()
      view.scrollLeft += rect.left + gesture.x * rect.width - x
      view.scrollTop += rect.top + gesture.y * rect.height - y
    }

    // Not through React: its touchmove listeners are passive and cannot stop the browser.
    view.addEventListener('touchstart', update, { passive: true })
    view.addEventListener('touchmove', move, { passive: false })
    view.addEventListener('touchend', update)
    view.addEventListener('touchcancel', update)
    return () => {
      view.removeEventListener('touchstart', update)
      view.removeEventListener('touchmove', move)
      view.removeEventListener('touchend', update)
      view.removeEventListener('touchcancel', update)
    }
  }, [editor, scroller])
}

/** A second finger means scrolling: whatever the first one had started is dropped. */
export function useOnPinch(cancel: () => void) {
  const pinching = useUi((s) => s.pinching)
  const latest = useRef(cancel)
  useEffect(() => {
    latest.current = cancel
  })
  useEffect(() => {
    if (pinching) latest.current()
  }, [pinching])
}

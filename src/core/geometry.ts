import type { Box, PageRef } from '../engine/types'

export interface Point {
  x: number
  y: number
}
export interface Rect extends Point {
  w: number
  h: number
}

export const totalRotation = (page: PageRef) => (((page.baseRotation + page.rotation) % 360) + 360) % 360

/** Size of the page before rotation, in points. */
export const pageSize = ({ view }: PageRef) => ({ w: view[2] - view[0], h: view[3] - view[1] })

/** Size of the page as shown, in points. */
export function displaySize(page: PageRef) {
  const { w, h } = pageSize(page)
  return totalRotation(page) % 180 === 0 ? { w, h } : { w: h, h: w }
}

/**
 * The part of the page inside `view`, in points as shown, or null if there is none. `page` and `view`
 * are boxes on screen; `margin` widens `view` on every side by that share of its size.
 */
export function visibleArea(
  page: { left: number; top: number; width: number; height: number },
  view: { left: number; top: number; width: number; height: number },
  size: { w: number; h: number },
  margin = 0,
): Rect | null {
  const along = (start: number, length: number, viewStart: number, viewLength: number, points: number) => {
    const from = Math.max(0, viewStart - viewLength * margin - start)
    const to = Math.min(length, viewStart + viewLength * (1 + margin) - start)
    return [(from / length) * points, ((to - from) / length) * points]
  }
  const [x, w] = along(page.left, page.width, view.left, view.width, size.w)
  const [y, h] = along(page.top, page.height, view.top, view.height, size.h)
  return w > 0 && h > 0 ? { x, y, w, h } : null
}

/** Point on the page as shown -> point on the unrotated page. */
export function toPage(p: Point, page: PageRef): Point {
  const { w, h } = pageSize(page)
  switch (totalRotation(page)) {
    case 90:
      return { x: p.y, y: h - p.x }
    case 180:
      return { x: w - p.x, y: h - p.y }
    case 270:
      return { x: w - p.y, y: p.x }
    default:
      return p
  }
}

/** Point on the unrotated page -> point on the page as shown. */
export function toDisplay(p: Point, page: PageRef): Point {
  const { w, h } = pageSize(page)
  switch (totalRotation(page)) {
    case 90:
      return { x: h - p.y, y: p.x }
    case 180:
      return { x: w - p.x, y: h - p.y }
    case 270:
      return { x: p.y, y: w - p.x }
    default:
      return p
  }
}

/**
 * The box that looks the same on another page as `box` does on `from`. Pages may differ in size
 * and rotation: the margins keep their proportions, so a box in a corner stays in that corner,
 * and it only shrinks when it would not fit.
 */
export function copyBox(box: Box, from: PageRef, to: PageRef): Box {
  const shownRot = (box.rot + totalRotation(from)) % 360
  const sideways = shownRot % 180 !== 0
  const shown = sideways ? { w: box.h, h: box.w } : { w: box.w, h: box.h }
  const [a, b] = [displaySize(from), displaySize(to)]
  const f = Math.min(1, b.w / shown.w, b.h / shown.h)
  const centre = toDisplay({ x: box.cx, y: box.cy }, from)
  const along = (c: number, size: number, oldPage: number, newPage: number) => {
    const free = oldPage - size
    const share = free > 1 ? (c - size / 2) / free : 0.5
    return (newPage - size * f) * share + (size * f) / 2
  }
  const { x, y } = toPage(
    { x: along(centre.x, shown.w, a.w, b.w), y: along(centre.y, shown.h, a.h, b.h) },
    to,
  )
  return { cx: x, cy: y, w: box.w * f, h: box.h * f, rot: (shownRot - totalRotation(to) + 360) % 360 }
}

export function rectToPage(r: Rect, page: PageRef): Rect {
  const a = toPage(r, page)
  const b = toPage({ x: r.x + r.w, y: r.y + r.h }, page)
  return rectBetween(a, b)
}

export function rectBetween(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y),
  }
}

/** Rotates clockwise as seen on screen (y points down). */
export function rotate(p: Point, degrees: number): Point {
  const t = (degrees * Math.PI) / 180
  const cos = Math.cos(t)
  const sin = Math.sin(t)
  return { x: p.x * cos - p.y * sin, y: p.x * sin + p.y * cos }
}

/** Resizes a box while its own top-left corner stays put. */
export function resizeFromTopLeft(box: Box, w: number, h: number): Pick<Box, 'cx' | 'cy' | 'w' | 'h'> {
  const shift = rotate({ x: (w - box.w) / 2, y: (h - box.h) / 2 }, box.rot)
  return { cx: box.cx + shift.x, cy: box.cy + shift.y, w, h }
}

export const clamp = (n: number, min: number, max: number) => Math.min(Math.max(n, min), max)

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

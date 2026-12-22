import type { CSSProperties } from 'react'
import { pageSize, resizeFromTopLeft, totalRotation } from '../core/geometry'
import { FONT_FAMILY } from '../core/resources'
import { LINE_HEIGHT, type Box, type PageRef, type TextAnnotation } from '../engine/types'

/** Places a layer drawn in unrotated page coordinates over the rotated page. */
export function layerStyle(page: PageRef, scale: number): CSSProperties {
  const { w, h } = pageSize(page)
  const [W, H] = [w * scale, h * scale]
  const transform = {
    0: 'none',
    90: `matrix(0,1,-1,0,${H},0)`,
    180: `matrix(-1,0,0,-1,${W},${H})`,
    270: `matrix(0,-1,1,0,0,${W})`,
  }[totalRotation(page)]
  return { width: W, height: H, transform }
}

export function boxStyle(box: Box, scale: number): CSSProperties {
  return {
    left: (box.cx - box.w / 2) * scale,
    top: (box.cy - box.h / 2) * scale,
    width: box.w * scale,
    height: box.h * scale,
    transform: box.rot ? `rotate(${box.rot}deg)` : undefined,
  }
}

const measurer = document.createElement('canvas').getContext('2d')!

export function measureText(text: string, size: number, bold: boolean) {
  // Measured at a large size: some browsers round advances at small ones.
  measurer.font = `${bold ? 700 : 400} 100px "${FONT_FAMILY}"`
  const lines = text.split('\n')
  const widest = Math.max(...lines.map((line) => measurer.measureText(line).width))
  return {
    w: Math.max((widest / 100) * size, size * 0.5),
    h: lines.length * size * LINE_HEIGHT,
  }
}

/** Patch for a text annotation that also refits its box. */
export function textPatch(
  a: TextAnnotation,
  patch: Partial<Pick<TextAnnotation, 'text' | 'size' | 'bold' | 'color'>>,
): Partial<TextAnnotation> {
  const next = { ...a, ...patch }
  const { w, h } = measureText(next.text, next.size, next.bold)
  return { ...patch, ...resizeFromTopLeft(a, w, h) }
}

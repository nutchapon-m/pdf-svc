import type { Point, Rect } from './geometry'
import { rectBetween } from './geometry'

export type TextLine = Rect

/** Groups text runs (in display coordinates) into lines, keeping columns apart. */
export function groupLines(runs: Rect[]): TextLine[] {
  const lines: TextLine[] = []
  for (const run of [...runs].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const line = lines.find((l) => {
      const overlap = Math.min(l.y + l.h, run.y + run.h) - Math.max(l.y, run.y)
      const gap = Math.max(run.x - (l.x + l.w), l.x - (run.x + run.w))
      return overlap > 0.5 * Math.min(l.h, run.h) && gap < 1.5 * Math.max(l.h, run.h)
    })
    if (!line) {
      lines.push({ ...run })
      continue
    }
    const right = Math.max(line.x + line.w, run.x + run.w)
    const bottom = Math.max(line.y + line.h, run.y + run.h)
    line.x = Math.min(line.x, run.x)
    line.y = Math.min(line.y, run.y)
    line.w = right - line.x
    line.h = bottom - line.y
  }
  return lines.sort((a, b) => a.y - b.y || a.x - b.x)
}

/**
 * Bars for a drag from `a` to `b`. Starting on text follows the text like a selection;
 * starting anywhere else (a scan, a figure) gives a plain rectangle.
 */
export function highlightBars(lines: TextLine[], a: Point, b: Point): Rect[] {
  const contains = (l: TextLine, p: Point) =>
    p.x >= l.x - 4 && p.x <= l.x + l.w + 4 && p.y >= l.y - 2 && p.y <= l.y + l.h + 2
  const anchor = lines.find((l) => contains(l, a))
  if (!anchor) return [rectBetween(a, b)]

  if (b.y >= anchor.y - 2 && b.y <= anchor.y + anchor.h + 2) return clip(anchor, a.x, b.x)

  const down = b.y > anchor.y
  const [start, end] = down ? [a, b] : [b, a]
  return lines
    .filter((l) => l.x < anchor.x + anchor.w && l.x + l.w > anchor.x) // same column
    .filter((l) => l.y + l.h > start.y && l.y < end.y)
    .flatMap((l) => {
      const first = start.y >= l.y
      const last = end.y <= l.y + l.h
      return clip(l, first ? start.x : -Infinity, last ? end.x : Infinity)
    })
}

function clip(line: TextLine, x1: number, x2: number): Rect[] {
  const left = Math.max(line.x, Math.min(x1, x2))
  const right = Math.min(line.x + line.w, Math.max(x1, x2))
  return right - left > 0.5 ? [{ x: left, y: line.y, w: right - left, h: line.h }] : []
}

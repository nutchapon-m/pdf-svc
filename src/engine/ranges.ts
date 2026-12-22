/**
 * "1-3, 5, 8-" -> [[0,1,2],[4],[7,...]] (zero-based). Each comma-separated part is one file.
 * Throws RangeError when a part is malformed or outside the document.
 */
export function parseRanges(input: string, pageCount: number): number[][] {
  const parts = input
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
  if (parts.length === 0) throw new RangeError(input)
  return parts.map((part) => {
    const match = /^(\d+)(?:\s*(-)\s*(\d+)?)?$/.exec(part)
    if (!match) throw new RangeError(part)
    const from = Number(match[1])
    const to = match[2] ? Number(match[3] ?? pageCount) : from
    if (from < 1 || to > pageCount || from > to) throw new RangeError(part)
    return Array.from({ length: to - from + 1 }, (_, i) => from - 1 + i)
  })
}

export function chunkPages(size: number, pageCount: number): number[][] {
  if (!Number.isInteger(size) || size < 1) throw new RangeError(String(size))
  const chunks: number[][] = []
  for (let start = 0; start < pageCount; start += size) {
    const length = Math.min(size, pageCount - start)
    chunks.push(Array.from({ length }, (_, i) => start + i))
  }
  return chunks
}

import {
  PDFArray,
  PDFHexString,
  PDFNumber,
  PDFOperator,
  type PDFContext,
  type PDFFont,
} from '@cantoo/pdf-lib'

interface FontkitFont {
  unitsPerEm: number
  ascent: number
  descent: number
  layout(text: string): {
    glyphs: { advanceWidth: number }[]
    positions: { xAdvance: number; xOffset: number; yOffset: number }[]
  }
  hasGlyphForCodePoint(cp: number): boolean
}

function fontkitFont(font: PDFFont): FontkitFont {
  return (font as unknown as { embedder: { font: FontkitFont } }).embedder.font
}

/** pdf-lib types operator names as an enum that isn't convenient to extend. */
function op(name: string, args: (PDFArray | PDFNumber)[]): PDFOperator {
  return PDFOperator.of(name as never, args as never)
}

/**
 * Operators that show one line of text, honouring the font's glyph offsets.
 *
 * pdf-lib's own encodeText keeps only glyph ids, so Thai tone marks above a vowel
 * (ที่, ผู้, น้ำ) land on top of each other. Here horizontal offsets go into the TJ
 * array and vertical ones into text rise.
 */
export function shapedText(
  context: PDFContext,
  font: PDFFont,
  text: string,
  size: number,
): PDFOperator[] {
  if (!text) return []
  const fk = fontkitFont(font)
  // Same layout call as encodeText, so glyph i is always hex digits [4i, 4i+4).
  const hex = font.encodeText(text).asString()
  const { glyphs, positions } = fk.layout(text)
  const k = 1000 / fk.unitsPerEm

  const ops: PDFOperator[] = []
  let array = PDFArray.withContext(context)
  let run = ''
  let rise = 0

  const flushRun = () => {
    if (run) array.push(PDFHexString.of(run))
    run = ''
  }
  const move = (units: number) => {
    if (Math.abs(units) < 0.01) return
    flushRun()
    array.push(PDFNumber.of(-units))
  }
  const flushArray = () => {
    flushRun()
    if (array.size() > 0) ops.push(op('TJ', [array]))
    array = PDFArray.withContext(context)
  }

  glyphs.forEach((glyph, i) => {
    const p = positions[i]
    const nextRise = (p.yOffset * k * size) / 1000
    if (Math.abs(nextRise - rise) > 0.001) {
      flushArray()
      ops.push(op('Ts', [PDFNumber.of(nextRise)]))
      rise = nextRise
    }
    move(p.xOffset * k)
    run += hex.slice(i * 4, i * 4 + 4)
    move((p.xAdvance - glyph.advanceWidth - p.xOffset) * k)
  })
  flushArray()
  if (rise !== 0) ops.push(op('Ts', [PDFNumber.of(0)]))
  return ops
}

export function textWidth(font: PDFFont, text: string, size: number): number {
  const fk = fontkitFont(font)
  const total = fk.layout(text).positions.reduce((sum, p) => sum + p.xAdvance, 0)
  return (total / fk.unitsPerEm) * size
}

/** Distance from the top of a CSS line box to the baseline. */
export function baselineOffset(font: PDFFont, size: number, lineHeight: number): number {
  const fk = fontkitFont(font)
  const ascent = fk.ascent / fk.unitsPerEm
  const descent = Math.abs(fk.descent) / fk.unitsPerEm
  return ((lineHeight - (ascent + descent)) / 2 + ascent) * size
}

export function unsupportedCharacters(font: PDFFont, text: string): string[] {
  const fk = fontkitFont(font)
  const missing = new Set<string>()
  for (const ch of text) {
    if (!/[\s\u200b-\u200d\ufeff]/.test(ch) && !fk.hasGlyphForCodePoint(ch.codePointAt(0)!)) {
      missing.add(ch)
    }
  }
  return [...missing]
}

/** Word wrap that also works for Thai, which has no spaces between words. */
export function wrapText(font: PDFFont, text: string, size: number, maxWidth: number): string {
  const segmenter = new Intl.Segmenter('th', { granularity: 'word' })
  return text
    .split(/\r\n|\r|\n/)
    .map((paragraph) => {
      const lines: string[] = []
      let line = ''
      for (const { segment } of segmenter.segment(paragraph)) {
        if (line && textWidth(font, (line + segment).trimEnd(), size) > maxWidth) {
          lines.push(line.trimEnd())
          line = segment.trimStart()
        } else {
          line += segment
        }
      }
      lines.push(line)
      return lines.join('\n')
    })
    .join('\n')
}

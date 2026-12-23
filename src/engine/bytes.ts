import {
  PDFRawStream,
  PDFStreamWriter,
  type PDFDocument,
  type PDFObject,
} from '@cantoo/pdf-lib'

/**
 * A file that pdf-lib can read without copying it. pdf-lib takes a `slice` of every stream when it
 * reads a file and another when it copies a page, so a 100 MB scan would need 200 MB more.
 * The slices share memory with the file: nothing may write to them.
 */
class SharedBytes extends Uint8Array<ArrayBuffer> {
  override slice(start?: number, end?: number): Uint8Array<ArrayBuffer> {
    return this.subarray(start, end) // also a SharedBytes
  }
}

export function shared(bytes: Uint8Array): Uint8Array {
  return new SharedBytes(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength)
}

/** Shorter streams are copied, which keeps the number of parts low. */
const MIN_PART = 64 * 1024
const BUFFER = 256 * 1024

type Writable = { sizeInBytes(): number; copyBytesInto(buffer: Uint8Array, offset: number): number }

/** Collects a file as parts. Large ones are kept as they are, not copied. */
class Parts {
  readonly list: Uint8Array[] = []
  size = 0
  private buffer = new Uint8Array(BUFFER)
  private used = 0

  text(value: string): void {
    this.bytes(Uint8Array.from(value, (c) => c.charCodeAt(0)))
  }

  bytes(value: Uint8Array): void {
    if (value.length >= MIN_PART) {
      this.flush()
      this.list.push(value)
    } else {
      this.reserve(value.length).set(value, this.used)
      this.used += value.length
    }
    this.size += value.length
  }

  object(value: Writable): void {
    const written = value.copyBytesInto(this.reserve(value.sizeInBytes()), this.used)
    this.used += written
    this.size += written
  }

  private reserve(length: number): Uint8Array {
    if (this.used + length > this.buffer.length) {
      this.flush()
      if (length > this.buffer.length) this.buffer = new Uint8Array(length)
    }
    return this.buffer
  }

  flush(): void {
    if (this.used === 0) return
    this.list.push(this.buffer.subarray(0, this.used))
    this.buffer = new Uint8Array(BUFFER)
    this.used = 0
  }
}

/** `computeBufferSize` is protected, but it is what lays out the file. */
type Layout = {
  computeBufferSize(incremental: false): Promise<{
    size: number
    header: Writable
    indirectObjects: [{ objectNumber: number; generationNumber: number }, PDFObject][]
    trailer: Writable
  }>
}

/**
 * Same file as `doc.save({ updateFieldAppearances: false })`, but in parts: `save` would need one
 * more buffer of the size of the whole file. `doc` cannot be used afterwards.
 */
export async function saveInParts(doc: PDFDocument): Promise<Uint8Array[]> {
  await doc.flush()
  const writer = PDFStreamWriter.forContext(doc.context, 50) as unknown as Layout
  const { size, header, indirectObjects, trailer } = await writer.computeBufferSize(false)

  const parts = new Parts()
  parts.object(header)
  parts.text('\n\n')
  for (const [ref, object] of indirectObjects) {
    parts.text(`${ref.objectNumber} ${ref.generationNumber} obj\n`)
    if (object instanceof PDFRawStream && object.contents.length >= MIN_PART) {
      object.updateDict()
      parts.object(object.dict)
      parts.text('\nstream\n')
      parts.bytes(object.contents)
      parts.text('\nendstream')
    } else {
      parts.object(object)
    }
    parts.text('\nendobj\n\n')
  }
  parts.object(trailer)
  parts.flush()
  // The file says at which byte each object starts, so a difference would make it unreadable.
  if (parts.size !== size) throw new Error(`Wrote ${parts.size} bytes instead of ${size}`)
  return parts.list
}

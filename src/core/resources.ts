import regularUrl from '@expo-google-fonts/sarabun/400Regular/Sarabun_400Regular.ttf?url'
import boldUrl from '@expo-google-fonts/sarabun/700Bold/Sarabun_700Bold.ttf?url'
import {
  GlobalWorkerOptions,
  PasswordResponses,
  getDocument,
  type PDFDocumentProxy,
} from 'pdfjs-dist/legacy/build/pdf.mjs'
import type { ImageAsset } from '../engine/types'
import { RemoteFile } from './remoteFile'
import workerUrl from './pdfWorker?worker&url'

/** Phones and tablets: far less memory for a page than a computer has. */
export const onPhone = globalThis.matchMedia?.('(pointer: coarse)').matches ?? false

/**
 * Decoded images take 4 bytes a pixel, whatever the size on screen: one 6600 x 5100 scan is 135 MB,
 * and iOS stops a WebView after a few of those. pdf.js shrinks images above this limit (64 MB).
 * Only for the screen: a saved file keeps the original images.
 */
const MAX_IMAGE_BYTES = 16_000_000 * 4

/** Prefixed because @font-face is document-wide: it must not clash with the host page. */
export const FONT_FAMILY = 'PDFService Sarabun'

const absolute = (url: string) => new URL(url, import.meta.url).href
// Copied next to the bundle by scripts/build.mjs.
const pdfjsBase = import.meta.env.DEV
  ? new URL('/node_modules/pdfjs-dist/', location.href).href
  : absolute('./pdfjs/')

GlobalWorkerOptions.workerSrc = absolute(workerUrl)

let fonts: Promise<{ regular: Uint8Array; bold: Uint8Array }> | undefined

/** Fetches the fonts once: the same bytes draw the screen and go into the exported file. */
export function loadFonts() {
  fonts ??= (async () => {
    const [regular, bold] = await Promise.all(
      [regularUrl, boldUrl].map(async (url) => {
        const response = await fetch(absolute(url))
        if (!response.ok) throw new Error(`Font request failed: ${response.status}`)
        return new Uint8Array(await response.arrayBuffer())
      }),
    )
    for (const [bytes, weight] of [[regular, '400'], [bold, '700']] as const) {
      const face = new FontFace(FONT_FAMILY, bytes.slice().buffer, { weight })
      document.fonts.add(await face.load())
    }
    return { regular, bold }
  })().catch((error) => {
    fonts = undefined
    throw error
  })
  return fonts
}

/** Thrown when the user dismisses the password prompt. */
export class PasswordCancelled extends Error {}

const READ_CHUNK = 8 * 1024 * 1024

/** In pieces, because iOS fails to read a large Blob (seen at 111 MB) in one go. */
export async function readBlob(blob: Blob): Promise<Uint8Array> {
  const bytes = new Uint8Array(blob.size)
  for (let at = 0; at < blob.size; at += READ_CHUNK) {
    bytes.set(new Uint8Array(await blob.slice(at, at + READ_CHUNK).arrayBuffer()), at)
  }
  return bytes
}

/**
 * Safari first copies everything a Blob is made of into one buffer, but only refers to other Blobs.
 * Going through small ones keeps that buffer small.
 */
export function joinParts(parts: Uint8Array[], type: string): Blob {
  const blobs: Blob[] = []
  let group: BlobPart[] = []
  let size = 0
  const flush = () => {
    blobs.push(new Blob(group))
    group = []
    size = 0
  }
  for (const part of parts) {
    for (let at = 0; at < part.length; at += READ_CHUNK) {
      const piece = part.subarray(at, at + READ_CHUNK)
      if (size + piece.length > READ_CHUNK) flush()
      group.push(piece as BlobPart)
      size += piece.length
    }
  }
  flush()
  return new Blob(blobs, { type })
}

/** Takes over `file`: bytes move to the pdf.js worker, and `pdf.getData()` gives a copy back. */
export async function openPdf(
  file: Uint8Array | RemoteFile,
  askPassword: (wrong: boolean) => Promise<string | null>,
): Promise<{ pdf: PDFDocumentProxy; password?: string }> {
  let password: string | undefined
  let cancelled = false
  const task = getDocument({
    ...(file instanceof RemoteFile
      ? { range: file, disableStream: !file.background, disableAutoFetch: true }
      : { data: file }),
    canvasMaxAreaInBytes: onPhone ? MAX_IMAGE_BYTES : undefined,
    cMapUrl: `${pdfjsBase}cmaps/`,
    standardFontDataUrl: `${pdfjsBase}standard_fonts/`,
    wasmUrl: `${pdfjsBase}wasm/`,
    iccUrl: `${pdfjsBase}iccs/`,
    verbosity: 0,
  })
  task.onPassword = (update: (value: string) => void, reason: number) => {
    void askPassword(reason === PasswordResponses.INCORRECT_PASSWORD).then((value) => {
      if (value === null) {
        cancelled = true
        void task.destroy()
      } else {
        password = value
        update(value)
      }
    })
  }
  try {
    const pdf = await (file instanceof RemoteFile ? file.guard(task.promise) : task.promise)
    return { pdf, password }
  } catch (error) {
    if (!cancelled) void task.destroy()
    if (cancelled) throw new PasswordCancelled()
    throw error
  }
}

const MAX_IMAGE_SIDE = 2400

/**
 * Redraws the image through a canvas. That bakes in EXIF rotation (which PDF ignores),
 * accepts any format the browser can show, and caps the size.
 */
export async function importImage(blob: Blob): Promise<ImageAsset> {
  const bitmap = await createImageBitmap(blob)
  const ratio = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(bitmap.width * ratio))
  canvas.height = Math.max(1, Math.round(bitmap.height * ratio))
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  return canvasToAsset(canvas, blob.type === 'image/jpeg' ? 'image/jpeg' : 'image/png')
}

export async function canvasToAsset(
  canvas: HTMLCanvasElement,
  mime: ImageAsset['mime'],
): Promise<ImageAsset> {
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, 0.92))
  if (!blob) throw new Error('Could not encode image')
  return {
    id: newId(),
    bytes: new Uint8Array(await blob.arrayBuffer()),
    mime,
    width: canvas.width,
    height: canvas.height,
  }
}

/** crypto.randomUUID only exists on https pages; hosts may be on plain http. */
export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function downloadBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

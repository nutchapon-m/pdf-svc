export interface SourceDoc {
  id: string
  name: string
  bytes: Uint8Array
  password?: string
}

/** One page of the working document. Points into a source; the source itself is never modified. */
export interface PageRef {
  id: string
  sourceId: string
  /** Zero-based index in the source file. */
  index: number
  /** Visible box in PDF user space: [x0, y0, x1, y1]. */
  view: [number, number, number, number]
  /** /Rotate stored in the source file. */
  baseRotation: number
  /** Extra clockwise rotation added by the user. */
  rotation: number
}

/**
 * Position on the *unrotated* page, in points, origin at the top-left, y pointing down.
 * `rot` is clockwise, about the centre.
 */
export interface Box {
  cx: number
  cy: number
  w: number
  h: number
  rot: number
}

interface AnnotationBase extends Box {
  id: string
  pageId: string
}

export interface TextAnnotation extends AnnotationBase {
  type: 'text'
  text: string
  size: number
  color: string
  bold: boolean
}

export interface ImageAnnotation extends AnnotationBase {
  type: 'image' | 'signature'
  assetId: string
  /** Shared by the copies made when one signature is put on every page. */
  groupId?: string
}

export interface HighlightAnnotation extends AnnotationBase {
  type: 'highlight'
  color: string
  /** Bars inside the box, as fractions of its width and height. */
  rects: { x: number; y: number; w: number; h: number }[]
}

export type Annotation = TextAnnotation | ImageAnnotation | HighlightAnnotation

/** Text -> string; checkbox / radio -> the "on" value or "Off"; lists -> selected export values. */
export type FieldValue = string | string[]
/** sourceId -> field name -> value. Only holds fields the user changed. */
export type FormValues = Record<string, Record<string, FieldValue>>

export interface ImageAsset {
  id: string
  bytes: Uint8Array
  mime: 'image/png' | 'image/jpeg'
  width: number
  height: number
}

export interface DocState {
  pages: PageRef[]
  annotations: Annotation[]
  forms: FormValues
}

export interface BuildInput extends DocState {
  sources: SourceDoc[]
  assets: ImageAsset[]
  fonts: { regular: Uint8Array; bold: Uint8Array }
  /** Bake form fields into the page so they can no longer be edited. */
  flattenForms?: boolean
}

export interface BuildWarning {
  code: 'unsupported-characters' | 'field-failed'
  detail: string
}

export interface BuildResult {
  /** The file, in order. Large parts share memory with the sources. */
  parts: Uint8Array[]
  warnings: BuildWarning[]
}

/** CSS line-height used by both the on-screen text box and the exported text. */
export const LINE_HEIGHT = 1.5

/**
 * Runs in the pdf.js worker, before pdf.js. It decodes JPEGs with `ImageDecoder` and asks for a
 * smaller result when an image is over the limit, but Safari ignores that request and returns the
 * full size: 135 MB for a 6600 x 5100 scan. Older versions have no `ImageDecoder`, and pdf.js then
 * decodes in JavaScript, which takes even more. `createImageBitmap` can do both everywhere.
 */
interface Init {
  data: Uint8Array<ArrayBuffer>
  type: string
  desiredWidth?: number
  desiredHeight?: number
}
interface Decoder {
  decode(): Promise<{ image: unknown }>
  close(): void
}
interface DecoderClass {
  new (init: Init): Decoder
  isTypeSupported(type: string): Promise<boolean>
}

const scope = globalThis as unknown as { ImageDecoder?: DecoderClass }
const Native = scope.ImageDecoder

class BitmapDecoder implements Decoder {
  private readonly init: Init
  constructor(init: Init) {
    this.init = init
  }
  async decode() {
    const { data, type, desiredWidth: resizeWidth, desiredHeight: resizeHeight } = this.init
    const bitmap = await createImageBitmap(
      new Blob([data], { type }),
      resizeWidth && resizeHeight ? { resizeWidth, resizeHeight, resizeQuality: 'high' } : undefined,
    )
    // pdf.js reads the size from these, as on the VideoFrame of a real ImageDecoder.
    return { image: Object.assign(bitmap, { displayWidth: bitmap.width, displayHeight: bitmap.height }) }
  }
  close() {}
}

// Without a worker, pdf.js loads this into the host page, whose globals are not ours to change.
if (typeof document === 'undefined') scope.ImageDecoder = class {
  static async isTypeSupported(type: string) {
    return type === 'image/jpeg' || ((await Native?.isTypeSupported(type)) ?? false)
  }
  constructor(init: Init) {
    return Native && !init.desiredWidth ? new Native(init) : new BitmapDecoder(init)
  }
} as unknown as DecoderClass

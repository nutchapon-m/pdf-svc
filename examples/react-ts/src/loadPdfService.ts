import type { PdfServiceGlobal } from './pdf-service'

const CDN_URL: string = import.meta.env.VITE_PDF_SERVICE_URL ?? 'http://localhost:4173/v1/pdf-service.js'

let loading: Promise<PdfServiceGlobal> | undefined

/** Adds the CDN script once, however many components ask for it. */
export function loadPdfService(): Promise<PdfServiceGlobal> {
  loading ??= new Promise<PdfServiceGlobal>((resolve, reject) => {
    if (window.PDFService) return resolve(window.PDFService)
    const script = document.createElement('script')
    script.src = CDN_URL
    script.onload = () => resolve(window.PDFService)
    script.onerror = () => {
      script.remove()
      loading = undefined // the next call tries again
      reject(new Error(`Could not load ${CDN_URL}`))
    }
    document.head.append(script)
  })
  return loading
}

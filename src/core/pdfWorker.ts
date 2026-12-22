import './imageDecoder' // first: pdf.js looks for ImageDecoder when it starts
// @ts-expect-error pdf.js has no types for its worker. Exported for its fallback without a worker.
export { WorkerMessageHandler } from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs'

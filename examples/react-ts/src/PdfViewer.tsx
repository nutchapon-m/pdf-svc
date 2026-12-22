import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { loadPdfService } from './loadPdfService'
import type { ActivityEvent, Locale, OutputFile, PdfEditor, Theme } from './pdf-service'

export interface PdfViewerProps {
  /** Changing it opens the new document and discards unsaved edits. */
  src: string | Blob
  /** Can change at any time; edits are kept. */
  locale?: Locale
  /** Colours, corners, font and extra CSS. Can change at any time; edits are kept. */
  theme?: Theme
  /** Changing it starts a new editor, which discards unsaved edits. */
  readOnly?: boolean
  /** Throw (or reject) to tell the user that saving failed. */
  onSave: (file: OutputFile) => void | Promise<void>
  /** Runs on every change, e.g. to track `editor.dirty`. */
  onChange?: (event: { pageCount: number; dirty: boolean }) => void
  /** Every action, for your logs. See `Activities` in pdf-service.d.ts for the list. */
  onActivity?: (event: ActivityEvent) => void
  /** Gives access to merge(), export(), setFormValues() and so on. */
  onReady?: (editor: PdfEditor) => void
  /** For the box around the editor, which needs a height. Use `theme` for what is inside. */
  style?: CSSProperties
}

export function PdfViewer(props: PdfViewerProps) {
  const { src, locale = 'th', theme, readOnly = false, style } = props
  const box = useRef<HTMLDivElement>(null)
  const [editor, setEditor] = useState<PdfEditor | null>(null)
  const [failed, setFailed] = useState(false)

  // Lets the editor call the newest callbacks without being created again.
  const latest = useRef(props)
  useEffect(() => {
    latest.current = props
  })

  useEffect(() => {
    let cancelled = false
    let created: PdfEditor | undefined
    const start = async () => {
      const service = await loadPdfService()
      if (cancelled) return // StrictMode mounts twice
      const instance = await service.create({
        target: box.current!,
        locale: latest.current.locale,
        theme: latest.current.theme,
        readOnly,
        onSave: (file) => latest.current.onSave(file),
        onChange: (event) => latest.current.onChange?.(event),
        onActivity: (event) => latest.current.onActivity?.(event),
      })
      if (cancelled) return instance.destroy()
      created = instance
      setEditor(instance)
      latest.current.onReady?.(instance)
    }
    start().catch((error) => {
      console.error(error)
      if (!cancelled) setFailed(true)
    })
    return () => {
      cancelled = true
      created?.destroy()
      setEditor(null)
      setFailed(false)
    }
  }, [readOnly])

  useEffect(() => {
    // The editor shows the error itself when a file cannot be opened.
    editor?.open(src).catch(() => {})
  }, [editor, src])

  useEffect(() => {
    editor?.setLocale(locale)
  }, [editor, locale])

  useEffect(() => {
    editor?.setTheme(theme ?? {})
  }, [editor, theme])

  if (failed) return <p role="alert">{locale === 'en' ? 'Could not load the PDF editor.' : 'โหลดตัวแก้ไข PDF ไม่สำเร็จ'}</p>
  return <div ref={box} style={{ height: 800, ...style }} />
}

import { useEffect, useState } from 'react'
import { PdfViewer } from './PdfViewer'
import type { Locale, OutputFile } from './pdf-service'

async function upload({ blob }: OutputFile) {
  const res = await fetch('/api/documents/1042', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/pdf' },
    body: blob,
  })
  // The editor tells the user and keeps the edits.
  if (!res.ok) throw new Error(`Upload failed: HTTP ${res.status}`)
}

export function App() {
  const [locale, setLocale] = useState<Locale>('th')
  const [dirty, setDirty] = useState(false)

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  return (
    <>
      <p>
        <label>
          ภาษา / Language{' '}
          <select value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>
            <option value="th">ไทย</option>
            <option value="en">English</option>
          </select>
        </label>{' '}
        {dirty && <span>● ยังไม่ได้บันทึก</span>}
      </p>
      <PdfViewer
        src="/files/sample.pdf"
        locale={locale}
        onChange={(event) => setDirty(event.dirty)}
        onSave={upload}
        style={{ height: 'calc(100vh - 90px)' }}
      />
    </>
  )
}

import { useEffect, useState } from 'react'
import { PdfViewer } from './PdfViewer'
import type { ActivityEvent, Locale, OutputFile, Theme } from './pdf-service'

const THEMES: Record<string, Theme | undefined> = {
  default: undefined,
  brand: { primary: '#7a2e8e', radius: '14px', css: '.toolbar { padding: 10px 14px; }' },
  dark: {
    colorScheme: 'dark',
    primary: '#7cc4ff',
    onPrimary: '#10202c',
    text: '#e8edf0',
    mutedText: '#a3b0b8',
    border: '#3a464e',
    surface: '#1d262c',
    background: '#11181c',
    danger: '#d6453b',
  },
}

async function upload({ blob }: OutputFile) {
  const res = await fetch('/api/documents/1042', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/pdf' },
    body: blob,
  })
  // The editor tells the user and keeps the edits.
  if (!res.ok) throw new Error(`Upload failed: HTTP ${res.status}`)
}

/** sendBeacon also gets through when the user is leaving the page. */
function log(event: ActivityEvent) {
  const entry = { ...event, documentId: 1042 } // add what your backend needs
  navigator.sendBeacon('/api/logs', new Blob([JSON.stringify(entry)], { type: 'application/json' }))
}

export function App() {
  const [locale, setLocale] = useState<Locale>('th')
  const [theme, setTheme] = useState('default')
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
        <label>
          ธีม / Theme{' '}
          <select value={theme} onChange={(e) => setTheme(e.target.value)}>
            <option value="default">ค่าเริ่มต้น</option>
            <option value="brand">สีแบรนด์</option>
            <option value="dark">มืด</option>
          </select>
        </label>{' '}
        {dirty && <span>● ยังไม่ได้บันทึก</span>}
      </p>
      <PdfViewer
        src="/files/sample.pdf"
        locale={locale}
        theme={THEMES[theme]}
        onChange={(event) => setDirty(event.dirty)}
        onActivity={log}
        onSave={upload}
        style={{ height: 'calc(100vh - 90px)' }}
      />
    </>
  )
}

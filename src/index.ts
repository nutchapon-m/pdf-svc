import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import type { EditorOptions, PdfEditor } from './api'
import { EditorCore } from './core/editor'
import { loadFonts } from './core/resources'
import { App } from './ui/App'
import { themeSetter } from './ui/theme'
import css from './ui/styles.css?inline'

export type * from './api'

export async function create(options: EditorOptions): Promise<PdfEditor> {
  const target =
    typeof options.target === 'string' ? document.querySelector(options.target) : options.target
  if (!(target instanceof HTMLElement)) {
    throw new Error(`[pdf-service] target not found: ${String(options.target)}`)
  }

  // Shadow DOM: host styles don't leak in, ours don't leak out.
  const host = document.createElement('div')
  host.style.cssText = 'display:block;width:100%;height:100%;min-height:480px'
  const shadow = host.attachShadow({ mode: 'open' })
  // A constructed sheet is not blocked by a host CSP without 'unsafe-inline'.
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(css)
  shadow.adoptedStyleSheets = [sheet]
  const mount = document.createElement('div')
  mount.className = 'mount'
  shadow.append(mount)
  target.append(host)

  const editor = new EditorCore(options)
  editor.applyTheme = themeSetter(shadow, mount)
  editor.setTheme(options.theme ?? {})
  const root = createRoot(mount, {
    // A crash would leave an empty box; make sure the host hears about it.
    onUncaughtError: (error) => editor.reportCrash(error),
  })
  editor.onDestroy = () => {
    root.unmount()
    host.remove()
  }
  root.render(createElement(App, { editor }))

  try {
    await loadFonts()
  } catch (error) {
    editor.destroy()
    throw error
  }
  // A bad file is shown in the editor and sent to onError; the editor itself stays usable.
  if (options.src) await editor.open(options.src).catch(() => {})
  return editor
}

import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from 'react'
import type { EditorCore } from '../core/editor'
import { clamp, displaySize } from '../core/geometry'
import type { PageRef } from '../engine/types'
import { EditorContext, useEditor, useFollowCurrent, useUi } from './context'
import { Dialogs, FileButton } from './dialogs'
import { Icon } from './icons'
import { PageView } from './PageView'
import { Sidebar } from './Sidebar'
import { ToolOptions, Toolbar } from './Toolbar'
import { usePinch } from './usePinch'

export function App({ editor }: { editor: EditorCore }) {
  return (
    <EditorContext value={editor}>
      <Shell />
    </EditorContext>
  )
}

const isTyping = (target: EventTarget) =>
  target instanceof Element && !!target.closest('input:not([type=checkbox]):not([type=radio]), textarea, select')

function Shell() {
  const editor = useEditor()
  const { t } = editor
  const pages = useUi((s) => s.doc.pages)
  const zoom = useUi((s) => s.zoom)
  const sidebar = useUi((s) => s.sidebar)
  const loading = useUi((s) => s.loading)
  const current = useUi((s) => s.currentPage)
  const toast = useUi((s) => s.toast)
  const opened = useUi((s) => s.opened)
  const root = useRef<HTMLDivElement>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [dropping, setDropping] = useState(false)
  useFollowCurrent(root)
  usePinch(scroller)

  useEffect(() => {
    let wasNarrow = false
    const observer = new ResizeObserver(() => {
      setWidth(scroller.current!.clientWidth)
      // Phones have no room for the panel next to the page.
      const narrow = root.current!.offsetWidth < 720
      if (narrow && !wasNarrow) editor.set({ sidebar: false })
      wasNarrow = narrow
    })
    observer.observe(scroller.current!)
    return () => observer.disconnect()
  }, [editor])

  useEffect(() => {
    return editor.onScrollRequest((id) => {
      const view = scroller.current
      const page = view?.querySelector<HTMLElement>(`[data-page-id="${id}"]`)
      if (view && page) view.scrollTo({ top: page.offsetTop - 16 })
    })
  }, [editor])

  useEffect(() => {
    // Braces matter: newer browsers return a promise here, which React would treat as cleanup.
    void scroller.current?.scrollTo({ top: 0, left: 0 })
  }, [opened])

  const fit = useMemo(() => {
    const widest = Math.max(1, ...pages.map((p) => displaySize(p).w))
    return clamp((width - 48) / widest, 0.2, 1.9)
  }, [pages, width])
  const scale = zoom ?? fit
  // On narrow screens one landscape page would make every other page tiny, so fit each alone.
  const scaleOf = (page: PageRef) =>
    zoom ?? (width < 720 ? clamp((width - 32) / displaySize(page).w, 0.2, 1.9) : fit)

  // Keep the same spot in view when the zoom changes. A pinch does this itself.
  const lastScale = useRef(scale)
  useEffect(() => {
    const view = scroller.current
    if (view && lastScale.current !== scale && !editor.state.pinching) view.scrollTop *= scale / lastScale.current
    lastScale.current = scale
  }, [editor, scale])

  const onScroll = () => {
    const view = scroller.current!
    const middle = view.scrollTop + view.clientHeight / 2
    const elements = [...view.querySelectorAll<HTMLElement>('.page')]
    const index = elements.findLastIndex((el) => el.offsetTop <= middle)
    if (elements.length) editor.setCurrentPage(Math.max(index, 0) + 1)
  }

  /**
   * Esc only backs out of what is active here. Letting it out would also close a modal the
   * editor is embedded in, and lose the work. View-only has nothing to lose, so it passes.
   */
  const onEscape = (e: KeyboardEvent) => {
    if (editor.options.readOnly) return
    e.stopPropagation()
    if (e.nativeEvent.isComposing) return // Esc belongs to the input method
    e.preventDefault() // a native <dialog> closes on the default action
    // Leaving a field drops focus to the host page, where the next Esc would close its modal.
    root.current?.focus({ preventScroll: true })
    if (!isTyping(e.target)) editor.setTool('select')
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') return onEscape(e)
    if (isTyping(e.target) || (e.target as Element).closest('dialog') || editor.options.readOnly) return
    const { selectedAnnotation: id, doc } = editor.state
    const selected = doc.annotations.find((a) => a.id === id)
    const mod = e.metaKey || e.ctrlKey
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
    }
    if (mod && e.key.toLowerCase() === 'z') {
      if (e.shiftKey) editor.redo()
      else editor.undo()
    } else if (mod && e.key.toLowerCase() === 'y') {
      editor.redo()
    } else if (selected && (e.key === 'Delete' || e.key === 'Backspace')) {
      editor.removeAnnotation(selected.id)
    } else if (selected && arrows[e.key]) {
      // `rot` undoes the page rotation, so this moves along the screen axes for upright items.
      const [dx, dy] = arrows[e.key].map((n) => n * (e.shiftKey ? 10 : 1))
      const t = (selected.rot * Math.PI) / 180
      editor.updateAnnotation(
        selected.id,
        {
          cx: selected.cx + dx * Math.cos(t) - dy * Math.sin(t),
          cy: selected.cy + dx * Math.sin(t) + dy * Math.cos(t),
        },
        `nudge:${selected.id}`,
      )
    } else {
      return
    }
    e.preventDefault()
    e.stopPropagation()
  }

  const canDrop = pages.length ? editor.has('merge') : editor.has('open')
  const hasFiles = (e: DragEvent) => canDrop && e.dataTransfer.types.includes('Files')

  return (
    <div
      ref={root}
      className="app"
      lang={editor.state.locale}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onDragOver={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        setDropping(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false)
      }}
      onDrop={(e) => {
        if (!hasFiles(e)) return
        e.preventDefault()
        setDropping(false)
        void editor.merge([...e.dataTransfer.files]).catch(() => {})
      }}
    >
      <Toolbar scale={pages[current - 1] ? scaleOf(pages[current - 1]) : fit} />
      <ToolOptions />
      <div className="body">
        {sidebar && pages.length > 0 && <Sidebar />}
        <main ref={scroller} data-scroller="" onScroll={onScroll} tabIndex={-1}>
          {pages.map((page, i) => (
            <PageView key={page.id} page={page} number={i + 1} scale={scaleOf(page)} />
          ))}
          {pages.length === 0 && !loading && (
            <div className="empty">
              <h2>{t('emptyTitle')}</h2>
              {editor.has('open') && (
                <>
                  <p>{t('emptyHint')}</p>
                  <FileButton
                    accept="application/pdf,.pdf"
                    multiple
                    className="primary"
                    label={<><Icon name="open" /> {t('open')}</>}
                    onFiles={(files) => void editor.open(files).catch(() => {})}
                  />
                </>
              )}
            </div>
          )}
        </main>
        {pages.length > 0 && <div className="counter">{t('pageOf', { n: current, total: pages.length })}</div>}
        {loading && <div className="loading" role="status">{t('loading')}</div>}
        {dropping && <div className="dropzone">{t('dropHint')}</div>}
        {toast && (
          <div key={toast.id} className={`toast ${toast.tone}`} role={toast.tone === 'error' ? 'alert' : 'status'}>
            {toast.message}
            <button type="button" aria-label={t('close')} onClick={() => editor.set({ toast: null })}>×</button>
          </div>
        )}
      </div>
      <Dialogs />
    </div>
  )
}

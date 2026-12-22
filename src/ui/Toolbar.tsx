import type { MouseEvent } from 'react'
import { importImage } from '../core/resources'
import type { Annotation, ImageAnnotation } from '../engine/types'
import { textPatch } from './layout'
import { useEditor, useUi } from './context'
import { FileButton, Swatches } from './dialogs'
import { Icon, Spinner, type IconName } from './icons'

const PDF = 'application/pdf,.pdf'
const TEXT_COLORS = ['#1a1a1a', '#1747b5', '#c22f2f', '#1d7a46']
const HIGHLIGHT_COLORS = ['#ffe14d', '#9ff0a5', '#ffb3d1', '#a8dcff']

export function Toolbar({ scale }: { scale: number }) {
  const editor = useEditor()
  const { t } = editor
  const tool = useUi((s) => s.tool)
  const canUndo = useUi((s) => s.canUndo)
  const canRedo = useUi((s) => s.canRedo)
  const busy = useUi((s) => s.busy)
  const sidebar = useUi((s) => s.sidebar)
  const hasDoc = useUi((s) => s.doc.pages.length > 0)

  const label = (icon: IconName, text: string) => (
    <>
      <Icon name={icon} />
      <span>{text}</span>
    </>
  )
  const iconButton = (icon: IconName, text: string, run: () => void, disabled = false) => (
    <button type="button" className="square" title={text} aria-label={text} disabled={disabled} onClick={run}>
      <Icon name={icon} />
    </button>
  )
  const toolButton = (name: 'text' | 'signature' | 'highlight') =>
    editor.has(name) && (
      <button
        type="button"
        title={t(name)}
        aria-pressed={tool === name}
        disabled={!hasDoc}
        onClick={() => editor.setTool(tool === name && name !== 'signature' ? 'select' : name)}
      >
        {label(name, t(name))}
      </button>
    )

  return (
    <div className="toolbar" role="toolbar">
      <div className="group">
        <button
          type="button"
          className="square"
          title={t('pages')}
          aria-label={t('pages')}
          aria-pressed={sidebar}
          disabled={!hasDoc}
          onClick={() => editor.set({ sidebar: !sidebar })}
        >
          <Icon name="panel" />
        </button>
        {editor.has('open') && (
          <FileButton accept={PDF} multiple title={t('open')} label={label('open', t('open'))}
            onFiles={(files) => void editor.open(files).catch(() => {})} />
        )}
        {editor.has('merge') && (
          <FileButton accept={PDF} multiple disabled={!hasDoc} title={t('merge')} label={label('merge', t('merge'))}
            onFiles={(files) => void editor.merge(files).catch(() => {})} />
        )}
        {editor.has('split') && (
          <button type="button" title={t('split')} disabled={!hasDoc} onClick={() => editor.set({ dialog: 'split' })}>
            {label('split', t('split'))}
          </button>
        )}
      </div>
      {!editor.options.readOnly && (
        <div className="group">
          {toolButton('text')}
          {toolButton('signature')}
          {editor.has('image') && (
            <FileButton accept="image/*" disabled={!hasDoc} title={t('image')} label={label('image', t('image'))}
              onFiles={async ([file]) => {
                try {
                  const assetId = editor.addAsset(await importImage(file))
                  editor.setTool('image')
                  editor.set({ pending: { kind: 'image', assetId } })
                } catch {
                  editor.toast(t('errImage'))
                }
              }} />
          )}
          {toolButton('highlight')}
        </div>
      )}
      {!editor.options.readOnly && (
        <div className="group">
          {iconButton('undo', t('undo'), () => editor.undo(), !canUndo)}
          {iconButton('redo', t('redo'), () => editor.redo(), !canRedo)}
        </div>
      )}
      <div className="group end">
        {iconButton('minus', t('zoomOut'), () => editor.set({ zoom: Math.max(scale / 1.2, 0.2) }), !hasDoc)}
        <button type="button" className="zoom" title={t('fitWidth')} disabled={!hasDoc}
          onClick={() => editor.set({ zoom: null })}>
          {Math.round(scale * 75)}%
        </button>
        {iconButton('plus', t('zoomIn'), () => editor.set({ zoom: Math.min(scale * 1.2, 6) }), !hasDoc)}
        {editor.has('download') && (
          <button type="button" title={t('download')} disabled={!hasDoc}
            onClick={() => editor.set({ dialog: 'download' })}>
            {label('download', t('download'))}
          </button>
        )}
        {editor.options.onSave && !editor.options.readOnly && (
          <button type="button" className="primary" title={t(busy === 'save' ? 'saving' : 'save')}
            aria-busy={busy === 'save'} disabled={!hasDoc}
            onClick={() => void editor.save()}>
            {busy === 'save' ? <Spinner /> : <Icon name="save" />}
            <span>{t('save')}</span>
          </button>
        )}
      </div>
    </div>
  )
}

function SignatureOptions({ a }: { a: ImageAnnotation }) {
  const editor = useEditor()
  const { t } = editor
  const { pages, annotations } = useUi((s) => s.doc)
  const { groupId } = a
  const copies = annotations.filter((x) => x.type === 'signature' && groupId && x.groupId === groupId)
  const shared = copies.length > 1
  const run = (action: () => void) => (e: MouseEvent<HTMLElement>) => {
    // The clicked button may disappear; keep keyboard focus inside the editor.
    e.currentTarget.closest<HTMLElement>('.app')?.focus({ preventScroll: true })
    action()
  }
  return (
    <div className="options">
      {editor.canSignAllPages(a.id) ? (
        <button type="button" className="outlined" onClick={run(() => editor.signAllPages(a.id))}>
          {t(shared ? 'signSync' : 'signAll')}
        </button>
      ) : (
        <span role="status">{t('signedAll', { n: pages.length })}</span>
      )}
      {shared && groupId && (
        <button type="button" className="outlined" onClick={run(() => editor.removeSignatureGroup(groupId))}>
          {t('signRemoveAll')}
        </button>
      )}
    </div>
  )
}

/** Second row: what to do next with the active tool, or the style of the selected item. */
export function ToolOptions() {
  const editor = useEditor()
  const { t } = editor
  const tool = useUi((s) => s.tool)
  const pending = useUi((s) => s.pending)
  const textStyle = useUi((s) => s.textStyle)
  const highlightColor = useUi((s) => s.highlightColor)
  const selected = useUi((s): Annotation | undefined =>
    s.doc.annotations.find((a) => a.id === s.selectedAnnotation),
  )

  const pageCount = useUi((s) => s.doc.pages.length)
  const fileName = useUi((s) => (s.doc.pages.length ? editor.fileName : ''))

  if (editor.options.readOnly) return null
  if (pending) return <div className="options">{t('placeHint')}</div>

  if (tool === 'highlight' || selected?.type === 'highlight') {
    const active = selected?.type === 'highlight' ? selected : null
    return (
      <div className="options">
        <Swatches colors={HIGHLIGHT_COLORS} value={active?.color ?? highlightColor}
          onPick={(color) => {
            editor.set({ highlightColor: color })
            if (active) editor.updateAnnotation(active.id, { color })
          }} />
        {!active && <span>{t(matchMedia('(pointer: coarse)').matches ? 'highlightTouchHint' : 'highlightHint')}</span>}
      </div>
    )
  }

  if (tool === 'text' || selected?.type === 'text') {
    const active = selected?.type === 'text' ? selected : null
    const style = active ?? textStyle
    const change = (patch: Partial<typeof textStyle>) => {
      editor.set({ textStyle: { ...editor.state.textStyle, ...patch } })
      if (active) editor.updateAnnotation(active.id, textPatch(active, patch))
    }
    return (
      <div className="options">
        <label>
          {t('size')}
          <input type="number" min={4} max={400} value={style.size}
            onChange={(e) => {
              const size = Number(e.target.value)
              if (size >= 4 && size <= 400) change({ size })
            }} />
        </label>
        <button type="button" className="square" aria-label={t('bold')} title={t('bold')} aria-pressed={style.bold}
          onClick={() => change({ bold: !style.bold })}>
          <b>B</b>
        </button>
        <Swatches colors={TEXT_COLORS} value={style.color} onPick={(color) => change({ color })} />
        {!active && <span>{t('textHint')}</span>}
      </div>
    )
  }
  if (selected?.type === 'signature' && pageCount > 1) return <SignatureOptions a={selected} />

  // Always present, so that picking a tool doesn't shift the page under the pointer.
  return <div className="options file-name">{fileName}</div>
}

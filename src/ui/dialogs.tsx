import SignaturePad from 'signature_pad'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { canvasToAsset, importImage } from '../core/resources'
import { parseRanges } from '../engine/ranges'
import { useEditor, useUi } from './context'
import { Spinner } from './icons'

function Modal(props: { title: string; onClose: () => void; children: ReactNode }) {
  const editor = useEditor()
  const ref = useRef<HTMLDialogElement>(null)
  // Layout effect: close() must run before the element is removed to give focus back.
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal() // native focus trap, above everything on the host page
    // showModal() moves focus to the close button, where Enter would cancel.
    dialog.querySelector<HTMLElement>('[data-focus]')?.focus()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={props.title}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        // Handled here so that a modal on the host page doesn't close as well.
        e.stopPropagation()
        if (e.nativeEvent.isComposing) return
        e.preventDefault()
        props.onClose()
      }}
      onCancel={(e) => {
        e.preventDefault()
        props.onClose()
      }}
    >
      <header>
        <h2>{props.title}</h2>
        <button type="button" className="quiet" aria-label={editor.t('close')} onClick={props.onClose}>
          ×
        </button>
      </header>
      {props.children}
    </dialog>
  )
}

export function Dialogs() {
  const dialog = useUi((s) => s.dialog)
  const password = useUi((s) => s.password)
  if (password) return <PasswordDialog key={String(password.wrong)} />
  if (dialog === 'signature') return <SignatureDialog />
  if (dialog === 'split') return <SplitDialog />
  if (dialog === 'download') return <DownloadDialog />
  return null
}

function PasswordDialog() {
  const editor = useEditor()
  const prompt = useUi((s) => s.password)!
  const [value, setValue] = useState('')
  return (
    <Modal title={editor.t('passwordTitle')} onClose={() => prompt.resolve(null)}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          prompt.resolve(value)
        }}
      >
        <label className="stack">
          {editor.t('passwordHint', { name: prompt.name })}
          <input type="password" data-focus autoComplete="off" value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
        {prompt.wrong && <p className="problem" role="alert">{editor.t('passwordWrong')}</p>}
        <footer>
          <button type="button" onClick={() => prompt.resolve(null)}>{editor.t('cancel')}</button>
          <button type="submit" className="primary">{editor.t('ok')}</button>
        </footer>
      </form>
    </Modal>
  )
}

function SignatureDialog() {
  const editor = useEditor()
  const previous = useUi((s) => s.signatures)
  const canvas = useRef<HTMLCanvasElement>(null)
  const pad = useRef<SignaturePad | null>(null)
  const [empty, setEmpty] = useState(true)
  const [ink, setInk] = useState('#1a1a1a')

  useEffect(() => {
    const el = canvas.current!
    const ratio = Math.max(window.devicePixelRatio || 1, 2)
    el.width = el.offsetWidth * ratio
    el.height = el.offsetHeight * ratio
    el.getContext('2d')!.scale(ratio, ratio)
    const instance = new SignaturePad(el, { minWidth: 0.8, maxWidth: 2.8 })
    instance.addEventListener('endStroke', () => setEmpty(instance.isEmpty()))
    pad.current = instance
    return () => instance.off()
  }, [])

  const close = () => editor.set({ dialog: null, tool: 'select' })
  const use = (assetId: string) =>
    editor.set({
      dialog: null,
      tool: 'signature',
      pending: { kind: 'signature', assetId },
      signatures: [assetId, ...previous.filter((id) => id !== assetId)].slice(0, 4),
    })
  const recolor = (color: string) => {
    setInk(color)
    const instance = pad.current!
    instance.penColor = color
    instance.fromData(instance.toData().map((stroke) => ({ ...stroke, penColor: color })))
  }

  return (
    <Modal title={editor.t('signTitle')} onClose={close}>
      <div className="pad">
        <canvas ref={canvas} aria-label={editor.t('drawHint')} />
        {empty && <span>{editor.t('drawHint')}</span>}
      </div>
      <div className="row between">
        <Swatches colors={['#1a1a1a', '#1747b5']} value={ink} onPick={recolor} />
        <div className="row">
          <FileButton
            accept="image/*"
            label={editor.t('upload')}
            onFiles={async ([file]) => {
              try {
                use(editor.addAsset(await importImage(file)))
              } catch {
                editor.toast(editor.t('errImage'))
              }
            }}
          />
          <button
            type="button"
            disabled={empty}
            onClick={() => {
              pad.current!.clear()
              setEmpty(true)
            }}
          >
            {editor.t('clear')}
          </button>
        </div>
      </div>
      {previous.length > 0 && (
        <div className="previous">
          <span>{editor.t('previousSign')}</span>
          {previous.map((id) => (
            <button type="button" key={id} aria-label={editor.t('previousSign')} onClick={() => use(id)}>
              <img src={editor.assetUrls.get(id)} alt="" />
            </button>
          ))}
        </div>
      )}
      <footer>
        <button type="button" onClick={close}>{editor.t('cancel')}</button>
        <button
          type="button"
          className="primary"
          disabled={empty}
          onClick={async () => use(editor.addAsset(await canvasToAsset(trim(canvas.current!), 'image/png')))}
        >
          {editor.t('use')}
        </button>
      </footer>
    </Modal>
  )
}

/** Crops transparent margins, so the box on the page hugs the ink. */
function trim(source: HTMLCanvasElement): HTMLCanvasElement {
  const { width, height } = source
  const { data } = source.getContext('2d')!.getImageData(0, 0, width, height)
  let [x0, y0, x1, y1] = [width, height, 0, 0]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] === 0) continue
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
      y0 = Math.min(y0, y)
      y1 = Math.max(y1, y)
    }
  }
  const out = document.createElement('canvas')
  out.width = Math.max(1, x1 - x0 + 1)
  out.height = Math.max(1, y1 - y0 + 1)
  out.getContext('2d')!.drawImage(source, -x0, -y0)
  return out
}

function SplitDialog() {
  const editor = useEditor()
  const total = useUi((s) => s.doc.pages.length)
  const busy = useUi((s) => s.busy)
  const [mode, setMode] = useState<'range' | 'count'>('range')
  const [ranges, setRanges] = useState(total > 1 ? `1, 2-${total}` : '1')
  const [size, setSize] = useState('1')
  const close = () => editor.set({ dialog: null })

  let groups: number[][] | null
  try {
    groups = mode === 'range' ? parseRanges(ranges, total) : editor.chunk(Number(size))
  } catch {
    groups = null
  }

  return (
    <Modal title={editor.t('splitTitle')} onClose={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (groups && (await editor.splitAndDeliver(groups))) close()
        }}
      >
        <div className="segmented" role="radiogroup">
          {(['range', 'count'] as const).map((m) => (
            <label key={m} className={mode === m ? 'on' : ''}>
              <input type="radio" name="mode" checked={mode === m} onChange={() => setMode(m)} />
              {editor.t(m === 'range' ? 'byRange' : 'byCount')}
            </label>
          ))}
        </div>
        {mode === 'range' ? (
          <label className="stack">
            {editor.t('rangeHint')}
            <input type="text" data-focus value={ranges} onChange={(e) => setRanges(e.target.value)} />
          </label>
        ) : (
          <label className="stack">
            {editor.t('countHint')}
            <input type="number" min={1} max={total} value={size} onChange={(e) => setSize(e.target.value)} />
          </label>
        )}
        <p className={groups ? 'note' : 'problem'} role="status">
          {groups ? editor.t('willCreate', { n: groups.length }) : editor.t('rangeBad', { n: total })}
        </p>
        <footer>
          <button type="button" onClick={close}>{editor.t('cancel')}</button>
          <button type="submit" className="primary" disabled={!groups} aria-busy={!!busy}>
            {busy && <Spinner />}
            {editor.t('doSplit', { n: groups?.length ?? 0 })}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

function DownloadDialog() {
  const editor = useEditor()
  const busy = useUi((s) => s.busy)
  const [name, setName] = useState(editor.fileName)
  const [flatten, setFlatten] = useState(!!editor.options.flattenForms)
  const close = () => editor.set({ dialog: null })
  return (
    <Modal title={editor.t('downloadTitle')} onClose={close}>
      <form
        onSubmit={async (e) => {
          e.preventDefault()
          if (await editor.download(name, flatten)) close()
        }}
      >
        <label className="stack">
          {editor.t('fileName')}
          <input type="text" data-focus value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="check">
          <input type="checkbox" checked={flatten} onChange={(e) => setFlatten(e.target.checked)} />
          {editor.t('flatten')}
        </label>
        <footer>
          <button type="button" onClick={close}>{editor.t('cancel')}</button>
          <button type="submit" className="primary" aria-busy={!!busy}>
            {busy && <Spinner />}
            {editor.t('download')}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

export function Swatches(props: { colors: string[]; value: string; onPick: (color: string) => void }) {
  const editor = useEditor()
  return (
    <div className="swatches" role="group" aria-label={editor.t('color')}>
      {props.colors.map((color) => (
        <button
          type="button"
          key={color}
          style={{ background: color }}
          aria-label={`${editor.t('color')} ${color}`}
          aria-pressed={props.value === color}
          onClick={() => props.onPick(color)}
        />
      ))}
    </div>
  )
}

export function FileButton(props: {
  accept: string
  label: ReactNode
  multiple?: boolean
  className?: string
  title?: string
  disabled?: boolean
  onFiles: (files: File[]) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <button
        type="button"
        className={props.className}
        title={props.title}
        disabled={props.disabled}
        onClick={() => input.current?.click()}
      >
        {props.label}
      </button>
      <input
        ref={input}
        type="file"
        hidden
        accept={props.accept}
        multiple={props.multiple}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = '' // so the same file can be picked again
          if (files.length) props.onFiles(files)
        }}
      />
    </>
  )
}

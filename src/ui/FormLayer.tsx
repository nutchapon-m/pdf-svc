import { useEffect, useState, type CSSProperties } from 'react'
import type { FieldValue, PageRef } from '../engine/types'
import { boxStyle } from './layout'
import { useEditor, useUi } from './context'
import { FONT_FAMILY } from '../core/resources'

/** The parts of pdf.js widget data used here. */
interface Widget {
  id: string
  subtype: string
  fieldType?: 'Tx' | 'Btn' | 'Ch' | 'Sig'
  fieldName: string
  fieldValue: string | string[] | null
  alternativeText?: string
  rect: [number, number, number, number]
  rotation?: number
  hidden?: boolean
  noView?: boolean
  readOnly?: boolean
  required?: boolean
  multiLine?: boolean
  password?: boolean
  comb?: boolean
  maxLen?: number
  textAlignment?: number
  defaultAppearanceData?: { fontSize?: number }
  checkBox?: boolean
  radioButton?: boolean
  exportValue?: string
  buttonValue?: string
  combo?: boolean
  multiSelect?: boolean
  options?: { exportValue: string; displayValue: string }[]
}

export function FormLayer({ page, scale }: { page: PageRef; scale: number }) {
  const editor = useEditor()
  const [widgets, setWidgets] = useState<Widget[]>([])
  const { sourceId, index } = page

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const pdfPage = await editor.sources.get(sourceId)?.pdf.getPage(index + 1)
      const all = (await pdfPage?.getAnnotations()) as Widget[] | undefined
      if (cancelled || !all) return
      setWidgets(
        all.filter(
          (w) => w.subtype === 'Widget' && !w.hidden && !w.noView && w.fieldName && isFillable(w),
        ),
      )
    })().catch((error) => console.error('[pdf-service] form fields', error))
    return () => {
      cancelled = true
    }
  }, [editor, sourceId, index])

  return widgets.map((w) => <Field key={w.id} w={w} page={page} scale={scale} />)
}

const isFillable = (w: Widget) =>
  w.fieldType === 'Tx' || w.fieldType === 'Ch' || !!w.checkBox || !!w.radioButton

function Field({ w, page, scale }: { w: Widget; page: PageRef; scale: number }) {
  const editor = useEditor()
  const changed = useUi((s) => s.doc.forms[page.sourceId]?.[w.fieldName])
  const usable = useUi((s) => s.tool === 'select')
  const value: FieldValue = changed ?? w.fieldValue ?? ''
  const set = (next: FieldValue) => editor.setField(page.sourceId, w.fieldName, next)

  const [x0, y0, x1, y1] = w.rect
  const turn = w.rotation ?? 0
  const upright = turn % 180 === 0
  const width = upright ? x1 - x0 : y1 - y0
  const height = upright ? y1 - y0 : x1 - x0
  const fontSize = w.defaultAppearanceData?.fontSize || (w.multiLine ? 12 : Math.min(height * 0.62, 14))
  const style: CSSProperties = {
    ...boxStyle(
      {
        cx: (x0 + x1) / 2 - page.view[0],
        cy: page.view[3] - (y0 + y1) / 2,
        w: width,
        h: height,
        rot: (360 - turn) % 360,
      },
      scale,
    ),
    fontFamily: `"${FONT_FAMILY}"`,
    fontSize: fontSize * scale,
    textAlign: (['left', 'center', 'right'] as const)[w.textAlignment ?? 0],
    pointerEvents: usable ? 'auto' : 'none',
  }
  const common = {
    className: 'field',
    style,
    'aria-label': w.alternativeText || w.fieldName,
    title: w.alternativeText || undefined,
    required: w.required,
    disabled: w.readOnly || editor.options.readOnly,
    onBlur: () => editor.endGesture(),
  }

  if (w.checkBox || w.radioButton) {
    const on = (w.checkBox ? w.exportValue : w.buttonValue) ?? 'Yes'
    return (
      <input
        {...common}
        type={w.checkBox ? 'checkbox' : 'radio'}
        checked={value === on}
        onChange={(e) => set(e.target.checked ? on : 'Off')}
      />
    )
  }
  if (w.fieldType === 'Ch') {
    const selected = Array.isArray(value) ? value : [value]
    return (
      <select
        {...common}
        multiple={!w.combo}
        value={w.combo ? (selected[0] ?? '') : selected}
        onChange={(e) => {
          const picked = Array.from(e.target.selectedOptions, (o) => o.value)
          set(w.multiSelect ? picked : picked.slice(-1))
        }}
      >
        {w.combo && !w.options?.some((o) => o.exportValue === '') && <option value="" />}
        {w.options?.map((o) => (
          <option key={o.exportValue} value={o.exportValue}>
            {o.displayValue}
          </option>
        ))}
      </select>
    )
  }
  const text = {
    ...common,
    value: String(value),
    maxLength: w.maxLen || undefined,
    onChange: (e: { target: { value: string } }) => set(e.target.value),
  }
  if (w.multiLine) return <textarea {...text} />
  return <input {...text} type={w.password ? 'password' : 'text'} autoComplete="off" />
}

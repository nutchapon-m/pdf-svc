import {
  PDFArray,
  PDFCheckBox,
  PDFDict,
  PDFDropdown,
  PDFHexString,
  PDFName,
  PDFOptionList,
  PDFRadioGroup,
  PDFRef,
  PDFTextField,
  defaultDropdownAppearanceProvider,
  defaultOptionListAppearanceProvider,
  defaultTextFieldAppearanceProvider,
  type PDFDocument,
  type PDFField,
  type PDFFont,
  type PDFOperator,
} from '@cantoo/pdf-lib'
import { shapedText, unsupportedCharacters, wrapText } from './text'
import type { BuildWarning, FieldValue } from './types'

const DEFAULT_MULTILINE_SIZE = 12

type FormWidget = ReturnType<PDFField['acroField']['getWidgets']>[number]

/**
 * Runs one of pdf-lib's appearance providers, then swaps each plain "show text" operator
 * for a properly shaped one. Keeps pdf-lib's borders, alignment and comb layout.
 */
function withShaping(
  doc: PDFDocument,
  font: PDFFont,
  provider: () => PDFOperator[],
): PDFOperator[] {
  const seen = new Map<string, string>()
  const encodeText = font.encodeText
  font.encodeText = (text: string) => {
    const encoded = encodeText.call(font, text)
    seen.set(`${encoded.toString()} Tj`, text)
    return encoded
  }
  let ops: PDFOperator[]
  try {
    ops = provider()
  } finally {
    font.encodeText = encodeText
  }
  let size = 0
  return ops.flatMap((operator) => {
    const source = operator.toString()
    const tf = /^\/\S+ (\S+) Tf$/.exec(source)
    if (tf) size = Number(tf[1])
    const text = seen.get(source)
    return text === undefined ? [operator] : shapedText(doc.context, font, text, size)
  })
}

/** Temporarily overrides one method on a field while an appearance is generated. */
function overriding<T extends object, K extends keyof T, R>(
  target: T,
  key: K,
  value: T[K],
  run: () => R,
): R {
  target[key] = value
  try {
    return run()
  } finally {
    delete (target as Partial<T>)[key]
  }
}

function drawField(doc: PDFDocument, field: PDFField, font: PDFFont): void {
  if (field instanceof PDFTextField) {
    if (field.isMultiline()) {
      const da = field.acroField.getDefaultAppearance() ?? ''
      const declared = Number(/(\d*\.?\d+)\s+Tf/.exec(da)?.[1] ?? 0)
      const size = declared || DEFAULT_MULTILINE_SIZE
      if (!declared) {
        try {
          field.setFontSize(size)
        } catch {
          // No /DA to update; pdf-lib falls back to auto-sizing.
        }
      }
      field.updateAppearances(font, (f, widget) => {
        const width = widget.getRectangle().width - 2 * ((widget.getBorderStyle()?.getWidth() ?? 0) + 1)
        const wrapped = wrapText(font, f.getText() ?? '', size, width)
        return overriding(f, 'getText', () => wrapped, () =>
          withShaping(doc, font, () => toOperators(defaultTextFieldAppearanceProvider(f, widget, font))),
        )
      })
      return
    }
    field.updateAppearances(font, (f, widget) =>
      withShaping(doc, font, () => toOperators(defaultTextFieldAppearanceProvider(f, widget, font))),
    )
  } else if (field instanceof PDFDropdown) {
    const label = labelFor(field)
    field.updateAppearances(font, (f, widget) =>
      overriding(f, 'getSelected', () => label, () =>
        withShaping(doc, font, () => toOperators(defaultDropdownAppearanceProvider(f, widget, font))),
      ),
    )
  } else if (field instanceof PDFOptionList) {
    field.updateAppearances(font, (f, widget) =>
      withShaping(doc, font, () => toOperators(defaultOptionListAppearanceProvider(f, widget, font))),
    )
  }
}

function toOperators(result: PDFOperator[] | { normal: PDFOperator[] }): PDFOperator[] {
  return Array.isArray(result) ? result : result.normal
}

/** A dropdown stores the export value but shows the display value. */
function labelFor(field: PDFDropdown): string[] {
  const selected = field.acroField.getValues().map((v) => v.decodeText())
  const options = field.acroField.getOptions()
  return selected.map((value) => {
    const match = options.find((o) => (o.value ?? o.display).decodeText() === value)
    return (match?.display ?? match?.value)?.decodeText() ?? value
  })
}

/**
 * Buttons can be named twice: by the internal state name (often just "0", "1") and by the
 * label in /Opt, which is what pdf.js reports. Accepts either.
 */
function onValueFor(field: PDFCheckBox | PDFRadioGroup, value: string): PDFName {
  if (value === 'Off') return PDFName.of('Off')
  const states = field.acroField.getWidgets().map((w) => w.getOnValue())
  const direct = states.find((state) => state?.decodeText() === value)
  if (direct) return direct
  const labels = field.acroField.getExportValues() ?? []
  const state = states[labels.findIndex((label) => label.decodeText() === value)]
  if (!state) throw new Error(`"${value}" is not an option`)
  return state
}

function setFieldValue(field: PDFField, value: FieldValue): void {
  if (field instanceof PDFTextField) {
    const text = String(value)
    field.setText(text === '' ? undefined : text)
  } else if (field instanceof PDFCheckBox || field instanceof PDFRadioGroup) {
    field.acroField.setValue(onValueFor(field, String(value)))
  } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
    const values = (Array.isArray(value) ? value : [value]).filter((v) => v !== '')
    field.acroField.setValues(values.map((v) => PDFHexString.fromText(v)))
  }
}

function hasAppearance(widget: FormWidget): boolean {
  return widget.dict.lookup(PDFName.of('AP')) instanceof PDFDict
}

export function hasForm(doc: PDFDocument): boolean {
  return doc.catalog.lookup(PDFName.of('AcroForm')) instanceof PDFDict
}

export function fillForm(
  doc: PDFDocument,
  values: Record<string, FieldValue>,
  font: PDFFont,
  drawMissing: boolean,
  warnings: BuildWarning[],
): void {
  const fields = new Map(doc.getForm().getFields().map((f) => [f.getName(), f]))
  for (const name of Object.keys(values)) {
    if (!fields.has(name)) warnings.push({ code: 'field-failed', detail: name })
  }
  for (const [name, field] of fields) {
    const changed = Object.hasOwn(values, name)
    const missing = drawMissing && field.acroField.getWidgets().some((w) => !hasAppearance(w))
    if (!changed && !missing) continue
    try {
      if (changed) setFieldValue(field, values[name])
      if (field instanceof PDFCheckBox || field instanceof PDFRadioGroup) {
        if (field.needsAppearancesUpdate()) field.defaultUpdateAppearances()
      } else {
        drawField(doc, field, font)
      }
      if (changed && field instanceof PDFTextField) {
        const bad = unsupportedCharacters(font, String(values[name]))
        if (bad.length) warnings.push({ code: 'unsupported-characters', detail: bad.join(' ') })
      }
    } catch (error) {
      console.error(`[pdf-service] field "${name}"`, error)
      warnings.push({ code: 'field-failed', detail: name })
    }
  }
}

/**
 * Keeps only the parts of the field tree that have a widget on a surviving page.
 * Returns the surviving top-level field refs.
 */
export function pruneFields(doc: PDFDocument, keptAnnots: Set<PDFRef>): PDFRef[] {
  const form = doc.catalog.lookup(PDFName.of('AcroForm'))
  if (!(form instanceof PDFDict)) return []
  const roots = form.lookup(PDFName.of('Fields'))
  if (!(roots instanceof PDFArray)) return []

  const visited = new Set<PDFRef>()
  const survives = (ref: PDFRef): boolean => {
    if (visited.has(ref)) return false
    visited.add(ref)
    const dict = doc.context.lookup(ref)
    if (!(dict instanceof PDFDict)) return false
    const kids = dict.lookup(PDFName.of('Kids'))
    if (!(kids instanceof PDFArray) || kids.size() === 0) return keptAnnots.has(ref)
    const alive = refsIn(kids).filter(survives)
    dict.set(PDFName.of('Kids'), doc.context.obj(alive))
    return alive.length > 0
  }
  return refsIn(roots).filter(survives)
}

export function refsIn(array: PDFArray): PDFRef[] {
  return array.asArray().filter((item): item is PDFRef => item instanceof PDFRef)
}

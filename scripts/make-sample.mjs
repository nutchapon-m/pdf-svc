/** Regenerates demo/sample.pdf: `node scripts/make-sample.mjs` */
import { readFileSync, writeFileSync } from 'node:fs'
import fontkit from '@cantoo/fontkit'
import { PDFDocument, beginText, endText, moveText, rgb, setFillingColor, setFontAndSize } from '@cantoo/pdf-lib'
import { shapedText } from '../src/engine/text.ts'

const doc = await PDFDocument.create()
doc.registerFontkit(fontkit)
doc.setTitle('ใบคำขอใช้บริการ')
const ttf = (name) => readFileSync(`node_modules/@expo-google-fonts/sarabun/${name}`)
const regular = await doc.embedFont(ttf('400Regular/Sarabun_400Regular.ttf'), { subset: true })
const bold = await doc.embedFont(ttf('700Bold/Sarabun_700Bold.ttf'), { subset: true })

const write = (page, text, x, y, size = 13, font = regular) => {
  const key = page.node.newFontDictionary(font.name, font.ref)
  page.pushOperators(
    beginText(), setFillingColor(rgb(0.1, 0.13, 0.13)), setFontAndSize(key, size), moveText(x, y),
    ...shapedText(doc.context, font, text, size), endText(),
  )
}
const A4 = [595, 842]
const form = doc.getForm()
const style = { borderWidth: 0.5, borderColor: rgb(0.55, 0.6, 0.6), backgroundColor: rgb(1, 1, 1) }

const p1 = doc.addPage(A4)
write(p1, 'ใบคำขอใช้บริการ', 56, 770, 24, bold)
write(p1, 'กรุณากรอกข้อมูลให้ครบถ้วน แล้วลงลายมือชื่อท้ายเอกสาร', 56, 744)
write(p1, 'ชื่อผู้ขอ', 56, 694)
form.createTextField('fullName').addToPage(p1, { x: 160, y: 686, width: 320, height: 24, ...style })
write(p1, 'จังหวัด', 56, 654)
const province = form.createDropdown('province')
province.addOptions(['Bangkok', 'Chiang Mai', 'Phuket'])
province.addToPage(p1, { x: 160, y: 646, width: 160, height: 24, ...style })
write(p1, 'ประเภท', 56, 614)
const kind = form.createRadioGroup('kind')
kind.addOptionToPage('person', p1, { x: 160, y: 611, width: 14, height: 14 })
write(p1, 'บุคคลธรรมดา', 182, 614)
kind.addOptionToPage('company', p1, { x: 290, y: 611, width: 14, height: 14 })
write(p1, 'นิติบุคคล', 312, 614)
write(p1, 'รายละเอียด', 56, 574)
const detail = form.createTextField('detail')
detail.enableMultiline()
detail.addToPage(p1, { x: 160, y: 490, width: 320, height: 96, ...style })
form.createCheckBox('accept').addToPage(p1, { x: 160, y: 454, width: 14, height: 14 })
write(p1, 'ข้าพเจ้ายอมรับเงื่อนไขการให้บริการ', 182, 457)
write(p1, 'ลงชื่อ ............................................................ ผู้ขอ', 270, 340)

for (const name of ['fullName', 'detail']) form.getTextField(name).setFontSize(13)
form.getDropdown('province').setFontSize(13)

const p2 = doc.addPage(A4)
write(p2, 'เงื่อนไขการให้บริการ', 56, 770, 20, bold)
;[
  '1. ผู้ให้บริการจะดำเนินการภายใน 7 วันทำการ นับจากวันที่ได้รับเอกสารครบถ้วน',
  '2. ผู้ขอสามารถยกเลิกคำขอได้ก่อนเริ่มดำเนินการ โดยไม่เสียค่าใช้จ่าย',
  '3. ข้อมูลส่วนบุคคลจะใช้เพื่อการให้บริการตามคำขอนี้เท่านั้น',
  '4. หากมีข้อสงสัย ติดต่อเจ้าหน้าที่ได้ในวันและเวลาทำการ',
].forEach((line, i) => write(p2, line, 56, 730 - i * 26))

const p3 = doc.addPage([842, 595])
write(p3, 'เอกสารแนบ (แนวนอน)', 56, 520, 20, bold)
write(p3, 'ใช้หน้านี้ลองหมุน ย้าย หรือลบ', 56, 488)

writeFileSync('demo/sample.pdf', await doc.save({ updateFieldAppearances: false }))

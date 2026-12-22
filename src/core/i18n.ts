import type { Locale } from '../api'

const th = {
  open: 'เปิดไฟล์', merge: 'รวมไฟล์', split: 'แยกไฟล์', save: 'บันทึก', saving: 'กำลังบันทึก…', download: 'ดาวน์โหลด',
  select: 'เลือก', text: 'ข้อความ', signature: 'ลายเซ็น', image: 'รูปภาพ', highlight: 'ไฮไลต์',
  undo: 'เลิกทำ', redo: 'ทำซ้ำ', zoomIn: 'ขยาย', zoomOut: 'ย่อ', fitWidth: 'พอดีความกว้าง', pages: 'แผงหน้าเอกสาร',
  rotateLeft: 'หมุนซ้าย', rotateRight: 'หมุนขวา', delete: 'ลบ', duplicate: 'ทำสำเนา', moveUp: 'เลื่อนขึ้น', moveDown: 'เลื่อนลง', extract: 'แยกหน้าที่เลือกเป็นไฟล์ใหม่',
  selected: 'เลือก {n} หน้า', selectAll: 'เลือกทุกหน้า', page: 'หน้า {n}', pageOf: 'หน้า {n} จาก {total}',
  emptyTitle: 'เปิดไฟล์ PDF เพื่อเริ่มแก้ไข', emptyHint: 'ลากไฟล์มาวางที่นี่ หรือเลือกจากเครื่อง เลือกหลายไฟล์พร้อมกันเพื่อรวมได้', loading: 'กำลังเปิดไฟล์…', dropHint: 'วางไฟล์เพื่อเพิ่มเข้าเอกสาร',
  color: 'สี', size: 'ขนาด', bold: 'ตัวหนา', textHint: 'คลิกบนหน้าเพื่อพิมพ์ข้อความ', highlightHint: 'ลากทับข้อความหรือพื้นที่ที่ต้องการ', highlightTouchHint: 'ลากทับข้อความ ใช้สองนิ้วเพื่อเลื่อนหน้า', placeHint: 'คลิกบนหน้าเพื่อวาง',
  typeHere: 'พิมพ์ข้อความ', signTitle: 'เพิ่มลายเซ็น', draw: 'วาด', upload: 'อัปโหลดรูป', drawHint: 'วาดลายเซ็นในกรอบนี้', clear: 'ล้าง', use: 'ใช้ลายเซ็นนี้', chooseImage: 'เลือกรูปลายเซ็น', previousSign: 'ลายเซ็นที่เคยใช้',
  signAll: 'วางลายเซ็นนี้ทุกหน้า', signSync: 'ใช้ตำแหน่งและขนาดนี้กับทุกหน้า', signedAll: 'ลายเซ็นนี้อยู่ครบ {n} หน้า', signRemoveAll: 'ลบออกจากทุกหน้า',
  cancel: 'ยกเลิก', close: 'ปิด', ok: 'ตกลง', passwordTitle: 'ไฟล์นี้มีรหัสผ่าน', passwordHint: 'ใส่รหัสผ่านเพื่อเปิด {name}', passwordWrong: 'รหัสผ่านไม่ถูกต้อง ลองอีกครั้ง', password: 'รหัสผ่าน',
  splitTitle: 'แยกไฟล์', byRange: 'ตามช่วงหน้า', byCount: 'ทุก ๆ กี่หน้า', rangeHint: 'คั่นด้วยจุลภาค แต่ละช่วงได้หนึ่งไฟล์ เช่น 1-3, 5, 8-', countHint: 'จำนวนหน้าต่อไฟล์', rangeBad: 'ช่วงหน้าไม่ถูกต้อง เอกสารมี {n} หน้า', willCreate: 'จะได้ {n} ไฟล์', doSplit: 'แยก {n} ไฟล์',
  downloadTitle: 'ดาวน์โหลด PDF', fileName: 'ชื่อไฟล์', flatten: 'ล็อกฟอร์ม ไม่ให้แก้ค่าต่อได้',
  errOpen: 'เปิด {name} ไม่ได้ ไฟล์อาจเสียหรือไม่ใช่ PDF', errFetch: 'โหลด {name} ไม่ได้ ตรวจสอบลิงก์และสิทธิ์เข้าถึง', errExport: 'สร้างไฟล์ไม่สำเร็จ ลองอีกครั้ง', errSave: 'บันทึกไม่สำเร็จ งานที่แก้ยังอยู่ ลองอีกครั้ง', errImage: 'ใช้รูปนี้ไม่ได้ ลองไฟล์ PNG หรือ JPG',
  errLastPage: 'ต้องเหลืออย่างน้อยหนึ่งหน้า', warnChars: 'ฟอนต์ไม่รองรับตัวอักษร: {detail}', warnField: 'กรอกช่องนี้ไม่สำเร็จ: {detail}', saved: 'บันทึกแล้ว',
}
export type MessageKey = keyof typeof th
const en: Record<MessageKey, string> = {
  open: 'Open', merge: 'Merge', split: 'Split', save: 'Save', saving: 'Saving…', download: 'Download',
  select: 'Select', text: 'Text', signature: 'Signature', image: 'Image', highlight: 'Highlight',
  undo: 'Undo', redo: 'Redo', zoomIn: 'Zoom in', zoomOut: 'Zoom out', fitWidth: 'Fit width', pages: 'Pages panel',
  rotateLeft: 'Rotate left', rotateRight: 'Rotate right', delete: 'Delete', duplicate: 'Duplicate', moveUp: 'Move up', moveDown: 'Move down', extract: 'Extract selected pages to a new file',
  selected: '{n} selected', selectAll: 'Select all pages', page: 'Page {n}', pageOf: 'Page {n} of {total}',
  emptyTitle: 'Open a PDF to start editing', emptyHint: 'Drop files here or choose them from your device. Pick several to merge them.', loading: 'Opening…', dropHint: 'Drop to add to the document',
  color: 'Colour', size: 'Size', bold: 'Bold', textHint: 'Click on a page to type', highlightHint: 'Drag over text or an area', highlightTouchHint: 'Drag over text. Scroll with two fingers.', placeHint: 'Click on a page to place it',
  typeHere: 'Type here', signTitle: 'Add signature', draw: 'Draw', upload: 'Upload image', drawHint: 'Draw your signature in this box', clear: 'Clear', use: 'Use signature', chooseImage: 'Choose signature image', previousSign: 'Previously used',
  signAll: 'Put on every page', signSync: 'Use this position and size on every page', signedAll: 'On all {n} pages', signRemoveAll: 'Remove from every page',
  cancel: 'Cancel', close: 'Close', ok: 'OK', passwordTitle: 'This file is password-protected', passwordHint: 'Enter the password to open {name}', passwordWrong: 'Wrong password. Try again.', password: 'Password',
  splitTitle: 'Split file', byRange: 'By page range', byCount: 'Every few pages', rangeHint: 'Separate with commas; each range becomes a file. Example: 1-3, 5, 8-', countHint: 'Pages per file', rangeBad: 'Invalid range. The document has {n} pages.', willCreate: 'Creates {n} files', doSplit: 'Split into {n}',
  downloadTitle: 'Download PDF', fileName: 'File name', flatten: 'Lock form fields so they cannot be edited',
  errOpen: 'Could not open {name}. It may be damaged or not a PDF.', errFetch: 'Could not load {name}. Check the link and access rights.', errExport: 'Could not create the file. Try again.', errSave: 'Could not save. Your edits are still here; try again.', errImage: 'Could not use this image. Try a PNG or JPG file.',
  errLastPage: 'At least one page must remain', warnChars: 'The font cannot draw: {detail}', warnField: 'Could not fill field: {detail}', saved: 'Saved',
}

export type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string

/** Hosts often pass a browser-style tag such as "en-US". Anything unknown is Thai, the default. */
export function toLocale(value: string | undefined): Locale {
  return /^en\b/i.test(value ?? '') ? 'en' : 'th'
}

export function translator(locale: Locale): Translate {
  const messages = locale === 'en' ? en : th
  return (key, vars = {}) =>
    messages[key].replace(/\{(\w+)\}/g, (_, name: string) => String(vars[name] ?? ''))
}

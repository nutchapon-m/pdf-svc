# pdf-service

ตัวแก้ไข PDF ที่เว็บอื่นฝังได้ด้วย `<script>` บรรทัดเดียว เปิด รวม แยก หมุน ลบ เรียงหน้า ใส่ข้อความ ลายเซ็น รูป ไฮไลต์ และกรอกฟอร์ม

ไฟล์ PDF ประมวลผลใน browser ของผู้ใช้ทั้งหมด CDN ส่งแค่โค้ด ไม่เคยได้รับไฟล์

## ฝังในเว็บ

```html
<div id="pdf" style="height: 800px"></div>

<script src="https://YOUR-CDN/v1/pdf-service.js"></script>
<script>
  PDFService.create({
    target: '#pdf',
    src: '/files/contract.pdf',
    async onSave({ name, blob }) {
      const res = await fetch('/api/files/contract', { method: 'PUT', body: blob })
      if (!res.ok) throw new Error('save failed') // editor จะแจ้งผู้ใช้และเก็บงานไว้
    },
  }).then((editor) => {
    window.addEventListener('beforeunload', (e) => editor.dirty && e.preventDefault())
  })
</script>
```

แบบไม่เขียน JavaScript (ไม่มีปุ่มบันทึก มีแต่ดาวน์โหลด):

```html
<script src="https://YOUR-CDN/v1/pdf-service.js" data-target="#pdf" data-src="/files/contract.pdf" data-locale="en"></script>
```

กล่อง `target` ต้องมีความสูง ถ้าไม่กำหนดจะได้ 480px

### ใน modal

```js
modal.showModal() // เปิดก่อน แล้วค่อยสร้าง ไม่อย่างนั้นกล่องจะกว้าง 0
const editor = await PDFService.create({ target: '#pdf', src })
// ก่อนปิด: เช็ก editor.dirty แล้วเรียก editor.destroy()
```

ตัวอย่างเต็มอยู่ที่ [demo/modal.js](demo/modal.js) รวมการเตือนเมื่อยังไม่ได้บันทึก

Esc ที่กดใน editor จะไม่หลุดไปปิด modal ยกเว้นโหมด `readOnly` แต่ไลบรารีที่ดักคีย์แบบ capture บน `document` (เช่น Radix) จะเห็น Esc ก่อน editor ต้องปิดเองที่ฝั่งนั้น เช่น `onEscapeKeyDown={(e) => e.preventDefault()}`

### React + TypeScript

คัดลอก 3 ไฟล์จาก [examples/react-ts/src](examples/react-ts/src) ไปไว้ในโปรเจกต์:

| ไฟล์ | หน้าที่ |
| --- | --- |
| `PdfViewer.tsx` | component ที่รับ props |
| `loadPdfService.ts` | โหลด script จาก CDN ครั้งเดียว ไม่ต้องแก้ `index.html` |
| `pdf-service.d.ts` | type (ตัวล่าสุดอยู่ที่ `https://YOUR-CDN/v1/pdf-service.d.ts`) |

ตั้ง URL ของ CDN ใน `.env` (นอก Vite ให้แก้บรรทัด `CDN_URL` ใน `loadPdfService.ts`):

```
VITE_PDF_SERVICE_URL=https://YOUR-CDN/v1/pdf-service.js
```

```tsx
<PdfViewer
  src="/files/contract.pdf"
  theme={{ primary: '#7a2e8e', radius: '14px' }}
  locale={language} // 'th' | 'en' เปลี่ยนได้ตลอด งานที่แก้ไว้ยังอยู่
  onChange={(e) => setDirty(e.dirty)}
  onSave={async ({ blob }) => {
    const res = await fetch('/api/files/contract', { method: 'PUT', body: blob })
    if (!res.ok) throw new Error('save failed')
  }}
/>
```

การเปลี่ยน `src` หรือ `readOnly` จะทิ้งงานที่ยังไม่ได้บันทึก ใน Next.js ให้ใส่ `'use client'` บรรทัดแรกของ `PdfViewer.tsx`

ลองรันตัวอย่าง: `pnpm demo` ค้างไว้ แล้วเปิดอีก terminal รัน `pnpm example:react` เข้าที่ http://localhost:4175

### เลือก URL

| URL | ใช้เมื่อ |
| --- | --- |
| `/v1/pdf-service.js` | อยากได้อัปเดตของ 1.x อัตโนมัติ |
| `/1.0.0/pdf-service.js` | ต้องการล็อกเวอร์ชัน |

## API

ตัวเลือกและเมธอดทั้งหมดพร้อมคำอธิบายอยู่ใน [src/api.ts](src/api.ts) เลขหน้าเริ่มที่ 1 เสมอ

| ตัวเลือก | ความหมาย |
| --- | --- |
| `src` | URL, `File`, `Blob`, bytes หรือ array ของสิ่งเหล่านี้ (รวมตามลำดับ) |
| `features` | เลือกเฉพาะที่ต้องการ: `open merge split pages text signature image highlight download` |
| `readOnly` | ดูอย่างเดียว |
| `locale` | ภาษา `'th'` (ค่าเริ่มต้น) หรือ `'en'` เปลี่ยนทีหลังด้วย `editor.setLocale()` |
| `theme` | สี มุมโค้ง ฟอนต์ และ CSS เพิ่มเติม ดู[ปรับหน้าตา](#ปรับหน้าตา) |
| `fetchOptions` | header หรือ credentials ตอนโหลด `src` |
| `onSave`, `onSplit` | รับไฟล์ผลลัพธ์ ถ้าไม่ใส่ `onSplit` จะดาวน์โหลดเป็น zip |
| `onLoad`, `onChange`, `onError` | event |
| `onActivity` | ทุกการกระทำ สำหรับเก็บ log ดู[เก็บ log](#เก็บ-log) |

```js
await editor.merge(fileInput.files[0], 0)      // แทรกไว้หน้าแรก
editor.rotatePages([2], 90)
editor.deletePages([3])
editor.movePages([5, 6], 1)
await editor.duplicatePages([2])                // สำเนาอยู่ถัดจากหน้า 2
await editor.setFormValues({ fullName: 'สมชาย', accept: true })
const blob = await editor.export({ flattenForms: true })
const files = await editor.split('1-3, 5, 8-') // สามไฟล์
editor.setLocale('en')                         // เปลี่ยนภาษาทันที งานที่แก้ไว้ยังอยู่
editor.destroy()
```

### ปรับหน้าตา

```js
PDFService.create({
  target: '#pdf',
  theme: {
    primary: '#7a2e8e',
    radius: '14px',
    fontFamily: 'Kanit', // เว็บต้องโหลดฟอนต์เอง
    css: '.toolbar { padding: 10px 14px; }',
  },
})
editor.setTheme({ primary: '#0057b8' }) // เปลี่ยนทีหลัง (แทนที่ทั้งชุด) งานที่แก้ไว้ยังอยู่
```

| ค่า | ใช้กับ |
| --- | --- |
| `primary`, `onPrimary` | ปุ่มหลักและสิ่งที่เลือก, ตัวอักษรบนสีหลัก |
| `text`, `mutedText`, `border`, `danger` | ตัวอักษร ตัวอักษรรอง เส้นขอบ ปุ่มลบและข้อผิดพลาด |
| `surface`, `background` | แถบเครื่องมือกับหน้าต่างย่อย, พื้นหลังรอบหน้าเอกสาร |
| `radius`, `fontFamily` | มุมโค้ง, ฟอนต์ของเมนู |
| `colorScheme` | ใส่ `'dark'` เมื่อ `surface` เป็นสีเข้ม |
| `css` | CSS เพิ่มเติมที่มีผลเฉพาะใน editor |

CSS ของเว็บเข้าไม่ถึงใน editor จึงต้องส่งผ่าน `theme` เท่านั้น ชื่อ class ที่ใช้ใน `css` อาจเปลี่ยนเมื่อออกเวอร์ชันใหม่ ถ้าใช้ควรล็อกเวอร์ชันใน URL ธีมไม่มีผลกับไฟล์ PDF

### เก็บ log

`onActivity` ถูกเรียกทุกครั้งที่มีการกระทำ แปลงเป็น JSON แล้วเก็บได้เลย

```js
onActivity(event) {
  navigator.sendBeacon('/api/logs', JSON.stringify({ ...event, userId, documentId }))
}
// { name: 'page.rotate', time: '2026-01-31T04:05:06.789Z', document: 'contract', detail: { pages: [2], degrees: 90 } }
```

| `name` | เกิดเมื่อ |
| --- | --- |
| `document.open` `document.merge` | เปิดหรือรวมไฟล์สำเร็จ |
| `document.save` `document.download` `document.split` | บันทึก (`onSave` สำเร็จ) ดาวน์โหลด แยกไฟล์ |
| `page.rotate` `page.delete` `page.move` `page.duplicate` | จัดการหน้า |
| `annotation.add` `annotation.update` `annotation.remove` | ข้อความ ลายเซ็น รูป ไฮไลต์ |
| `signature.apply-all` `signature.remove-all` | ลายเซ็นทุกหน้า |
| `form.change` | กรอกฟอร์ม (ชื่อช่อง ไม่มีค่าที่กรอก) |
| `history.undo` `history.redo` | เลิกทำ ทำซ้ำ |
| `error` | เปิด บันทึก สร้างไฟล์ หรือแสดงผลไม่สำเร็จ |

- รายละเอียดใน `detail` ของแต่ละชื่ออยู่ที่ `Activities` ใน [src/api.ts](src/api.ts)
- ไม่มีค่าที่กรอก ข้อความที่พิมพ์ หรือรูปลายเซ็น แต่มี**ชื่อไฟล์** ซึ่งอาจเป็นข้อมูลส่วนบุคคล
- การลากหรือพิมพ์ต่อเนื่องนับเป็นหนึ่ง event การเรียกผ่าน API เช่น `editor.rotatePages()` ก็ถูกบันทึก ยกเว้น `export()` และ `split()`
- event มาจาก browser ของผู้ใช้ จึงปลอมได้ ถ้าใช้เป็นหลักฐานทางกฎหมาย ให้ server บันทึกเวลาและตัวตนเอง

### ทำสำเนาหน้า

เลือกหน้าในแผงด้านซ้ายแล้วกด **ทำสำเนา** สำเนาจะต่อท้ายหน้าที่เลือก พร้อมข้อความ ลายเซ็น รูป ไฮไลต์ และค่าในฟอร์มของหน้านั้น หลังจากนั้นสำเนากับต้นฉบับแก้แยกกัน

- ช่องฟอร์มของสำเนาจะมีชื่อใหม่ในไฟล์ที่บันทึก เช่น `fullName_2`
- `setFormValues()` ใส่ค่าให้ทุกหน้าที่มีช่องชื่อเดิม รวมถึงสำเนา

### ลายเซ็นทุกหน้า

วางลายเซ็นบนหน้าใดหน้าหนึ่ง จัดตำแหน่งและขนาด แล้วกด **วางลายเซ็นนี้ทุกหน้า** ในแถบใต้เครื่องมือ (แสดงเมื่อเลือกลายเซ็นอยู่และเอกสารมีมากกว่าหนึ่งหน้า)

- หน้าที่ขนาดหรือการหมุนต่างกันจะได้ลายเซ็นตั้งตรงในตำแหน่งเทียบเท่า และไม่ล้นขอบ
- แต่ละหน้าแก้แยกกันได้ ถ้าย้ายหรือย่อขยายแล้วต้องการให้เหมือนกันหมด กด **ใช้ตำแหน่งและขนาดนี้กับทุกหน้า**
- หน้าที่รวมเข้ามาทีหลังจะยังไม่มีลายเซ็น ให้กดปุ่มเดิมอีกครั้ง

## สิ่งที่เว็บปลายทางต้องอนุญาต

ถ้า `src` เป็น URL ข้ามโดเมน เซิร์ฟเวอร์ของไฟล์ต้องเปิด CORS ให้เว็บนั้น

ถ้าเว็บใช้ Content-Security-Policy ให้เพิ่ม (หน้าเดโมรันด้วยค่าชุดนี้):

```
script-src https://YOUR-CDN 'wasm-unsafe-eval'; connect-src https://YOUR-CDN;
font-src https://YOUR-CDN; worker-src blob:; img-src blob:
```

## พัฒนา

```bash
pnpm install
pnpm dev     # แก้โค้ดแบบ hot reload
pnpm test    # เทสต์ engine
pnpm demo    # build แล้วเปิด CDN ที่ :4173 และเว็บลูกค้าตัวอย่างที่ :4174
```

| โฟลเดอร์ | หน้าที่ |
| --- | --- |
| `src/loader.ts` | ไฟล์เล็กที่เว็บอื่นใส่ใน `<script>` |
| `src/engine/` | สร้าง PDF ผลลัพธ์ ไม่ผูกกับ UI |
| `src/core/` | สถานะ undo และการเปิดไฟล์ |
| `src/ui/` | หน้าจอ (React ใน Shadow DOM) |

## Deploy

`pnpm build` ได้โฟลเดอร์ `dist/` เป็นไฟล์ static ล้วน วางบน CDN ใดก็ได้ที่ส่ง `Access-Control-Allow-Origin` หรือใช้ `Dockerfile` (nginx พอร์ต 8080)

**ออกเวอร์ชันใหม่:** เพิ่ม `version` ใน `package.json` แล้วอัปโหลดทับโดย**ไม่ลบเวอร์ชันเก่า** เว็บที่ล็อกเวอร์ชันหรือยังแคช `v1` อยู่จะยังโหลดไฟล์เก่าได้ Docker image มีเฉพาะเวอร์ชันที่ build จึงเหมาะเป็น origin หลัง CDN ที่เก็บไฟล์เก่าไว้

## ข้อจำกัด

- ข้อความ ลายเซ็น รูป และไฮไลต์ถูกฝังลงหน้าเมื่อบันทึก เปิดไฟล์นั้นใหม่จะแก้ชิ้นเดิมไม่ได้
- ลายเซ็นเป็นรูปภาพ ไม่ใช่ลายเซ็นดิจิทัลแบบใบรับรอง และการแก้ไฟล์ที่เซ็นดิจิทัลไว้จะทำให้ลายเซ็นเดิมใช้ไม่ได้
- ไฟล์ที่มีรหัสผ่านเปิดได้ แต่ไฟล์ที่บันทึกออกมาจะไม่มีรหัสผ่าน
- ฟอนต์ที่ใช้พิมพ์คือ Sarabun (ไทย/ละติน) ตัวอักษรที่ฟอนต์ไม่มี เช่น จีน จะมีคำเตือน
- เมื่อรวมไฟล์ จะเก็บ bookmark ของไฟล์แรกเท่านั้น
- JavaScript ในฟอร์ม (เช่น คำนวณอัตโนมัติ) และฟอร์ม XFA ไม่ทำงาน
- การลากเรียงหน้าใช้เมาส์ บนจอสัมผัสให้ใช้ปุ่มเลื่อนขึ้น/ลง

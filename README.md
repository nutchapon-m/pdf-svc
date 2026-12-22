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
| `primaryColor` | สีหลัก |
| `fetchOptions` | header หรือ credentials ตอนโหลด `src` |
| `onSave`, `onSplit` | รับไฟล์ผลลัพธ์ ถ้าไม่ใส่ `onSplit` จะดาวน์โหลดเป็น zip |
| `onLoad`, `onChange`, `onError` | event |

```js
await editor.merge(fileInput.files[0], 0)      // แทรกไว้หน้าแรก
editor.rotatePages([2], 90)
editor.deletePages([3])
editor.movePages([5, 6], 1)
await editor.setFormValues({ fullName: 'สมชาย', accept: true })
const blob = await editor.export({ flattenForms: true })
const files = await editor.split('1-3, 5, 8-') // สามไฟล์
editor.setLocale('en')                         // เปลี่ยนภาษาทันที งานที่แก้ไว้ยังอยู่
editor.destroy()
```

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

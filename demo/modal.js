const $ = (id) => document.getElementById(id)
const modal = $('modal')
let opening = null

$('open').addEventListener('click', () => {
  modal.showModal() // before create(), so the editor can measure its box
  opening = PDFService.create({
    target: '#pdf',
    src: '/sample.pdf',
    // In a real app: await fetch('/api/documents/1042', { method: 'PUT', body: blob })
    onSave: ({ name, blob }) => console.log('saved', name, blob.size),
  })
  opening.then((editor) => (window.editor = editor))
})

async function requestClose() {
  const editor = await opening
  if (editor?.dirty) $('unsaved').hidden = false
  else modal.close()
}
$('close').addEventListener('click', requestClose)
$('stay').addEventListener('click', () => ($('unsaved').hidden = true))
$('discard').addEventListener('click', () => modal.close())
// Esc pressed outside the editor.
modal.addEventListener('cancel', (event) => {
  event.preventDefault()
  void requestClose()
})
modal.addEventListener('close', async () => {
  $('unsaved').hidden = true
  const editor = await opening
  opening = null
  editor?.destroy()
})

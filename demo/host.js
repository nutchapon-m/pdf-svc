const locale = document.querySelector('#locale')
locale.value = new URLSearchParams(location.search).get('locale') ?? 'th'

const created = PDFService.create({
  target: '#pdf',
  src: new URLSearchParams(location.search).get('src') ?? '/sample.pdf',
  stream: true, // large files show before they are complete
  locale: locale.value,
  async onSave({ name, blob }) {
    // In a real app: await fetch('/api/documents/1042', { method: 'PUT', body: blob })
    window.lastSaved = { name, blob }
    console.log('saved', name, blob.size)
  },
})
created.then((editor) => (window.editor = editor))
locale.addEventListener('change', async () => (await created).setLocale(locale.value))

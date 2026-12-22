PDFService.create({
  target: '#pdf',
  src: new URLSearchParams(location.search).get('src') ?? '/sample.pdf',
  locale: new URLSearchParams(location.search).get('locale') ?? 'th',
  async onSave({ name, blob }) {
    // In a real app: await fetch('/api/documents/1042', { method: 'PUT', body: blob })
    window.lastSaved = { name, blob }
    console.log('saved', name, blob.size)
  },
}).then((editor) => (window.editor = editor))

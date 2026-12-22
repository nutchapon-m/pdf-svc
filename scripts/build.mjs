/**
 * Builds the CDN folder:
 *
 *   dist/1.0.0/pdf-service.js   exact version, never changes
 *   dist/1.0.0/editor-*.js …    downloaded by the script on first use
 *   dist/v1/pdf-service.js      small pointer to the newest 1.x
 *   dist/v1/mobile.html         the editor (also in the exact version) as a page, for WebViews in mobile apps
 */
import { cp, copyFile, mkdir, readFile, rm } from 'node:fs/promises'
import react from '@vitejs/plugin-react'
import { build } from 'vite'

const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const major = `v${version.split('.')[0]}`
const dir = `dist/${version}`
await rm('dist', { recursive: true, force: true })

/** Vite drops the exports of workers, but pdf.js reads this one when it has to run without a worker. */
const keepWorkerExport = {
  name: 'keep-worker-export',
  renderChunk: {
    order: 'post',
    handler: (code) => `${code}\nconst keptHandler = globalThis.pdfjsWorker.WorkerMessageHandler;\nexport { keptHandler as WorkerMessageHandler };\n`,
  },
}

const result = await build({
  configFile: false,
  base: './', // assets resolve against the module's own URL, i.e. the CDN
  plugins: [react()],
  worker: {
    format: 'es', // pdf.js loads its worker as a module
    plugins: () => [keepWorkerExport],
    rolldownOptions: { output: { entryFileNames: '[name]-[hash].js' } },
  },
  build: {
    outDir: dir,
    target: 'es2022',
    modulePreload: false,
    rolldownOptions: {
      input: { editor: 'src/index.ts' },
      preserveEntrySignatures: 'strict', // keep the `create` export
      output: {
        entryFileNames: '[name]-[hash].js',
        chunkFileNames: '[name]-[hash].js',
        assetFileNames: '[name]-[hash][extname]',
      },
    },
  },
})
const entry = result.output.find((chunk) => chunk.isEntry).fileName

async function buildScript(outDir, input, name, define) {
  await build({
    configFile: false,
    logLevel: 'warn',
    define,
    build: {
      outDir,
      emptyOutDir: false,
      target: 'es2020',
      modulePreload: false,
      rolldownOptions: { input, output: { format: 'iife', entryFileNames: name } },
    },
  })
}

async function buildLoader(outDir, entryPath) {
  await buildScript(outDir, 'src/loader.ts', 'pdf-service.js', {
    __VERSION__: JSON.stringify(version),
    __ENTRY__: JSON.stringify(entryPath),
  })
  await copyFile('src/api.ts', `${outDir}/pdf-service.d.ts`)
  // The page that mobile apps open in a WebView.
  await buildScript(outDir, 'src/mobile/mobile.ts', 'mobile.js')
  for (const file of ['mobile.html', 'mobile.css']) await copyFile(`src/mobile/${file}`, `${outDir}/${file}`)
}
await buildLoader(dir, `./${entry}`)
await buildLoader(`dist/${major}`, `../${version}/${entry}`)

// Fetched by pdf.js only for documents that need them.
await mkdir(`${dir}/pdfjs`, { recursive: true })
for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  await cp(`node_modules/pdfjs-dist/${folder}`, `${dir}/pdfjs/${folder}`, { recursive: true })
}
await copyFile('node_modules/@expo-google-fonts/sarabun/LICENSE_FONT', `${dir}/Sarabun-LICENSE.txt`)
console.log(`\nBuilt dist/${version} and dist/${major}`)

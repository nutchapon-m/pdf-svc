/**
 * Builds the CDN folder:
 *
 *   dist/1.0.0/pdf-service.js   exact version, never changes
 *   dist/1.0.0/editor-*.js …    downloaded by the script on first use
 *   dist/v1/pdf-service.js      small pointer to the newest 1.x
 */
import { cp, copyFile, mkdir, readFile, rm } from 'node:fs/promises'
import react from '@vitejs/plugin-react'
import { build } from 'vite'

const { version } = JSON.parse(await readFile('package.json', 'utf8'))
const major = `v${version.split('.')[0]}`
const dir = `dist/${version}`
await rm('dist', { recursive: true, force: true })

const result = await build({
  configFile: false,
  base: './', // assets resolve against the module's own URL, i.e. the CDN
  plugins: [react()],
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

async function buildLoader(outDir, entryPath) {
  await build({
    configFile: false,
    logLevel: 'warn',
    define: { __VERSION__: JSON.stringify(version), __ENTRY__: JSON.stringify(entryPath) },
    build: {
      outDir,
      emptyOutDir: false,
      target: 'es2020',
      modulePreload: false,
      rolldownOptions: {
        input: 'src/loader.ts',
        output: { format: 'iife', entryFileNames: 'pdf-service.js' },
      },
    },
  })
  await copyFile('src/api.ts', `${outDir}/pdf-service.d.ts`)
}
await buildLoader(dir, `./${entry}`)
await buildLoader(`dist/${major}`, `../${version}/${entry}`)
// The example keeps its own copy, as a real project would.
await copyFile('src/api.ts', 'examples/react-ts/src/pdf-service.d.ts')

// Fetched by pdf.js only for documents that need them.
await mkdir(`${dir}/pdfjs`, { recursive: true })
for (const folder of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  await cp(`node_modules/pdfjs-dist/${folder}`, `${dir}/pdfjs/${folder}`, { recursive: true })
}
await copyFile('node_modules/@expo-google-fonts/sarabun/LICENSE_FONT', `${dir}/Sarabun-LICENSE.txt`)
console.log(`\nBuilt dist/${version} and dist/${major}`)

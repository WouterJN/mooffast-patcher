import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const root = path.dirname(fileURLToPath(import.meta.url))
const browser = (f: string): string => path.join(root, 'web/src/browser', f)
const FIRMWARE = ['features.json', 'console/console.json', 'gears/gears.json', 'shortcuts/shortcuts.json', 'keydump/keydump.bin', 'keydump/keydump.sym',
  'mooffast/mooffast_1.0.pck', 'mooffast/keyreader_2.4.01.pck', 'sounds/startup-mooffast.vmsound', 'sounds/startup-stock.vmsound']

const standalone = (): Plugin => ({
  name: 'standalone',
  enforce: 'pre',
  resolveId(source, importer) {
    if (importer?.includes('/server/') && /\/(serial-port|ble-spawn)\.ts$/.test(source)) return browser(path.basename(source))
  },
  configureServer(s) {
    s.middlewares.use((req, res, next) => {
      const name = FIRMWARE.find((f) => req.url === `/firmware/${f}`)
      if (name) res.end(fs.readFileSync(path.join(root, 'firmware', name))); else next()
    })
  },
  generateBundle() {
    for (const f of FIRMWARE) this.emitFile({ type: 'asset', fileName: `firmware/${f}`, source: fs.readFileSync(path.join(root, 'firmware', f)) })
  },
})

export default defineConfig(({ mode }) => mode !== 'web' ? {
  root: 'web',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: { port: 5173, proxy: { '/api': 'http://localhost:4848' } },
} : {
  root: 'web',
  base: './',
  plugins: [react(), standalone()],
  build: { outDir: 'site', emptyOutDir: true, chunkSizeWarningLimit: 1200 },
  server: { port: 5174 },
  resolve: {
    alias: [
      { find: /^node:fs$/, replacement: browser('fs.ts') },
      { find: /^node:path$/, replacement: 'path-browserify' },
      { find: /^node:url$/, replacement: browser('url.ts') },
      { find: /^node:crypto$/, replacement: browser('crypto.ts') },
      { find: /^node:sqlite$/, replacement: browser('sqlite.ts') },
      { find: /^crypto$/, replacement: browser('webcrypto.ts') },
      { find: /^@stoprocent\/noble$/, replacement: browser('noble.ts') },
    ],
  },
})

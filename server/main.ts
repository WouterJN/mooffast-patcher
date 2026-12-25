import { exec } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { errorText } from './core/async.ts'
import { BikeSession } from './core/bike-session.ts'
import { repoRoot } from './core/paths.ts'
import { fetchStock } from './core/stock.ts'
import { Store } from './db.ts'
import { demoBikes, type FakeBike, FakeBle } from './demo.ts'
import { BleManager, CableManager } from './discovery.ts'
import { mooffastImages } from './mooffast.ts'
import { createStation, HttpError } from './station.ts'

const args = process.argv.slice(2)
const opt = (name: string, d: string): string => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : d }
const demo = args.includes('--demo')
const port = Number(opt('--port', process.env.PORT ?? '4848'))
const dbFile = path.resolve(repoRoot, opt('--db', demo ? 'data/demo.db' : 'data/mooffast.db'))
const dist = path.join(repoRoot, 'web', 'dist')

mooffastImages()
const store = new Store(dbFile)
let listPorts: (() => string[]) | undefined
let fakes: Map<string, FakeBike> | null = null
if (demo) {
  fakes = demoBikes()
  BikeSession.openPort = (p) => fakes!.get(p)!
  listPorts = () => [...fakes!.keys()]
}
const cable = new CableManager(store, listPorts)
const ble: (BleManager | FakeBle) = demo ? new FakeBle() : new BleManager()
const station = createStation({ store, cable, ble, fakes, fetchStock })

const readBody = (req: http.IncomingMessage): Promise<any> => new Promise((resolve, reject) => {
  let s = ''
  req.on('data', (d) => { s += d; if (s.length > 1e6) reject(new HttpError(413, 'too large')) })
  req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}) } catch { reject(new HttpError(400, 'bad JSON')) } })
})

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.json': 'application/json',
}

function serveStatic(url: string, res: http.ServerResponse): void {
  const rel = decodeURIComponent(url.split('?')[0]).replace(/^\/+/, '')
  let f = path.join(dist, rel)
  if (!f.startsWith(dist) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) f = path.join(dist, 'index.html')
  if (!fs.existsSync(f)) { res.writeHead(503, { 'content-type': 'text/plain' }); res.end('The web UI is not built: run ./mooffast'); return }
  res.writeHead(200, { 'content-type': MIME[path.extname(f)] ?? 'application/octet-stream', 'cache-control': f.endsWith('index.html') ? 'no-cache' : 'max-age=31536000' })
  fs.createReadStream(f).pipe(res)
}

const json = (res: http.ServerResponse, code: number, v: unknown): void => {
  res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(v))
}

const server = http.createServer(async (req, res) => {
  const url = req.url ?? '/'
  const m = req.method ?? 'GET'
  try {
    if (!url.startsWith('/api/')) return serveStatic(url, res)
    if (m === 'GET' && url === '/api/events') {
      const send = (): void => { res.write(`data: ${JSON.stringify(station.state())}\n\n`) }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' })
      send()
      const off = station.watch(send)
      const ping = setInterval(() => res.write(': ping\n\n'), 15000)
      req.on('close', () => { off(); clearInterval(ping) })
      return
    }
    const out = await station.handle(m, url, m === 'GET' ? {} : await readBody(req))
    if (typeof out === 'string') { res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }); res.end(out); return }
    return json(res, 200, out)
  } catch (e) {
    json(res, e instanceof HttpError ? e.code : 500, { error: errorText(e) })
  }
})

server.listen(port, '127.0.0.1', () => {
  const url = `http://localhost:${port}`
  console.log(`\n  Mooffast Patch ${demo ? '(demo) ' : ''}running at ${url}\n  database ${path.relative(repoRoot, dbFile)}\n  Ctrl-C to stop\n`)
  station.start()
  if (!args.includes('--no-open')) exec(process.platform === 'darwin' ? `open ${url}` : process.platform === 'win32' ? `start ${url}` : `xdg-open ${url}`)
})
server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use: is Mooffast Patch already running? (or use --port)` : errorText(e))
  process.exit(1)
})

const shutdown = (): void => { station.stop(); server.close(); process.exit(0) }
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

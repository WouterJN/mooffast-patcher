import type { Send } from '../../../server/core/account.ts'

const RELAY = 'wss://signin.mooffast.workers.dev'
const HOST = 'api.vanmoof-api.com'
const TIMEOUT_MS = 20_000
const quiet = { debug() {}, info() {}, warn() {}, error() {}, trace() {} }

const join = (a: Uint8Array, b: Uint8Array): Uint8Array<ArrayBuffer> => { const d = new Uint8Array(a.length + b.length); d.set(a); d.set(b, a.length); return d }

function parse(d: Uint8Array): { status: number; body: string } {
  const s = Buffer.from(d).toString('latin1'), end = s.indexOf('\r\n\r\n')
  const status = Number(/^HTTP\/1\.\d (\d{3})/.exec(s)?.[1])
  if (end < 0 || !status) throw new Error('no answer')
  const head = s.slice(0, end)
  let body = s.slice(end + 4)
  if (/^transfer-encoding:\s*chunked/im.test(head)) {
    let rest = body
    body = ''
    for (;;) {
      const eol = rest.indexOf('\r\n'), n = parseInt(rest, 16)
      if (eol < 0 || Number.isNaN(n)) throw new Error('incomplete answer')
      if (n === 0) break
      body += rest.slice(eol + 2, eol + 2 + n)
      rest = rest.slice(eol + 4 + n)
    }
  } else {
    const want = /^content-length:\s*(\d+)/im.exec(head)
    if (want && body.length < Number(want[1])) throw new Error('incomplete answer')
  }
  return { status, body: Buffer.from(body, 'latin1').toString('utf8') }
}

export const viaRelay: Send = async (method, path, headers) => {
  const [{ makeTLSClient, setCryptoImplementation }, { webcryptoCrypto }] = await Promise.all([
    import('@reclaimprotocol/tls'), import('@reclaimprotocol/tls/webcrypto'),
  ])
  setCryptoImplementation(webcryptoCrypto)
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(RELAY)
    ws.binaryType = 'arraybuffer'
    let got: Uint8Array = new Uint8Array(0)
    let over = false
    const stop = (e?: unknown): void => {
      if (over) return
      over = true
      clearTimeout(timer)
      ws.close()
      if (e) { reject(e); return }
      try { resolve(parse(got)) } catch (x) { reject(x) }
    }
    const timer = setTimeout(() => stop(new Error('timed out')), TIMEOUT_MS)
    const tls = makeTLSClient({
      host: HOST, verifyServerCertificate: true, logger: quiet,
      async write({ header, content }) { ws.send(join(header, content)) },
      onHandshake() {
        const h: Record<string, string> = { Host: HOST, Accept: 'application/json', 'Content-Length': '0', Connection: 'close', ...headers }
        const lines = Object.entries(h).map(([k, v]) => `${k}: ${v}\r\n`).join('')
        Promise.resolve(tls.write(new TextEncoder().encode(`${method} /v8${path} HTTP/1.0\r\n${lines}\r\n`))).catch(stop)
      },
      onApplicationData(d) { got = join(got, d) },
      onTlsEnd(e) { stop(got.length ? undefined : e ?? new Error('closed')) },
    })
    let queue: Promise<unknown> = Promise.resolve()
    ws.onopen = () => { Promise.resolve(tls.startHandshake()).catch(stop) }
    ws.onmessage = (e) => { queue = queue.then(() => tls.handleReceivedBytes(new Uint8Array(e.data))).catch(stop) }
    ws.onclose = () => { void queue.then(() => stop()) }
    ws.onerror = () => stop(new Error('relay unreachable'))
  })
}

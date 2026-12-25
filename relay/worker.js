import { connect } from 'cloudflare:sockets'

const HOST = 'api.vanmoof-api.com'
const MAX_BYTES = 65536
const MAX_MS = 30000

export default {
  async fetch(req, env) {
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('websocket only', { status: 426 })
    if (!env.ORIGINS.split(' ').includes(req.headers.get('Origin'))) return new Response('forbidden', { status: 403 })
    const socket = connect({ hostname: HOST, port: 443 })
    const [client, server] = Object.values(new WebSocketPair())
    server.accept()
    server.binaryType = 'arraybuffer'
    const out = socket.writable.getWriter()
    let sent = 0
    const end = () => {
      try { socket.close().catch(() => {}) } catch {}
      try { server.close() } catch {}
    }
    const timer = setTimeout(end, MAX_MS)
    server.addEventListener('message', (e) => {
      if (typeof e.data === 'string') return end()
      sent += e.data.byteLength
      if (sent > MAX_BYTES) return end()
      out.write(new Uint8Array(e.data)).catch(end)
    })
    server.addEventListener('close', end)
    socket.readable.pipeTo(new WritableStream({ write: (d) => server.send(d) })).catch(() => {}).finally(() => { clearTimeout(timer); end() })
    return new Response(null, { status: 101, webSocket: client })
  },
}

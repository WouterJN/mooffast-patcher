import type { PortLike } from '../../../server/core/serial-port.ts'

const serial = (): any => (navigator as any).serial
const names = new WeakMap<object, string>()
const ports = new Map<string, any>()
const closing = new WeakMap<object, Promise<void>>()
let count = 0

function nameOf(p: any): string {
  let n = names.get(p)
  if (!n) { n = `UART adapter ${++count}`; names.set(p, n) }
  ports.set(n, p)
  return n
}

export const hasSerial = (): boolean => !!serial()
export async function choosePort(): Promise<void> { nameOf(await serial().requestPort()) }

export class SerialPort implements PortLike {
  readonly path: string
  onData: ((d: Buffer) => void) | null = null
  onClose: (() => void) | null = null
  private port: any = null
  private reader: any = null
  private writer: any = null

  constructor(path: string) { this.path = path }

  static async available(): Promise<string[]> {
    if (!hasSerial()) return []
    return (await serial().getPorts()).filter((p: any) => p.connected !== false).map(nameOf)
  }

  get isOpen(): boolean { return this.port !== null }

  async open(baud = 115200): Promise<void> {
    const p = ports.get(this.path)
    if (!p) throw new Error('No such file or directory')
    await closing.get(p)
    await p.open({ baudRate: baud, dataBits: 8, parity: 'none', stopBits: 1, flowControl: 'none', bufferSize: 65536 })
    this.port = p
    this.writer = p.writable.getWriter()
    void this.read(p)
  }

  private async read(p: any): Promise<void> {
    while (this.port === p && p.readable) {
      const reader = p.readable.getReader()
      this.reader = reader
      try {
        for (;;) {
          const { value, done } = await reader.read()
          if (done || this.port !== p) break
          if (value?.length) this.onData?.(Buffer.from(value))
        }
      } catch {} finally { reader.releaseLock() }
    }
    if (this.port !== p) return
    this.port = null
    this.release(p)
    this.onClose?.()
  }

  async write(data: Uint8Array): Promise<void> {
    if (!this.port) throw Object.assign(new Error('Bad file descriptor'), { code: 'EBADF' })
    await this.writer.write(Uint8Array.from(data))
  }

  close(): void {
    const p = this.port
    if (!p) return
    this.port = null
    this.release(p)
  }

  private release(p: any): void {
    const reader = this.reader, writer = this.writer
    this.reader = this.writer = null
    closing.set(p, (async () => {
      try { await reader?.cancel() } catch {}
      try { writer?.releaseLock() } catch {}
      try { await p.close() } catch {}
    })())
  }
}

import fs from 'node:fs'
import { SerialPort as NodeSerial } from 'serialport'

export interface PortLike {
  readonly path: string
  readonly isOpen: boolean
  onData: ((d: Buffer) => void) | null
  onClose: (() => void) | null
  open(baud?: number): Promise<void>
  write(data: Uint8Array): Promise<void>
  close(): void
}

export class SerialPort implements PortLike {
  readonly path: string
  private port: NodeSerial | null = null
  onData: ((d: Buffer) => void) | null = null
  onClose: (() => void) | null = null

  constructor(path: string) { this.path = path }

  static async available(): Promise<string[]> {
    if (process.platform !== 'darwin') return (await NodeSerial.list()).filter((p) => p.vendorId).map((p) => p.path).sort()
    let dev: string[] = []
    try { dev = fs.readdirSync('/dev') } catch {}
    const keep = ['cu.usbserial', 'cu.usbmodem', 'cu.SLAB_USBtoUART', 'cu.wchusbserial', 'cu.PL2303', 'cu.UART']
    return dev.filter((n) => keep.some((k) => n.startsWith(k))).map((n) => '/dev/' + n).sort()
  }

  get isOpen(): boolean { return this.port !== null }

  open(baud = 115200): Promise<void> {
    return new Promise((resolve, reject) => {
      const p = new NodeSerial({ path: this.path, baudRate: baud, dataBits: 8, parity: 'none', stopBits: 1, rtscts: false,
        xon: false, xoff: false, xany: false, hupcl: false, autoOpen: false })
      p.open((err) => {
        if (err) { reject(err); return }
        this.port = p
        p.on('data', (d: Buffer) => this.onData?.(d))
        p.on('close', () => {
          if (this.port === p) { this.port = null; this.onClose?.() }
        })
        p.on('error', () => {})
        p.flush(() => resolve())
      })
    })
  }

  write(data: Uint8Array): Promise<void> {
    const p = this.port
    if (!p) return Promise.reject(Object.assign(new Error('The operation couldn’t be completed. (POSIX error 9 - Bad file descriptor)'), { code: 'EBADF' }))
    return new Promise((resolve, reject) => {
      p.write(Buffer.from(data), (err) => {
        if (err) { reject(err); return }
        p.drain((e) => (e ? reject(e) : resolve()))
      })
    })
  }

  close(): void {
    const p = this.port
    if (!p) return
    this.port = null
    p.close(() => {})
  }
}

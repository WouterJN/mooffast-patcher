import { CancelScope, sleep } from './async.ts'
import { crc16 } from './bytes.ts'

const SOH = 0x01, STX = 0x02, EOT = 0x04, ACK = 0x06, NAK = 0x15, CAN = 0x18, CRC = 0x43

export class YModemError extends Error {
  kind: 'timeout' | 'cancelled' | 'tooManyRetries'
  constructor(kind: 'timeout' | 'cancelled' | 'tooManyRetries', s: string | number = '') {
    super(kind === 'timeout' ? `Y-modem: no answer while ${s}`
      : kind === 'cancelled' ? 'Y-modem: the bike cancelled the transfer'
      : `Y-modem: block ${s} rejected 10 times`)
    this.kind = kind
  }
}

export class YModemSender {
  private inbox: number[] = []
  private head = 0
  private write: (d: Buffer) => Promise<void> | void
  private scope: CancelScope | null

  constructor(write: (d: Buffer) => Promise<void> | void, scope: CancelScope | null = null) {
    this.write = write
    this.scope = scope
  }

  receive(d: Uint8Array): void {
    for (const b of d) this.inbox.push(b)
  }

  private async next(timeoutMs: number): Promise<number | null> {
    const end = Date.now() + timeoutMs
    while (Date.now() < end) {
      if (this.head < this.inbox.length) {
        const b = this.inbox[this.head++]
        if (this.head > 4096) { this.inbox = this.inbox.slice(this.head); this.head = 0 }
        return b
      }
      await sleep(5, this.scope)
    }
    return null
  }

  private async await_(want: number[], timeoutS: number, what: string): Promise<number> {
    const end = Date.now() + timeoutS * 1000
    let cans = 0
    while (Date.now() < end) {
      const b = await this.next(end - Date.now())
      if (b === null) break
      if (want.includes(b)) return b
      if (b === CAN) { cans += 1; if (cans >= 2) throw new YModemError('cancelled') } else cans = 0
    }
    throw new YModemError('timeout', what)
  }

  private block(n: number, payload: Uint8Array, size: number): Buffer {
    let p = Buffer.from(payload)
    if (p.length < size) p = Buffer.concat([p, Buffer.alloc(size - p.length, n === 0 ? 0 : 0x1a)])
    const crc = crc16(p)
    return Buffer.concat([Buffer.from([size === 1024 ? STX : SOH, n & 0xff, ~n & 0xff]), p, Buffer.from([crc >> 8, crc & 0xff])])
  }

  private async sendBlock(blk: Buffer, number: number): Promise<void> {
    for (let i = 0; i < 10; i++) {
      await this.write(blk)
      try {
        if ((await this.await_([ACK, NAK], 10, `sending block ${number}`)) === ACK) return
      } catch (e) {
        if (e instanceof YModemError && e.kind === 'timeout') continue
        throw e
      }
    }
    throw new YModemError('tooManyRetries', number)
  }

  async send(name: string, data: Uint8Array, progress: (p: number) => void): Promise<void> {
    this.inbox = []; this.head = 0
    await this.await_([CRC], 30, 'waiting for the receiver')
    let hdr = Buffer.concat([Buffer.from(name, 'utf8'), Buffer.from([0]), Buffer.from(String(data.length)), Buffer.from([0])])
    hdr = hdr.subarray(0, 128)
    await this.sendBlock(this.block(0, hdr, 128), 0)
    await this.await_([CRC], 10, 'waiting to start data')
    let n = 1, o = 0
    while (o < data.length) {
      const chunk = data.subarray(o, Math.min(o + 1024, data.length))
      await this.sendBlock(this.block(n, chunk, 1024), n)
      o += chunk.length; n += 1
      progress(o / data.length)
    }
    for (let i = 0; i < 5; i++) {
      await this.write(Buffer.from([EOT]))
      if ((await this.await_([ACK, NAK], 10, 'ending the file')) === ACK) break
    }
    try { await this.await_([CRC], 5, 'closing the batch') } catch (e) { if (!(e instanceof YModemError)) throw e }
    await this.sendBlock(this.block(0, Buffer.alloc(0), 128), 0)
  }
}

import { sleep } from './core/async.ts'
import { Bleware, isKeydump } from './core/bleware.ts'
import { crc16 } from './core/bytes.ts'
import type { BikeKeys } from './core/keys.ts'
import { ConsolePassword } from './core/keys.ts'
import type { PortLike } from './core/serial-port.ts'
import { Ware } from './core/ware.ts'
import type { BleBridge, BleFound, BleInfo } from './discovery.ts'
import { mooffastImages } from './mooffast.ts'

export interface FakeBikeOptions {
  mac: string
  serial: string
  asleepFor?: number
  offAfterBluetooth?: number
  offAfterMain?: number
  blockMs?: number
  rsoc?: number
  otherBle?: boolean
  model?: 'S3' | 'X3'
}

const STOCK_STAMP = '07:21:48 Jun  7 2023'

export class FakeBike implements PortLike {
  readonly path: string
  isOpen = false
  onData: ((d: Buffer) => void) | null = null
  onClose: (() => void) | null = null

  stamp = STOCK_STAMP
  motor = 22
  io = '0003'
  keyReader = false
  otherBle: boolean
  region = 'REGION_EU'
  shift = [0, 1, 2, 3].map(() => [100, 190, 240, 80, 170, 220])
  consoleModule = false
  regionSounds = 0
  power = { level: 2, rideChange: true }
  powerShows = 0
  private get x3(): boolean { return this.o.model === 'X3' }
  private get regionIndex(): number { return ['REGION_EU', 'REGION_US', 'REGION_JP', 'REGION_OFFROAD'].indexOf(this.region) }
  received: Record<string, Buffer> = {}
  sounds: Record<number, Buffer> = {}
  private pack: Buffer | null = null
  private motorSlot: Buffer | null = null
  private logged = false
  private shell = false
  private awakeAt: number
  private buf = ''
  private ym: YModemReceiver | null = null
  private readonly password: string
  private readonly keys: string

  readonly o: FakeBikeOptions

  constructor(path: string, o: FakeBikeOptions) {
    this.otherBle = o.otherBle ?? false
    this.path = path
    this.o = o
    this.awakeAt = Date.now() + (o.asleepFor ?? 0) * 1000
    this.password = ConsolePassword.find(mooffastImages().mainware)!
    const hex = (n: number): string => Array.from({ length: 32 }, (_, i) => ((n * 7 + i * 13) % 16).toString(16)).join('')
    this.keys = `Key 0x00: UKEY ${hex(3)} 00000001 000003fe CRC 8998318b\r\nKey 0x01: UKEY ${hex(5)} 00000002 00000000 CRC 11223344\r\n` +
      `Key 0x7c: M-ID ${hex(9)} 00000018 00000000 CRC 55667788\r\nKey 0x7e: MKEY ${hex(11)} 00000000 00000000 CRC 7dc8e0c0\r\n`
  }

  async open(): Promise<void> { this.isOpen = true }
  close(): void { if (!this.isOpen) return; this.isOpen = false; this.onClose?.() }
  unplug(): void { this.isOpen = false; this.onClose?.() }

  private out(s: string | Buffer): void {
    if (!this.isOpen) return
    const d = typeof s === 'string' ? Buffer.from(s, 'latin1') : s
    setTimeout(() => { if (this.isOpen) this.onData?.(d) }, 2)
  }

  private get awake(): boolean { return Date.now() >= this.awakeAt }

  async write(data: Uint8Array): Promise<void> {
    if (!this.isOpen) throw Object.assign(new Error('closed'), { code: 'EBADF' })
    if (this.ym) { this.ym.feed(Buffer.from(data)); return }
    if (!this.awake) return
    this.buf += Buffer.from(data).toString('latin1')
    while (this.buf.includes('\r')) {
      const i = this.buf.indexOf('\r')
      const line = this.buf.slice(0, i); this.buf = this.buf.slice(i + 1)
      if (!this.logged && !this.shell && line === '') { this.out('\r\nLogin: '); continue }
      if (this.logged || this.shell) this.out(line + '\r\n')
      void this.command(line.trim())
    }
  }

  private pressButton(): void {
    this.boot()
    this.out('02/19:25:40 BIKE_TURN_ON\r\n')
  }

  private boot(): void {
    this.out('\r\nWake Reason: WAKE_SRC_BUTTON_2 WAKE_SRC_WHEEL \r\n' + (this.x3 ? 'X' : 'E') + 'S3.0 Main  1.09.03\r\n02/19:25:19 BIKE_INIT\r\nLogin: ')
    this.logged = false; this.shell = false
  }

  private bmsDebug = false

  private async command(c: string): Promise<void> {
    if (this.shell) return this.shellCommand(c)
    if (!this.logged) {
      if (c === this.password) { this.logged = true; this.out('*'.repeat(c.length) + '\r\nWelcome to ES3\r\n') }
      else this.out('\r\nLogin: ')
      return
    }
    if (c === 'ver') {
      this.out(`${this.x3 ? 'X' : 'E'}S3.0 Main  1.09.03 (${this.stamp})\r\nES3 boot    1.9\r\nMotorware   ${this.x3 ? 'X' : 'S'}.0.00.${this.motor}\r\n` +
        `BMSWare     BL:007 FW:1.17 RSOC:${this.o.rsoc ?? 82} Cycles:312 HW:3.10 ESN:DEMO${this.o.serial}\r\nShifterware 0.237 stored: 0.237\r\n` +
        `BLEWare     2.4.01\r\nGSMWare     08.90\r\nCMD_BLE_MAC ${this.o.mac}\r\n`)
    } else if (c === 'show') {
      this.out(`\x1b[32m <Flash>\r\nSerial       ${this.o.serial}\r\nWheel        ${this.x3 ? 24 : 28} inch\r\n0 MaxSpeed 0 hm/h\t 0 %\r\n` +
        `Region:      ${this.region}\r\n` + [0, 1, 2].map((i) => `Moment ${i + 1} up:${this.shift[this.regionIndex][i]}\t down:${this.shift[this.regionIndex][i + 3]} hm/h\r\n`).join('') +
        `power level: 4\r\nbike state   12\r\n`)
    } else if (c === 'motorstatus') {
      this.out(`Send request..\r\ngot motor version\r\ngot motor io\r\nerror 0x0000\r\nspeed 0\r\nm_tmp 24\r\nd_tmp 29\r\nfw    ${this.x3 ? 'X' : 'S'}.0.00.${this.motor}\r\nio    ${this.io}\r\n`)
    } else if (c === 'bledebug') {
      this.shell = true
      this.out('Connect to UART8\r\n\r\nBad command <\x01>.\r\n\r\n> ')
    } else if (c === 'motorupdate') {
      await this.updateMotor()
    } else if (c === 'battery') {
      this.out(['BAT_ID  0x0', 'FAULT   0x0', 'BAT_TP1 214', 'BAT_TP2 220', 'MOS_TMP 207', 'UBAT    39870', `RSOC    ${this.o.rsoc ?? 82}`, 'I       -412',
        'CHARGE  0', 'DSG_PRT 1', 'HW_VER  3.10', 'FW_VER  1.17', 'NOM_CAP 12600', 'FUL_CAP 11240', 'REM_CAP 8770', 'ABS_SOC 70', 'CYL_CNT 312',
        'CHG_ON  0', 'U_1 3992', 'U_2 3987', 'U_3 3990', 'U_4 3979', 'U_5 3995', 'U_6 3988', 'U_7 3984', 'U_8 3991', 'U_9 3986', 'U_A 3990',
        'U_MAX 4222', 'U_MIN 2965', 'FSR   0x0000', 'DOTP  0', 'DUTP  0', 'COTP  0', 'CUTP  0', 'DOCP1 0', 'DOCP2 1', 'COCP1 0', 'COCP2 0',
        'OVP1  0', 'OVP2  0', 'UVP1  0', 'UVP2  0', 'PDOCP 0', 'PDSCP 11', 'MOTP  0', 'SCP   1'].join('\r\n') + '\r\n')
    } else if (c === 'bmsdebug') {
      this.bmsDebug = !this.bmsDebug; this.out(`bms debug ${this.bmsDebug ? 'on' : 'off'}\r\n`)
    } else if (c.startsWith('breadreg')) {
      if (this.bmsDebug) this.out('MBB 0x36 0x2BE8 0x37 0x2242 0x38 0x0000 0x39 0x0000 0x3A 0x0172\r\n')
    } else if (c === 'logclr 6') {
      this.out('Log cleared\r\n')
    } else if (c === 'logprn') {
      const now = Math.floor(Date.now() / 1000)
      const dd = (s: number): string => { const d = new Date((now - s) * 1000); const p = (x: number) => String(x).padStart(2, '0'); return `${p(d.getDate())}/${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}` }
      const base = Math.floor(now / 600) * 600
      const at = (s: number): string => dd(now - base + s)
      this.out([`${at(3600)} BIKE_TURN_ON`, `${at(3500)} Set power state to PWR_NORMAL (Current limit: 30.0 A, SOC: 82 %)`, `${at(1800)} Error gear 2 = 3, retry`,
        `${at(1790)} Shifter calibrate`, `${at(1200)}  ERROR SSP MOTOR msg not confirmed`, `${at(1199)}  ERR dsp freeze`, `${at(600)} BIKE_CPU_STOP_MODE`,
        `${at(90000)} BIKE_TURN_ON`, `${at(89990)}  ERR Modbus Bat`].join('\r\n') + '\r\n')
    } else if (/^vol(low|mid|high) \d+$/.test(c)) {
      this.out(`Volume ${c.split(' ')[1]}\r\n`)
    } else if (/^mfregion\b/.test(c) && this.consoleModule) {
      const n = Number(c.split(/\s+/)[1])
      if (!(n >= 0 && n <= 2)) { this.out('MFREGION ERR 0-2\r\n'); return }
      this.region = ['REGION_EU', 'REGION_US', 'REGION_JP'][n]
      this.regionSounds++
      this.out(`MFREGION r${n}\r\n`)
    } else if (/^mfpower\b/.test(c) && this.consoleModule) {
      const v = c.split(/\s+/).slice(1)
      if (v.length) {
        const lv = Number(v[0]), rc = Number(v[1])
        if (v.length !== 2 || !Number.isInteger(lv) || lv < 0 || lv > 4 || !(rc === 0 || rc === 1)) { this.out('MFPOWER ERR 0-4 0|1\r\n'); return }
        if (lv !== this.power.level) this.powerShows++
        this.power = { level: lv, rideChange: rc === 1 }
      }
      this.out(`MFPOWER ${this.power.level} ${this.power.rideChange ? 1 : 0}\r\n`)
    } else if (/^mfshift\b/.test(c) && this.consoleModule) {
      const v = c.split(/\s+/).slice(1).map(Number)
      const r = this.regionIndex, cur = this.shift[r]
      if (v.length === 6) {
        const ok = v.every((x) => Number.isInteger(x) && x >= 1 && x <= 50) && [0, 1, 2].every((i) => v[i + 3] < v[i]) && v[0] < v[1] && v[1] < v[2] && v[3] < v[4] && v[4] < v[5]
        if (!ok) { this.out('MFSHIFT ERR rising\r\n'); return }
        this.shift[r] = v.map((x) => x * 10)
      } else if (v.length) { this.out('MFSHIFT ERR need 6 whole km/h\r\n'); return }
      this.out(`MFSHIFT r${r} ${this.shift[r].map((x) => Math.round(x / 10)).join(' ')}\r\n`)
      void cur
    } else if (c.startsWith('region')) {
      this.region = ({ '0': 'REGION_EU', '1': 'REGION_US', '2': 'REGION_JP' } as Record<string, string>)[c.split(' ').pop()!] ?? this.region
    } else if (c) this.out(`'${c}' is not recognized as an internal command.\r\n`)
  }

  private async shellCommand(c: string): Promise<void> {
    if (c === 'exit') { this.shell = false; this.out('\r\n'); return }
    if (c === '') { this.out('\r\n> '); return }
    if (c === 'ver') {
      const compile = this.keyReader || !this.otherBle ? 'Mar 29 2021 / 14:17:30' : 'Jun 10 2025 / 12:02:27'
      this.out(`BLE MAC Address: "${this.o.mac.toLowerCase()}"\r\n\r\nDevice name ................ : ES3-${this.o.mac.replaceAll(':', '')}\r\n` +
        `Firmware version ........... : 2.04.01\r\nCompile date / time ........ : ${compile}\r\n> `); return
    }
    if (c === 'help') {
      this.out(`help\t\tshow commands\r\nlog-dump\t\tdump log\r\n${this.keyReader ? 'dump\t\tprint the valid key slots' : 'rtos-statistics\t\tshow RTOS statistics'}\r\nreset\t\treset\r\n> `); return
    }
    if (c === 'dump keys') {
      if (!this.keyReader) { this.out('Bad command <dump keys>.\r\n\r\n> '); return }
      this.out(this.keys + '\r\n> '); return
    }
    if (c === 'pack-delete') { await sleep(600); this.out('Deleting PACK archive...\r\nErase pack progress <100%>\r\nDone\r\n\r\n> '); return }
    if (c === 'pack-upload') {
      this.ym = new YModemReceiver((d) => this.out(d), this.o.blockMs ?? 15, (name, data) => {
        this.ym = null
        this.received[name] = data
        this.pack = data
        this.out(`CYModem successfully received ${data.length} bytes for file "${name}"\r\n\r\n> `)
        const e = Ware.unpack(data) ?? []
        const ble = e.find((x) => Bleware.isImage(x.data))
        if (ble) void this.installBluetooth(ble.data)
        else for (let i = 0; i < 2; i++) this.out('Couldn\'t get new bleware image data\r\n')
      })
      return
    }
    if (/^audio-upload \d+$/.test(c)) {
      const slot = Number(c.split(' ')[1])
      this.out('YModem audio file request\r\n')
      this.ym = new YModemReceiver((d) => this.out(d), this.o.blockMs ?? 15, (name, data) => {
        this.ym = null
        this.sounds[slot] = data
        this.out(`CYModem successfully received ${data.length} bytes for file "${name}"\r\n\r\n> `)
      })
      return
    }
    if (c === 'pack-list') {
      let s = 'Scanning PACK archive...\r\n'
      for (const e of Ware.unpack(this.pack ?? Buffer.alloc(0)) ?? []) s += `        ${e.data.length.toLocaleString('en')} bytes ${e.name}\r\n`
      this.out(s + '\r\n> '); return
    }
    if (c === 'pack-process') { await this.process(); return }
    this.out(`Bad command <${c}>.\r\n\r\n> `)
  }

  private async installBluetooth(img: Buffer): Promise<void> {
    await sleep(1500)
    this.out('Platform reset\r\nFirmware updated\r\n')
    this.keyReader = isKeydump(img)
    this.otherBle = false
    this.shell = false; this.logged = false
    const off = this.o.offAfterBluetooth ?? 0
    if (off > 0) {
      await sleep(2000); this.boot(); await sleep(3000)
      this.out('02/19:25:30 BIKE_CPU_STOP_MODE\r\n\r\nShipping Mode\r\n02/19:25:32 EnterSTOPMode 120 min Wake:NoMems\r\n')
      this.logged = false
      this.awakeAt = Date.now() + off * 1000; await sleep(off * 1000)
    } else await sleep(1500)
    this.pressButton()
  }

  private async process(): Promise<void> {
    this.out('Processing pakfs, expect a small startup delay because of mainware erasing its shadowflash, which blocks all serial I/O\r\n')
    const e = Ware.unpack(this.pack ?? Buffer.alloc(0)) ?? []
    const main = e.find((x) => Ware.type(x.data) === Ware.mainType)
    const motor = e.find((x) => Ware.type(x.data) === Ware.motorType)
    await sleep(1500)
    if (main) {
      this.stamp = Ware.stamp(main.data)
      this.consoleModule = main.data.subarray(0x18a32, 0x18a36).toString('hex') !== 'd8f80030'
      this.out('Erasing shadow flash\r\nWrite 0x08060000\r\n')
      await sleep(2500)
      this.out('02/19:25:19 BIKE_OAD_FINISH\r\nUpdate ok, Reboot\r\n')
      await sleep(1500)
      this.boot()
      await sleep(2000)
      this.out('NVICReset\r\n')
      this.boot()
    }
    const off = this.o.offAfterMain ?? 0
    if (motor) {
      this.motorSlot = motor.data
      if (motor.data[5] !== this.motor) { await sleep(3000); await this.updateMotor() }
    }
    if (main && off > 0) {
      await sleep(3000)
      this.out('02/19:25:30 BIKE_CPU_STOP_MODE\r\n02/19:25:31 BIKE_CPU_STOPPED\r\n\r\nShipping Mode\r\n02/19:25:32 EnterSTOPMode 120 min Wake:NoMems\r\n')
      this.logged = false
      this.awakeAt = Date.now() + off * 1000
      await sleep(off * 1000)
      this.pressButton()
    } else if (main) { await sleep(1000); this.out('02/19:25:40 BIKE_TURN_ON\r\n') }
  }

  private async updateMotor(): Promise<void> {
    this.out('Start motor update..F_init\r\nF_reset\r\nAutobaud ok\r\nF_upload\r\n')
    const m = this.motorSlot
    await sleep(4000)
    if (!m || Ware.type(m) !== Ware.motorType) { this.out('Not a F2806 file\r\n'); return }
    this.out(`F_ready\r\nMotorpcb Application size ${m.length} bytes\r\nF2806-OK\r\nReset F2806\r\n`)
    this.motor = m[5]
    this.io = this.motor === 22 ? '0003' : '0103'
  }
}

export function demoBikes(): Map<string, FakeBike> {
  const first = new FakeBike('/dev/cu.demo-bike-1', { mac: 'F8:8A:5E:00:00:1A', serial: '1000000001', offAfterBluetooth: 14, offAfterMain: 10, otherBle: true })
  const second = new FakeBike('/dev/cu.demo-bike-2', { mac: 'F8:8A:5E:00:00:C4', serial: '1000000002', asleepFor: 10, rsoc: 64 })
  const bikes = new Map([[first.path, first]])
  setTimeout(() => bikes.set(second.path, second), 7000)
  return bikes
}

class YModemReceiver {
  private buf = Buffer.alloc(0)
  private name = ''
  private size = 0
  private data: Buffer[] = []
  private first = true
  private eots = 0
  private ending = false
  private started = false
  private poll: ReturnType<typeof setTimeout>

  private out: (d: Buffer) => void
  private blockMs: number
  private finished: (name: string, data: Buffer) => void

  constructor(out: (d: Buffer) => void, blockMs: number, finished: (name: string, data: Buffer) => void) {
    this.out = out; this.blockMs = blockMs; this.finished = finished
    this.poll = setInterval(() => { if (!this.started) this.out(Buffer.from('C')) }, 300)
  }

  feed(d: Buffer): void {
    this.started = true
    this.buf = Buffer.concat([this.buf, d])
    void this.drain()
  }

  private busy = false
  private async drain(): Promise<void> {
    if (this.busy) return
    this.busy = true
    try {
      while (this.buf.length) {
        const h = this.buf[0]
        if (h === 0x04) {
          this.buf = this.buf.subarray(1)
          this.eots += 1
          if (this.eots === 1) this.out(Buffer.from([0x15]))
          else { this.ending = true; this.out(Buffer.from([0x06, 0x43])) }
          continue
        }
        const n = h === 0x02 ? 1024 : h === 0x01 ? 128 : -1
        if (n < 0) { this.buf = this.buf.subarray(1); continue }
        if (this.buf.length < 3 + n + 2) return
        const blk = this.buf.subarray(0, 3 + n + 2); this.buf = this.buf.subarray(3 + n + 2)
        const payload = blk.subarray(3, 3 + n), crc = blk.readUInt16BE(3 + n)
        if (blk[1] !== (~blk[2] & 0xff) || crc16(payload) !== crc) { this.out(Buffer.from([0x15])); continue }
        if (this.ending) {
          this.out(Buffer.from([0x06]))
          clearInterval(this.poll)
          this.finished(this.name, Buffer.concat(this.data).subarray(0, this.size))
          return
        }
        if (this.first) {
          const parts = payload.toString('latin1').split('\0')
          this.name = parts[0]; this.size = parseInt(parts[1], 10); this.first = false
          this.out(Buffer.from([0x06, 0x43]))
        } else {
          this.data.push(Buffer.from(payload))
          await sleep(this.blockMs)
          this.out(Buffer.from([0x06]))
        }
      }
    } finally { this.busy = false }
  }
}

export class FakeBle implements BleBridge {
  status: 'ready' = 'ready'
  scanning = false
  message: string | null = null
  found: BleFound[] = []
  onChange: (() => void) | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private bikes = [
    { id: 'demo-ble-1', name: 'ES3-F88A5E00001A', base: -58 },
    { id: 'demo-ble-2', name: 'ES3-F88A5E0000C4', base: -71 },
    { id: 'demo-ble-3', name: 'EX3-F88A5E00007F', base: -83 },
  ]

  scan(on: boolean): void {
    this.scanning = on
    if (this.timer) { clearInterval(this.timer); this.timer = null }
    if (on) {
      let n = this.found.length
      this.timer = setInterval(() => {
        n++
        const now = Date.now()
        this.found = this.bikes.slice(0, Math.min(this.bikes.length, n)).map((b) => ({
          id: b.id, name: b.name, rssi: b.base + Math.round(Math.random() * 6 - 3), lastSeen: now,
          mac: b.name.slice(4).match(/../g)!.join(':'),
        }))
        this.onChange?.()
      }, 1200)
    }
    this.onChange?.()
  }

  async info(id: string, _k: BikeKeys): Promise<BleInfo> {
    await sleep(1200)
    if (!this.bikes.some((b) => b.id === id)) throw new Error('No bike found over Bluetooth')
    return { fw: '1.09.03', region: 0, power: 4, frame: 'ASY' + id.slice(-1) + '2021', motor: this.motor.get(id) ?? 'S.0.00.22' }
  }

  private motor = new Map<string, string>()
  async flash(id: string, _k: BikeKeys, pack: Buffer, progress: (p: number) => void): Promise<void> {
    const steps = 40
    for (let i = 1; i <= steps; i++) { await sleep(150); progress(i / steps) }
    const m = Ware.unpack(pack)?.find((e) => /motorware/i.test(e.name))
    if (m) this.motor.set(id, `S.0.00.${m.data[5]}`)
  }

  async log(id: string, _k: BikeKeys, progress?: (p: number) => void): Promise<{ text: string; mode: number; size: number }> {
    if (!this.bikes.some((b) => b.id === id)) throw new Error('No bike found over Bluetooth')
    for (let i = 1; i <= 5; i++) { await sleep(200); progress?.(i / 5) }
    const t = Math.floor(Date.now() / 1000)
    return { text: `${t - 60} Bike woke up\r\n${t - 30} Set power state to PWR_NORMAL (Current limit: 28.0 A, SOC: 77 %)\r\n`, mode: 1, size: 5 }
  }

  private ride = new Map<string, { region: number; shift: number[][]; power: number[] }>()
  async riding(id: string, _k: BikeKeys, set?: { region?: number; shift?: number[]; power?: number[] }): Promise<{ region: number; shift: number[]; power: number[] }> {
    await sleep(900)
    if (!this.bikes.some((b) => b.id === id)) throw new Error('No bike found over Bluetooth')
    const r = this.ride.get(id) ?? { region: 0, shift: [[10, 19, 24, 8, 17, 22], [10, 19, 24, 8, 17, 22], [10, 19, 24, 8, 17, 22]], power: [2, 1] }
    if (set?.power) r.power = [...set.power]
    if (set?.region != null && set.region <= 2) r.region = set.region
    if (set?.shift) r.shift[r.region] = [...set.shift]
    this.ride.set(id, r)
    return { region: r.region, shift: r.shift[r.region], power: r.power }
  }

  stop(): void { if (this.timer) clearInterval(this.timer) }
}

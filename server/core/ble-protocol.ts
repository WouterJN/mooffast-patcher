import { createCipheriv, createDecipheriv } from 'node:crypto'
import { crc32 } from './bytes.ts'

const uuid = (short: number): string => `6acc${short.toString(16).padStart(4, '0')}-e631-4069-944d-b8ca7598ad50`

export const BLE = {
  uuid,
  service: uuid(0x5500),
  advertised: uuid(0x5540),
  challenge: uuid(0x5501),
  keyIndex: uuid(0x5502),
  powerLevel: uuid(0x5534),
  region: uuid(0x5535),
  shiftPoints: uuid(0x5537),
  fwMetadata: uuid(0x5511),
  fwBlock: uuid(0x5512),
  fwVersion: uuid(0x554a),
  motorVersion: uuid(0x554c),
  frameNumber: uuid(0x5552),
  playSound: uuid(0x5571),
  logMode: uuid(0x55c1),
  logSize: uuid(0x55c2),
  logBlock: uuid(0x55c3),

  chunk: 240,
  slowChunk: 15,

  aesECB(data: Uint8Array, key: Uint8Array, encrypt: boolean): Buffer | null {
    if (key.length !== 16 || data.length % 16 !== 0) return null
    const c = encrypt ? createCipheriv('aes-128-ecb', key, null) : createDecipheriv('aes-128-ecb', key, null)
    c.setAutoPadding(false)
    return Buffer.concat([c.update(data), c.final()])
  },

  authBlob(nonce: Uint8Array, userKey: Uint8Array): Buffer | null {
    return BLE.aesECB(Buffer.concat([Buffer.from(nonce.subarray(0, 2)), Buffer.alloc(14)]), userKey, true)
  },

  keyIndexValue(nonce: Uint8Array, userKey: Uint8Array, userKeyID: number): Buffer | null {
    const a = BLE.authBlob(nonce, userKey)
    return a ? Buffer.concat([a, Buffer.from([0, 0, 0, userKeyID & 0xff])]) : null
  },

  encryptWrite(nonce: Uint8Array, payload: Uint8Array, userKey: Uint8Array): Buffer | null {
    let buf = Buffer.concat([Buffer.from(nonce.subarray(0, 2)), Buffer.from(payload)])
    const pad = (16 - (buf.length % 16)) % 16
    buf = Buffer.concat([buf, Buffer.alloc(pad)])
    return BLE.aesECB(buf, userKey, true)
  },

  decryptRead(data: Uint8Array, userKey: Uint8Array): Buffer | null {
    return BLE.aesECB(data, userKey, false)
  },

  oadMetadata(pack: Uint8Array): Buffer {
    const d = Buffer.alloc(9)
    d.writeUInt32BE(pack.length >>> 0, 1)
    d.writeUInt32BE(crc32(pack), 5)
    return d
  },

  oadBlob(pack: Uint8Array, mkey: Uint8Array): Buffer | null {
    const pad = (16 - (pack.length % 16)) % 16
    return BLE.aesECB(Buffer.concat([Buffer.from(pack), Buffer.alloc(pad, 0xff)]), mkey, true)
  },
}

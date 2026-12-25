import { ecb } from '@noble/ciphers/aes.js'
import { sha256 } from '@noble/hashes/sha2.js'

export function createHash(_name: 'sha256') {
  const h = sha256.create()
  const out = {
    update(d: Uint8Array) { h.update(d); return out },
    digest: (_enc: 'hex'): string => Buffer.from(h.digest()).toString('hex'),
  }
  return out
}

function cipher(key: Uint8Array, encrypt: boolean) {
  const c = ecb(Uint8Array.from(key), { disablePadding: true })
  return {
    setAutoPadding(_on: false): void {},
    update: (d: Uint8Array): Buffer => {
      const data = Uint8Array.from(d)
      return Buffer.from(data.length === 0 ? data : encrypt ? c.encrypt(data) : c.decrypt(data))
    },
    final: (): Buffer => Buffer.alloc(0),
  }
}

export const createCipheriv = (_name: 'aes-128-ecb', key: Uint8Array, _iv: null) => cipher(key, true)
export const createDecipheriv = (_name: 'aes-128-ecb', key: Uint8Array, _iv: null) => cipher(key, false)

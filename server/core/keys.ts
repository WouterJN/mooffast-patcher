import { fromHex } from './bytes.ts'

export interface BikeKeys {
  userKey: string
  userKeyID: number
  mkey: string
  mac: string | null
}

export const BikeKeysKit = {
  isComplete(k: BikeKeys): boolean {
    return BikeKeysKit.hasUserKey(k) && BikeKeysKit.hasMkey(k)
  },

  hasUserKey(k: BikeKeys): boolean {
    return k.userKey.length === 32 && fromHex(k.userKey) !== null
  },

  hasMkey(k: BikeKeys): boolean {
    return k.mkey.length === 32 && fromHex(k.mkey) !== null
  },

  parse(dump: string, mac: string | null = null): BikeKeys | null {
    type Row = { slot: number; type: string; key: string; id: number; rights: number }
    const rows: Row[] = []
    for (const raw of dump.split(/\r\n|[\n\r\v\f\x85\u2028\u2029]/)) {
      const line = raw.replace(/^[\p{Zs}\t]+|[\p{Zs}\t]+$/gu, '')
      const m = /^Key 0x([0-9a-fA-F]+):\s+(\w[\w-]*)\s+([0-9a-fA-F]{32})\s+([0-9a-fA-F]{8})\s+([0-9a-fA-F]{8})\s+CRC\s+[0-9a-fA-F]{8}$/.exec(line)
      if (!m) continue
      rows.push({ slot: parseInt(m[1], 16) || 0, type: m[2].toUpperCase(), key: m[3].toLowerCase(), id: parseInt(m[4], 16) || 0, rights: parseInt(m[5], 16) || 0 })
    }
    const ukeys = rows.filter((r) => r.type === 'UKEY').sort((a, b) => a.slot - b.slot)
    const owner = ukeys.find((r) => r.id !== 0 && r.rights !== 0 && r.rights !== 0xffffffff) ?? ukeys.find((r) => r.id !== 0) ?? ukeys[0]
    if (!owner) return null
    const mk = rows.find((r) => r.slot === 0x7e && r.type === 'MKEY') ?? rows.find((r) => r.type === 'MKEY')
    if (!mk) return null
    const keys: BikeKeys = { userKey: owner.key, userKeyID: owner.id === 0 ? 1 : owner.id, mkey: mk.key, mac }
    return BikeKeysKit.isComplete(keys) ? keys : null
  },
}

export const ConsolePassword = {
  find(firmware: Uint8Array): string | null {
    const matched = (start: number, end: number): string | null => {
      if (end - start !== 40) return null
      const s = Buffer.from(firmware.subarray(start, end)).toString('latin1')
      const lower = /[a-z]/.test(s), upper = /[A-Z]/.test(s), digit = /[0-9]/.test(s)
      const symbol = [...s].some((c) => '!@#$%^&*()_+-=<>?.,:;/'.includes(c))
      return lower && upper && digit && symbol ? s : null
    }
    let start = 0
    for (let i = 0; i < firmware.length; i++) {
      const b = firmware[i]
      if (b > 0x20 && b < 0x7f) continue
      const m = matched(start, i)
      if (m) return m
      start = i + 1
    }
    return matched(start, firmware.length)
  },
}

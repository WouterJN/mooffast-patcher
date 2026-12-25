import type { BleChild } from '../../../server/ble-spawn.ts'
import { bleHost } from '../../../server/ble-host.ts'

export function spawnBle(onMessage: (m: any) => void): BleChild {
  const handle = bleHost((m) => queueMicrotask(() => onMessage(m)), 1)
  return { send: (m) => { void handle(m as any) }, kill: () => {} }
}

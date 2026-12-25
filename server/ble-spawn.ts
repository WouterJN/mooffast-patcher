import { fork } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export interface BleChild { send(m: object): void; kill(): void }

export function spawnBle(onMessage: (m: any) => void, onExit: (why: string) => void): BleChild {
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ble-worker.ts')
  const c = fork(file, [], { execArgv: ['--no-warnings'], stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
  let err = ''
  c.stderr?.on('data', (d) => { err = (err + d).slice(-400) })
  c.on('message', onMessage)
  c.on('exit', (code, sig) => onExit(process.platform === 'darwin' && (sig === 'SIGABRT' || /Bluetooth|usage description/i.test(err))
    ? 'Bluetooth permission is missing: allow Bluetooth for your terminal in System Settings → Privacy & Security'
    : `Bluetooth stopped (${sig ?? code})`))
  return { send: (m) => { c.send(m) }, kill: () => { c.kill() } }
}

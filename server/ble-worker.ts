import { bleHost } from './ble-host.ts'

const handle = bleHost((m) => { process.send?.(m) })
process.on('message', (m: any) => { void handle(m) })

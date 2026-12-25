import { clock } from '../../../server/core/async.ts'

const SOURCE = `const on = new Map()
onmessage = ({ data: [id, ms] }) => {
  if (ms === null) { clearTimeout(on.get(id)); on.delete(id) }
  else on.set(id, setTimeout(() => { on.delete(id); postMessage(id) }, ms))
}`

export function steadyTimers(): void {
  const w = new Worker(URL.createObjectURL(new Blob([SOURCE], { type: 'text/javascript' })))
  const waiting = new Map<number, () => void>()
  let next = 1
  w.onmessage = ({ data }) => { const f = waiting.get(data); waiting.delete(data); f?.() }
  clock.set = (f, ms) => { const id = next++; waiting.set(id, f); w.postMessage([id, ms]); return id }
  clock.clear = (id) => { if (waiting.delete(id)) w.postMessage([id, null]) }
}

export class CancellationError extends Error {
  constructor() { super('Cancelled') }
}

export class CancelScope {
  cancelled = false
  private listeners = new Set<() => void>()
  cancel(): void {
    if (this.cancelled) return
    this.cancelled = true
    for (const l of this.listeners) l()
    this.listeners.clear()
  }
  check(): void { if (this.cancelled) throw new CancellationError() }
  onCancel(f: () => void): () => void { this.listeners.add(f); return () => this.listeners.delete(f) }
}

export const clock = {
  set: (f: () => void, ms: number): unknown => setTimeout(f, ms),
  clear: (t: any): void => clearTimeout(t),
}

export function sleep(ms: number, scope?: CancelScope | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (scope?.cancelled) { reject(new CancellationError()); return }
    let off = (): void => {}
    const t = clock.set(() => { off(); resolve() }, Math.max(0, ms))
    if (scope) off = scope.onCancel(() => { clock.clear(t); reject(new CancellationError()) })
  })
}

export async function attempt<T>(p: Promise<T> | (() => Promise<T>)): Promise<T | null> {
  try { return await (typeof p === 'function' ? p() : p) } catch { return null }
}

export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e))

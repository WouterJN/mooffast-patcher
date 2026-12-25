import initSqlJs from 'sql.js'
import { load, save } from './idb.ts'

const SAVE_MS = 500

let SQL: any
let bytes: Uint8Array | null = null

export async function prepareDatabase(key: string, wasm: string): Promise<void> {
  const [sql, saved] = await Promise.all([initSqlJs({ locateFile: () => wasm }), load(key)])
  SQL = sql; bytes = saved
}

export class DatabaseSync {
  private readonly db: any
  private readonly key: string
  private timer: ReturnType<typeof setTimeout> | null = null
  private writing: Promise<void> = Promise.resolve()

  constructor(key: string) {
    this.key = key
    this.db = bytes ? new SQL.Database(bytes) : new SQL.Database()
    bytes = null
    addEventListener('pagehide', () => this.flush())
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.flush() })
  }

  exec(sql: string): void { this.db.exec(sql); this.dirty() }

  prepare(sql: string) {
    const query = <T>(args: unknown[], f: (st: any) => T): T => {
      const st = this.db.prepare(sql)
      try { st.bind(args); return f(st) } finally { st.free() }
    }
    return {
      all: (...args: unknown[]): any[] => query(args, (st) => { const out: any[] = []; while (st.step()) out.push(st.getAsObject()); return out }),
      get: (...args: unknown[]): any => query(args, (st) => (st.step() ? st.getAsObject() : undefined)),
      run: (...args: unknown[]): { changes: number; lastInsertRowid: number } => {
        query(args, (st) => { st.step() })
        const changes = this.db.getRowsModified()
        if (changes) this.dirty()
        return { changes, lastInsertRowid: this.db.exec('SELECT last_insert_rowid()')[0].values[0][0] }
      },
    }
  }

  private dirty(): void { this.timer ??= setTimeout(() => this.flush(), SAVE_MS) }

  flush(): void {
    if (!this.timer) return
    clearTimeout(this.timer); this.timer = null
    const d: Uint8Array = this.db.export()
    this.db.exec('PRAGMA foreign_keys = ON')
    this.writing = this.writing.then(() => save(this.key, d)).catch(console.warn)
  }
}

let opening: Promise<IDBDatabase> | null = null

function open(): Promise<IDBDatabase> {
  return opening ??= new Promise((resolve, reject) => {
    const r = indexedDB.open('mooffast', 1)
    r.onupgradeneeded = () => { r.result.createObjectStore('files') }
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

export async function load(key: string): Promise<Uint8Array | null> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const r = db.transaction('files').objectStore('files').get(key)
    r.onsuccess = () => resolve(r.result ?? null)
    r.onerror = () => reject(r.error)
  })
}

export async function save(key: string, data: Uint8Array): Promise<void> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('files', 'readwrite')
    tx.objectStore('files').put(data, key)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

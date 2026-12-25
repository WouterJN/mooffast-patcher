import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { STOCK, stockDir } from '../server/core/paths.ts'
import { fetchStock, missingStock } from '../server/core/stock.ts'

const names = Object.values(STOCK).map((s) => s.pack)

test('stock firmware: downloads what is missing or damaged, keeps nothing with a wrong checksum', async () => {
  assert.deepEqual(await fetchStock(), [])
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stock-'))
  let damaged = true
  const asked: string[] = []
  const server = http.createServer((req, res) => {
    const name = path.basename(req.url ?? '')
    asked.push(name)
    const d = fs.readFileSync(path.join(stockDir, name))
    if (damaged && name === names[0]) d[100] ^= 1
    res.end(d)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  try {
    assert.deepEqual(missingStock(dir), names)
    assert.deepEqual(await fetchStock(url, dir), [names[0]])
    assert.deepEqual(fs.readdirSync(dir).sort(), names.slice(1).sort())
    damaged = false
    fs.writeFileSync(path.join(dir, names[1]), 'damaged')
    asked.length = 0
    assert.deepEqual(await fetchStock(url, dir), [])
    assert.deepEqual(asked.sort(), names.slice(0, 2).sort())
  } finally { server.close() }
  fs.rmSync(path.join(dir, names[2]))
  assert.deepEqual(await fetchStock(url, dir), [names[2]])
  fs.rmSync(dir, { recursive: true })
})

import assert from 'node:assert/strict'
import * as node from 'node:crypto'
import { test } from 'node:test'
import * as browser from '../web/src/browser/crypto.ts'

test('the browser crypto gives the same results as node', () => {
  const key = node.randomBytes(16)
  for (const size of [0, 16, 240, 4096]) {
    const data = node.randomBytes(size)
    assert.equal(browser.createHash('sha256').update(data).digest('hex'), node.createHash('sha256').update(data).digest('hex'))
    const c = node.createCipheriv('aes-128-ecb', key, null)
    c.setAutoPadding(false)
    const want = Buffer.concat([c.update(data), c.final()])
    assert.deepEqual(browser.createCipheriv('aes-128-ecb', key, null).update(data), want)
    assert.deepEqual(browser.createDecipheriv('aes-128-ecb', key, null).update(want), data)
  }
})

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { Store } from '../server/db.ts'

test('the terms are accepted once and stay accepted', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mooffast-'))
  const file = path.join(dir, 'x.db')
  const a = new Store(file)
  assert.equal(a.termsAccepted(), false)
  a.acceptTerms(); a.acceptTerms()
  assert.equal(new Store(file).termsAccepted(), true)
  fs.rmSync(dir, { recursive: true })
})

import { execFileSync, execSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const at = (...p) => path.join(root, ...p)
const age = (p) => (fs.existsSync(p) ? fs.statSync(p).mtimeMs : 0)
const newest = (p) => (fs.statSync(p).isDirectory() ? Math.max(...fs.readdirSync(p).map((f) => newest(path.join(p, f)))) : age(p))

const [major, minor] = process.versions.node.split('.').map(Number)
if (major < 22 || (major === 22 && minor < 18)) {
  console.error(`Node.js ${process.versions.node} is too old; Mooffast Patch needs 22.18 or newer: https://nodejs.org`)
  process.exit(1)
}

try {
  if (age(at('package.json')) > age(at('node_modules'))) {
    console.log('· installing dependencies (first start only)')
    execSync('npm install --no-audit --no-fund --loglevel=error', { cwd: root, stdio: 'inherit' })
    fs.utimesSync(at('node_modules'), new Date(), new Date())
  }
  if (Math.max(newest(at('web', 'src')), age(at('web', 'index.html'))) > age(at('web', 'dist', 'index.html'))) {
    console.log('· building the interface')
    execFileSync(process.execPath, [at('node_modules', 'vite', 'bin', 'vite.js'), 'build', '--logLevel', 'error'], { cwd: root, stdio: 'inherit' })
  }
} catch {
  console.error('Setup failed, see the messages above.')
  process.exit(1)
}

await import('../server/main.ts')

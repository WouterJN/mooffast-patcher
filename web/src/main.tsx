import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { setBackend } from './api.ts'
import { Notice } from './Notice.tsx'
import './styles.css'

const root = createRoot(document.getElementById('root')!)
try {
  if (import.meta.env.MODE === 'web') {
    root.render(<Notice kind="loading" />)
    const { boot } = await import('./browser/boot.ts')
    setBackend(await boot(() => root.render(<Notice kind="other-tab" />)))
  }
  root.render(<StrictMode><App /></StrictMode>)
} catch (e) {
  console.error(e)
  root.render(<Notice kind="failed" />)
}

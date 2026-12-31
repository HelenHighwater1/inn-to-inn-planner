import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { requestedTrek } from './lib/share'
import { loadTrekData } from './lib/treks'

// fetch only the trek being opened, then load the app, whose store reads it
await loadTrekData(requestedTrek())
const { default: App } = await import('./App.tsx')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

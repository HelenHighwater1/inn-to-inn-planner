import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { startupRequest } from './lib/share'
import { loadTrekData, TREKS } from './lib/treks'

const root = createRoot(document.getElementById('root')!)

// fetch only the trek being opened, then load the app, whose store reads it;
// if either download fails (e.g. offline), offer a retry instead of a blank page
async function start() {
  const { trek } = startupRequest()
  try {
    await loadTrekData(trek)
    const { default: App } = await import('./App.tsx')
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    )
  } catch {
    root.render(
      <div className="startup-error" role="alert">
        <p>Couldn't load the {TREKS[trek].name}. Check your connection and try again.</p>
        <button onClick={start}>Try again</button>
      </div>,
    )
  }
}

start()

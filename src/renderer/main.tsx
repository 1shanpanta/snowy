import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// First, so a component's own rules win over the shared ones.
import './colors.css'
import './styles.css'
import App from './App'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)

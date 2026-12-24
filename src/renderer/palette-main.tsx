import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { DEFAULT_LOOK, paletteOf } from '../shared/look'
import type { PaletteData } from '../shared/palette'
import './colors.css'
import Palette from './Palette'
import './palette.css'

function readData(): PaletteData {
  try {
    return JSON.parse(new URLSearchParams(location.search).get('data') ?? '') as PaletteData
  } catch {
    return { tabs: [], available: [], colors: paletteOf(DEFAULT_LOOK) }
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Palette data={readData()} />
  </StrictMode>
)

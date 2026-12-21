/// <reference types="vite/client" />
import type { PaletteApi } from '../shared/palette'
import type { OverlayApi, PromptApi, SnowyApi } from '../shared/types'

declare global {
  interface Window {
    snowy: SnowyApi
    snowyPrompt: PromptApi
    snowyOverlay: OverlayApi
    snowyPalette: PaletteApi
  }
}

/// <reference types="vite/client" />
import type { PaletteApi } from '../shared/palette'
import type { RecorderApi } from '../shared/recording'
import type { OverlayApi, PromptApi, SnowyApi } from '../shared/types'

declare global {
  interface Window {
    snowy: SnowyApi
    snowyRecorder: RecorderApi
    snowyPrompt: PromptApi
    snowyOverlay: OverlayApi
    snowyPalette: PaletteApi
  }
}

/// <reference types="vite/client" />
import type { DevicesApi } from '../shared/devices'
import type { PaletteApi } from '../shared/palette'
import type { RecorderApi } from '../shared/recording'
import type { SuggestionsApi } from '../shared/suggestions'
import type { OverlayApi, PromptApi, SnowyApi } from '../shared/types'

declare global {
  interface Window {
    snowy: SnowyApi
    snowyRecorder: RecorderApi
    snowyDevices: DevicesApi
    snowyPrompt: PromptApi
    snowyOverlay: OverlayApi
    snowyPalette: PaletteApi
    snowySuggestions: SuggestionsApi
  }
}

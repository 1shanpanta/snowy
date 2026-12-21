/// <reference types="vite/client" />
import type { PromptApi, SnowyApi } from '../shared/types'

declare global {
  interface Window {
    snowy: SnowyApi
    snowyPrompt: PromptApi
  }
}

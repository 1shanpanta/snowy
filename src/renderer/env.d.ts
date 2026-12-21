/// <reference types="vite/client" />
import type { SnowyApi } from '../shared/types'

declare global {
  interface Window {
    snowy: SnowyApi
  }
}

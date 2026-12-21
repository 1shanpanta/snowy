import { defineConfig } from 'astro/config'

export default defineConfig({
  // Static output. Every page works from a plain file server.
  output: 'static',
  build: { inlineStylesheets: 'auto' }
})

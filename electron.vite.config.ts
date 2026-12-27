import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    build: {
      rollupOptions: { input: { index: 'src/main/index.ts', snowy: 'src/cli/index.ts' } }
    }
  },
  preload: {
    build: {
      rollupOptions: {
        input: {
          index: 'src/preload/index.ts',
          prompt: 'src/preload/prompt.ts',
          overlay: 'src/preload/overlay.ts',
          palette: 'src/preload/palette.ts',
          suggestions: 'src/preload/suggestions.ts',
          'agent-page': 'src/preload/agent-page.ts',
          recorder: 'src/preload/recorder.ts',
          'link-status': 'src/preload/link-status.ts'
        }
      }
    }
  },
  renderer: {
    plugins: [react()],
    build: {
      // electron-vite leaves this off. Every window and card parses this code when it opens.
      minify: true,
      rollupOptions: {
        input: {
          index: 'src/renderer/index.html',
          prompt: 'src/renderer/prompt.html',
          overlay: 'src/renderer/overlay.html',
          palette: 'src/renderer/palette.html',
          suggestions: 'src/renderer/suggestions.html',
          video: 'src/renderer/video.html',
          recorder: 'src/renderer/recorder.html',
          'link-status': 'src/renderer/link-status.html'
        }
      }
    }
  }
})

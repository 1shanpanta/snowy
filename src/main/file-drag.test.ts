import { readFileSync, realpathSync } from 'node:fs'
import { matchesGlob, relative, resolve } from 'node:path'
import { expect, it, vi } from 'vitest'

const fake = vi.hoisted(() => ({
  drag: undefined as unknown as (event: unknown, path: string) => void,
  icons: [] as string[]
}))
vi.mock('electron', () => ({
  app: { getAppPath: () => process.cwd() },
  ipcMain: { on: (_channel: string, listener: typeof fake.drag) => (fake.drag = listener) },
  nativeImage: {
    createFromPath: (path: string) => {
      fake.icons.push(path)
      return { resize: () => ({ isEmpty: () => false }) }
    }
  }
}))

import { wireFileDrag } from './file-drag'

it('packages the icon that a file drag loads from the app folder', () => {
  const root = realpathSync('.')
  wireFileDrag({ fromChrome: () => true, roots: () => [root] })
  fake.drag({ sender: { startDrag: () => undefined } }, resolve('package.json'))

  const icon = relative(process.cwd(), fake.icons[0] ?? '')
  const lines = readFileSync('electron-builder.yml', 'utf8').split('\n')
  const patterns: string[] = []
  for (const line of lines.slice(lines.indexOf('files:') + 1)) {
    if (!line.startsWith('  ')) break
    if (line.startsWith('  - ')) patterns.push(line.slice(4))
  }
  expect(readFileSync(icon).length).toBeGreaterThan(0)
  expect(patterns.some((pattern) => matchesGlob(icon, pattern)), `${icon} in ${patterns.join(', ')}`).toBe(true)
})

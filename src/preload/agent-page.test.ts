import { expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ contextBridge: { executeInMainWorld: ({ func }: { func: () => void }) => func() } }))

it('turns off print in the page and in a frame the page makes, and leaves a frame of another site alone', async () => {
  const printed = vi.fn()
  class Frame {
    constructor(readonly inside: object) {}
    get contentWindow() {
      return this.inside as { print(): void }
    }
  }
  const page = { print: printed }
  vi.stubGlobal('window', page)
  vi.stubGlobal('HTMLIFrameElement', Frame)
  await import('./agent-page')
  page.print()
  new Frame({ print: printed }).contentWindow.print()
  expect(printed).not.toHaveBeenCalled()
  // A window of another site throws on every write.
  const other = Object.freeze({ closed: false })
  expect(new Frame(other).contentWindow).toBe(other)
})

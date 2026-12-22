import { describe, expect, it, vi } from 'vitest'
import { clickRef, readOutline, screenshotPage, typeRef } from './cdp'
import { FakePage } from './test-kit'

const type = (page: FakePage, ref: number, text: string) => typeRef(page.wc, ref, text, false, 'bot', async () => undefined)

describe('typeRef', () => {
  it('types nothing when the target takes no focus, not even into the focused field', async () => {
    const page = new FakePage()
    const other = page.add(8)
    other.text = 'keep me'
    other.focus()
    page.fields.get(7)!.disabled = true
    expect(await type(page, 7, 'text for field 7')).toBe(false)
    expect(other.text).toBe('keep me')
  })

  it('replaces the text of a contenteditable box', async () => {
    const page = new FakePage()
    const field = page.add(9)
    Object.assign(field, { isContentEditable: true, select: undefined, text: 'old text' })
    expect(await type(page, 9, 'new text')).toBe(true)
    expect(field.text).toBe('new text')
  })
})

describe('clickRef', () => {
  const click = (page: FakePage) => clickRef(page.wc, 7, 'bot', async () => undefined)

  it('presses nothing when something covers the element, and names the cover', async () => {
    const page = new FakePage()
    page.cover = { localName: 'div', innerText: 'Accept all cookies', getAttribute: () => null }
    await expect(click(page)).rejects.toThrow('div "Accept all cookies"')
    expect(page.writes).toEqual([])
  })

  it.each([
    ['an icon inside it', (page: FakePage) => ({ parentNode: page.fields.get(7) })],
    ['its label', (page: FakePage) => ({ parentNode: { control: page.fields.get(7) } })]
  ])('presses when the point holds %s', async (_what, hit) => {
    const page = new FakePage()
    page.cover = hit(page)
    await click(page)
    expect(page.writes).toHaveLength(1)
  })
})

describe('screenshotPage', () => {
  it('shows the part of a scrolled page that is on screen', async () => {
    const page = new FakePage()
    page.scrollY = 4000
    await screenshotPage(page.wc, () => () => undefined)
    const shot = page.calls.find((call) => call.method === 'Page.captureScreenshot')
    expect(shot?.params?.['clip']).toMatchObject({ x: 0, y: 4000 })
  })

  it('gives a picture of the reported size on a retina screen', async () => {
    const page = new FakePage()
    page.screenScale = 2
    await screenshotPage(page.wc, () => () => undefined)
    const shot = page.calls.find((call) => call.method === 'Page.captureScreenshot')
    expect(shot?.params?.['clip']).toMatchObject({ scale: 0.5 })
  })

  it('keeps the window drawing only while it takes the picture', async () => {
    const page = new FakePage()
    const stop = vi.fn()
    await screenshotPage(page.wc, () => {
      expect(page.calls.some((call) => call.method === 'Page.captureScreenshot')).toBe(false)
      return stop
    })
    expect(stop).toHaveBeenCalledOnce()
  })

  it('gives up on a picture that never comes, and frees the tab for the next call', async () => {
    vi.useFakeTimers()
    const page = new FakePage()
    const send = page.debugger.sendCommand
    page.debugger.sendCommand = (method, params) =>
      method === 'Page.captureScreenshot' ? new Promise(() => undefined) : send(method, params)
    const stop = vi.fn()
    const shot = expect(screenshotPage(page.wc, () => stop)).rejects.toThrow('gave no picture')
    const next = readOutline(page.wc)
    await vi.advanceTimersByTimeAsync(10_000)
    await shot
    expect(stop).toHaveBeenCalledOnce()
    expect((await next).entries).toHaveLength(1)
    vi.useRealTimers()
  })
})

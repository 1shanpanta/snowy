import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clickRef, readOutline, screenshotPage, typeRef } from './cdp'
import { FakePage } from './test-kit'

/** A white picture of the fake viewport. It keeps what was painted on it. */
const picture = vi.hoisted(() => ({ decoded: 0, painted: Buffer.alloc(0) as Buffer }))
vi.mock('electron', () => ({
  nativeImage: {
    createFromBuffer: () => {
      picture.decoded++
      return { getSize: () => ({ width: 1280, height: 800 }), toBitmap: () => Buffer.alloc(1280 * 800 * 4, 255) }
    },
    createFromBitmap: (bitmap: Buffer) => {
      picture.painted = bitmap
      return { toJPEG: () => Buffer.from('painted') }
    }
  }
}))
const isBlack = (x: number, y: number) => picture.painted[(y * 1280 + x) * 4] === 0

const still = () => () => undefined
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
    await screenshotPage(page.wc, still)
    const shot = page.calls.find((call) => call.method === 'Page.captureScreenshot')
    expect(shot?.params?.['clip']).toMatchObject({ x: 0, y: 4000 })
  })

  it('counts the zoom of the tab in the clip, which the metrics do not', async () => {
    const page = new FakePage()
    page.scrollY = 100
    page.getZoomFactor = () => 1.5
    page.screenScale = 1.5
    await screenshotPage(page.wc, still)
    const shot = page.calls.find((call) => call.method === 'Page.captureScreenshot')
    expect(shot?.params?.['clip']).toMatchObject({ y: 150, width: 1920, scale: 1 / 1.5 })
  })

  it('gives a picture of the reported size on a retina screen', async () => {
    const page = new FakePage()
    page.screenScale = 2
    await screenshotPage(page.wc, still)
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

describe('secret fields', () => {
  beforeEach(() => void (picture.decoded = 0))

  it('gives [filled] as the value of a filled one, and none for an empty one', async () => {
    const page = new FakePage()
    page.fields.get(7)!.text = '4111111111111111'
    page.add(8)
    page.add(9).text = 'plain'
    page.secretRefs = [7, 8]
    const { entries } = await readOutline(page.wc)
    expect(entries.map((entry) => entry.value)).toEqual(['[filled]', undefined, 'plain'])
  })

  it('paints them black, in a frame of another site too', async () => {
    const page = new FakePage()
    page.boxes = { '': [[10.5, 20, 30, 10]], child: [[5, 5, 10, 10]] }
    page.otherSite = { sessionId: 'child', targetInfo: { type: 'iframe', targetId: 'frame' } }
    expect((await screenshotPage(page.wc, still)).image).toBe(Buffer.from('painted').toString('base64'))
    expect([isBlack(10, 20), isBlack(40, 29), isBlack(41, 20), isBlack(10, 30)]).toEqual([true, true, false, false])
    expect([isBlack(105, 205), isBlack(5, 5)]).toEqual([true, false])
  })

  it('leaves the picture as it is when there is none', async () => {
    expect((await screenshotPage(new FakePage().wc, still)).image).toBe('AAAA')
    expect(picture.decoded).toBe(0)
  })

  it('takes no picture of a page where one keeps moving', async () => {
    const page = new FakePage()
    let y = 0
    Object.defineProperty(page.boxes, '', { get: () => [[0, y++, 10, 10]] })
    await expect(screenshotPage(page.wc, still)).rejects.toThrow('keeps moving')
    expect(page.calls.filter((call) => call.method === 'Page.captureScreenshot')).toHaveLength(3)
  })
})

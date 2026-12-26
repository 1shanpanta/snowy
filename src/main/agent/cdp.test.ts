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

describe('a page that answers no command', () => {
  it('fails the call, detaches, and frees the tab for the next one', async () => {
    vi.useFakeTimers()
    const page = new FakePage()
    const send = page.debugger.sendCommand
    let hung = true
    page.debugger.sendCommand = (method, params) => (hung ? new Promise(() => undefined) : send(method, params))
    const detach = vi.spyOn(page.debugger, 'detach')
    const first = expect(readOutline(page.wc)).rejects.toThrow('does not answer')
    const next = readOutline(page.wc)
    await vi.advanceTimersByTimeAsync(29_000)
    expect(detach).not.toHaveBeenCalled()
    hung = false
    await vi.advanceTimersByTimeAsync(1_000)
    await first
    expect((await next).entries).toHaveLength(1)
    expect(detach).toHaveBeenCalledTimes(2)
    vi.useRealTimers()
  })
})

describe('input that opens a box in the page', () => {
  /** The release of a click answers only after `ms`, as when its handler shows confirm(). */
  function boxFor(ms: number) {
    const page = new FakePage()
    const send = page.debugger.sendCommand
    page.debugger.sendCommand = async (method, params) => {
      const out = await send(method, params)
      if (params?.['type'] === 'mouseReleased') await new Promise((resolve) => setTimeout(resolve, ms))
      return out
    }
    return page
  }
  const click = (page: FakePage) =>
    clickRef(page.wc, 7, 'bot', async () => undefined).then(
      () => 'clicked',
      (error: Error) => error.message
    )

  it('waits for a user who answers late', async () => {
    vi.useFakeTimers()
    const done = click(boxFor(4 * 60_000))
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    expect(await done).toBe('clicked')
    vi.useRealTimers()
  })

  it('gives up after a long while, and says to read the page before a second try', async () => {
    vi.useFakeTimers()
    const done = click(boxFor(60 * 60_000))
    await vi.advanceTimersByTimeAsync(6 * 60_000)
    expect(await done).toMatch(/may already have happened.*Read the page/)
    vi.useRealTimers()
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

  it('turns off the element picker of open tools before the pointer moves', async () => {
    const page = new FakePage()
    const before: string[][] = []
    page.devToolsWebContents = {
      executeJavaScript: async (script) => {
        expect(script).toContain('elements.toggle-element-search')
        before.push(page.calls.map((call) => String(call.params?.['type'])))
      }
    }
    await click(page)
    expect(before).toHaveLength(1)
    expect(before[0]).not.toContain('mouseMoved')
    expect(page.writes).toHaveLength(1)
  })

  it('presses nothing, and says why, when the picker cannot be checked', async () => {
    const page = new FakePage()
    page.devToolsWebContents = { executeJavaScript: () => Promise.reject(new Error('no such action')) }
    await expect(click(page)).rejects.toThrow('could not check its element picker')
    expect(page.writes).toEqual([])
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

const box = (x: number, y: number, width: number, height: number) => [x, y, x + width, y, x + width, y + height, x, y + height]
const shoot = (page: FakePage, target: object = { node: 7 }, confirm = async () => undefined) =>
  screenshotPage(page.wc, still, { ...(target as { node: number }), confirm })
const clipOf = (page: FakePage) => page.calls.find((call) => call.method === 'Page.captureScreenshot')?.params?.['clip']
const hidden = 'That element is not visible, so there is no picture of it.'

describe('a picture of one element', () => {
  it.each([
    ['a ref', { node: 7 }],
    ['a selector', { selector: '#field' }]
  ])('clips to the box of %s', async (_what, target) => {
    const page = new FakePage()
    page.quads = [box(100.5, 50, 200, 40)]
    expect(await shoot(page, target)).toEqual({ image: 'AAAA', width: 201, height: 40 })
    expect(clipOf(page)).toMatchObject({ x: 100, y: 50, width: 201, height: 40 })
    expect(page.calls.find((call) => call.method === 'DOM.getContentQuads')?.params).toEqual({ backendNodeId: 7 })
  })

  it('counts the scroll and the zoom of the page', async () => {
    const page = new FakePage()
    page.scrollY = 1000
    page.getZoomFactor = () => 1.5
    page.screenScale = 1.5
    page.quads = [box(10, 20, 30, 40)]
    await shoot(page)
    expect(clipOf(page)).toMatchObject({ x: 15, y: 1530, width: 45, height: 60, scale: 1 / 1.5 })
  })

  it('takes the box around all lines of an inline element', async () => {
    const page = new FakePage()
    page.quads = [box(300, 10, 100, 20), box(10, 30, 390, 20), box(10, 50, 50, 20)]
    await shoot(page)
    expect(clipOf(page)).toMatchObject({ x: 10, y: 10, width: 390, height: 60 })
  })

  it('cuts to the window, and says so', async () => {
    const page = new FakePage()
    page.quads = [box(-20, 700, 100, 300)]
    expect(await shoot(page)).toMatchObject({ width: 80, height: 100, cut: true })
    expect(clipOf(page)).toMatchObject({ x: 0, y: 700 })
  })

  it.each([
    ['has no box', { node: 7 }, []],
    ['is off screen', { node: 7 }, [box(0, 900, 10, 10)]],
    ['does not exist', { selector: '#none' }, [box(0, 0, 10, 10)]]
  ])('gives the same error when the element %s', async (_what, target, quads) => {
    const page = new FakePage()
    page.quads = quads
    await expect(shoot(page, target)).rejects.toThrow(hidden)
    expect(clipOf(page)).toBeUndefined()
  })

  it('gives that error for a selector the browser refuses', async () => {
    const page = new FakePage()
    const send = page.debugger.sendCommand
    page.debugger.sendCommand = async (method, params) => {
      if (method === 'DOM.querySelector') throw new Error('DOM Error while querying')
      return send(method, params)
    }
    await expect(shoot(page, { selector: '#' })).rejects.toThrow(hidden)
  })

  it('tells only that the page changed when the confirm fails, also with no match', async () => {
    let calls = 0
    const confirm = async () => {
      if (++calls > 1) throw new Error('The page changed')
      return undefined
    }
    await expect(shoot(new FakePage(), { selector: '#none' }, confirm)).rejects.toThrow('page changed')
  })

  it('draws before the scroll, and stops after an error', async () => {
    const page = new FakePage()
    page.quads = []
    const stop = vi.fn()
    const scrolled = () => page.calls.some((call) => call.method === 'Runtime.callFunctionOn')
    const keepDrawing = () => {
      expect(scrolled()).toBe(false)
      return stop
    }
    await expect(screenshotPage(page.wc, keepDrawing, { node: 7, confirm: async () => undefined })).rejects.toThrow(hidden)
    expect(scrolled()).toBe(true)
    expect(stop).toHaveBeenCalledOnce()
  })

  it('paints a secret field black where it is inside the element', async () => {
    const page = new FakePage()
    page.quads = [box(100, 200, 640, 400)]
    page.boxes = { '': [[110, 210, 20, 10]] }
    await shoot(page)
    // The fake picture is 1280x800, twice the area.
    expect([isBlack(20, 20), isBlack(59, 39), isBlack(19, 20), isBlack(60, 20)]).toEqual([true, true, false, false])
  })

  it('takes the picture again when the element moved', async () => {
    const page = new FakePage()
    page.boxes = { '': [[0, 0, 5, 5]] }
    let reads = 0
    Object.defineProperty(page, 'quads', { get: () => [box(0, reads++ ? 20 : 10, 10, 10)] })
    await shoot(page)
    expect(page.calls.filter((call) => call.method === 'Page.captureScreenshot')).toHaveLength(2)
  })
})

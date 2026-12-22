import { describe, expect, it } from 'vitest'
import { screenshotPage, typeRef } from './cdp'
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
    Object.assign(field, { isContentEditable: true, localName: 'div', select: undefined, text: 'old text' })
    expect(await type(page, 9, 'new text')).toBe(true)
    expect(field.text).toBe('new text')
  })
})

describe('screenshotPage', () => {
  it('shows the part of a scrolled page that is on screen', async () => {
    const page = new FakePage()
    page.scrollY = 4000
    await screenshotPage(page.wc)
    const shot = page.calls.find((call) => call.method === 'Page.captureScreenshot')
    expect(shot?.params?.['clip']).toMatchObject({ x: 0, y: 4000 })
  })

  it('gives a picture of the reported size on a retina screen', async () => {
    const page = new FakePage()
    page.screenScale = 2
    await screenshotPage(page.wc)
    const shot = page.calls.find((call) => call.method === 'Page.captureScreenshot')
    expect(shot?.params?.['clip']).toMatchObject({ scale: 0.5 })
  })
})

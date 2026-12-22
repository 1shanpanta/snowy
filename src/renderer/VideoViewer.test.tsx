import { describe, expect, it } from 'vitest'
import { byClass, event, findAll, mount, propsOf } from './test-dom'
import VideoViewer from './VideoViewer'

describe('VideoViewer', () => {
  it('shows the length of the video that loaded when the other one cannot play', async () => {
    const page = await mount(<VideoViewer sources={['file:///a.webm', 'file:///b.mov']} />)
    const [a, b] = findAll(page.container, (n) => n.nodeName === 'VIDEO') as unknown as { duration: number }[]
    a!.duration = 12
    b!.duration = NaN
    await page.act(() => propsOf(b).onError(event()))
    await page.act(() => propsOf(a).onLoadedMetadata(event()))
    expect(byClass(page.container, 'clock')[0]!.textContent).toBe('0:00.000 / 0:12.000')
  })

  it('gives the sound to the second video when the first cannot play', async () => {
    const page = await mount(<VideoViewer sources={['file:///a.mov', 'file:///b.mp4']} />)
    const [a, b] = findAll(page.container, (n) => n.nodeName === 'VIDEO')
    expect(propsOf(b!).muted).toBe(true)
    await page.act(() => propsOf(a!).onError(event()))
    expect(propsOf(b!).muted).toBe(false)
  })
})

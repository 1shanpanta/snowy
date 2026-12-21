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
})

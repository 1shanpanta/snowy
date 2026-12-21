import { describe, expect, it } from 'vitest'
import { splitImage } from './image'

describe('splitImage', () => {
  it('takes the image off an object result', () => {
    expect(splitImage({ url: 'https://a.test/', image: 'QUJD', width: 10 })).toEqual({
      rest: { url: 'https://a.test/', width: 10 },
      image: 'QUJD'
    })
  })

  it('leaves a result without an image untouched', () => {
    const result = { url: 'https://a.test/' }
    expect(splitImage(result)).toEqual({ rest: result, image: null })
  })

  it('leaves a list as a list', () => {
    expect(splitImage([{ id: 'a' }])).toEqual({ rest: [{ id: 'a' }], image: null })
  })

  it('ignores an image field that is not text', () => {
    expect(splitImage({ image: 5 })).toEqual({ rest: { image: 5 }, image: null })
  })
})

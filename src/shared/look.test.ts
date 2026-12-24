import { describe, expect, it } from 'vitest'
import { DEFAULT_LOOK, paletteFrom, paletteOf, parseLook, SCHEMES, WALLPAPERS, type Palette } from './look'

/** WCAG contrast of two `#rrggbb` colors. */
function contrast(a: string, b: string): number {
  const light = (hex: string) =>
    [1, 3, 5]
      .map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i]!, 0)
  const [x, y] = [light(a), light(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** Pixels as the system gives them: blue, green, red, alpha. */
const picture = (...parts: [count: number, r: number, g: number, b: number][]) =>
  Uint8Array.from(parts.flatMap(([count, r, g, b]) => Array.from({ length: count }, () => [b, g, r, 255]).flat()))

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as [number, number, number]

describe('parseLook', () => {
  it('keeps a known wallpaper and scheme', () => {
    expect(parseLook({ wallpaper: 'dunes', colors: 'nord' })).toEqual({ wallpaper: 'dunes', colors: 'nord', own: null })
    expect(parseLook({ wallpaper: 'glass', colors: 'auto' }).wallpaper).toBe('glass')
  })

  it.each([null, 'aurora', [], { wallpaper: 'constructor', colors: 'toString' }, { wallpaper: 3 }])('gives the default for %j', (value) => {
    expect(parseLook(value)).toEqual(DEFAULT_LOOK)
  })

  it('takes the picture of the user only with a palette of plain colors', () => {
    const palette = { base: '#101010', text: '#ffffff', accent: '#ff0000', second: '#00ff00' }
    expect(parseLook({ wallpaper: 'own', own: { id: 1, palette } }).wallpaper).toBe('own')
    expect(parseLook({ wallpaper: 'own' }).wallpaper).toBe('aurora')
    const bad = { ...palette, base: 'url(https://example.com)' }
    expect(parseLook({ wallpaper: 'own', own: { id: 1, palette: bad } })).toEqual(DEFAULT_LOOK)
  })
})

describe('paletteOf', () => {
  it('takes the scheme over the wallpaper, and the wallpaper on auto', () => {
    expect(paletteOf({ ...DEFAULT_LOOK, colors: 'gruvbox' })).toBe(SCHEMES.gruvbox.palette)
    expect(paletteOf({ ...DEFAULT_LOOK, wallpaper: 'silk' })).toBe(WALLPAPERS.silk.palette)
  })
})

describe('paletteFrom', () => {
  it('takes the accent from the strongest hue, not from the gray around it', () => {
    const [r, g, b] = channels(paletteFrom(picture([900, 120, 120, 120], [100, 20, 60, 230])).accent)
    expect(b).toBeGreaterThan(r)
    expect(b).toBeGreaterThan(g)
  })

  it('takes the second color from the other hue', () => {
    const [r, , b] = channels(paletteFrom(picture([600, 20, 60, 230], [400, 230, 60, 20])).second)
    expect(r).toBeGreaterThan(b)
  })

  it('gives gray for a picture with no color', () => {
    expect(paletteFrom(picture([100, 80, 80, 80]))).toEqual(WALLPAPERS.contour.palette)
  })
})

describe('contrast', () => {
  const palettes: [string, Palette][] = [
    ...Object.entries({ ...WALLPAPERS, ...SCHEMES }).map(([name, { palette }]): [string, Palette] => [name, palette]),
    ['a yellow picture', paletteFrom(picture([10, 250, 240, 10]))],
    ['a blue picture', paletteFrom(picture([10, 10, 10, 250]))]
  ]
  it.each(palettes)('%s is readable', (_name, { base, text, accent }) => {
    expect(contrast(text, base)).toBeGreaterThan(7)
    expect(contrast(accent, base)).toBeGreaterThan(4.5)
  })
})

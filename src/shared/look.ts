/** `base` tints the panels, `accent` marks what is on, and `second` ends the border of the page. Each is `#rrggbb`. */
export type Palette = { base: string; text: string; accent: string; second: string }

/** The pictures that come with snowy. Each has the palette of the Auto colors. */
export const WALLPAPERS = {
  aurora: { name: 'Aurora', palette: { base: '#0a1622', text: '#e4f3f5', accent: '#6fe3c4', second: '#a88bf0' } },
  alpenglow: { name: 'Alpenglow', palette: { base: '#1b1330', text: '#f6eaf4', accent: '#ff9eb5', second: '#a98bff' } },
  mist: { name: 'Mist', palette: { base: '#131d1a', text: '#e8eee4', accent: '#b5d3a6', second: '#e3d6a0' } },
  dunes: { name: 'Dunes', palette: { base: '#24130e', text: '#faecdd', accent: '#ffb765', second: '#ec7a5c' } },
  silk: { name: 'Silk', palette: { base: '#190f24', text: '#f6e9f3', accent: '#efa9cb', second: '#b48cf2' } },
  contour: { name: 'Contour', palette: { base: '#121316', text: '#eceef2', accent: '#d5dae3', second: '#7f8794' } }
} as const satisfies Record<string, { name: string; palette: Palette }>

/** The color schemes that many Linux desktops use. */
export const SCHEMES = {
  nord: { name: 'Nord', palette: { base: '#2e3440', text: '#eceff4', accent: '#88c0d0', second: '#b48ead' } },
  catppuccin: { name: 'Catppuccin', palette: { base: '#1e1e2e', text: '#cdd6f4', accent: '#cba6f7', second: '#89b4fa' } },
  tokyo: { name: 'Tokyo Night', palette: { base: '#1a1b26', text: '#c0caf5', accent: '#7aa2f7', second: '#bb9af7' } },
  gruvbox: { name: 'Gruvbox', palette: { base: '#282828', text: '#ebdbb2', accent: '#fabd2f', second: '#fe8019' } },
  rose: { name: 'Rosé Pine', palette: { base: '#191724', text: '#e0def4', accent: '#ebbcba', second: '#c4a7e7' } },
  everforest: { name: 'Everforest', palette: { base: '#2d353b', text: '#d3c6aa', accent: '#a7c080', second: '#dbbc7f' } },
  dracula: { name: 'Dracula', palette: { base: '#282a36', text: '#f8f8f2', accent: '#bd93f9', second: '#ff79c6' } }
} as const satisfies Record<string, { name: string; palette: Palette }>

/** The see-through window that snowy had before it had pictures. */
const GLASS: Palette = { base: '#0b1220', text: '#e6eefa', accent: '#8fc2ff', second: '#b7a6ff' }

export type WallpaperId = keyof typeof WALLPAPERS
export type SchemeId = keyof typeof SCHEMES

/** `own` is the user's picture, and `glass` is no picture. `auto` takes the colors from the picture. */
export type Look = {
  wallpaper: WallpaperId | 'own' | 'glass'
  colors: SchemeId | 'auto'
  /** The user's picture, or null when there is none. `id` changes with each new picture. */
  own: { id: number; palette: Palette } | null
}

export const DEFAULT_LOOK: Look = { wallpaper: 'aurora', colors: 'auto', own: null }

export function paletteOf(look: Look): Palette {
  if (look.colors !== 'auto') return SCHEMES[look.colors].palette
  if (look.wallpaper === 'glass') return GLASS
  if (look.wallpaper === 'own') return look.own?.palette ?? GLASS
  return WALLPAPERS[look.wallpaper].palette
}

const isPalette = (value: unknown): value is Palette => {
  const p = (value ?? {}) as Record<string, unknown>
  return ['base', 'text', 'accent', 'second'].every((key) => typeof p[key] === 'string' && /^#[0-9a-f]{6}$/.test(p[key]))
}

/** Reads a look from a file or from the window. A part that is not known takes its default. */
export function parseLook(value: unknown): Look {
  const v = (value ?? {}) as Record<string, unknown>
  const saved = (v['own'] ?? {}) as Record<string, unknown>
  const own = typeof saved['id'] === 'number' && isPalette(saved['palette']) ? { id: saved['id'], palette: saved['palette'] } : null
  const wallpaper = v['wallpaper']
  const colors = v['colors']
  const known = typeof wallpaper === 'string' && (Object.hasOwn(WALLPAPERS, wallpaper) || wallpaper === 'glass' || (wallpaper === 'own' && own))
  return {
    wallpaper: known ? (wallpaper as Look['wallpaper']) : DEFAULT_LOOK.wallpaper,
    colors: typeof colors === 'string' && Object.hasOwn(SCHEMES, colors) ? (colors as SchemeId) : 'auto',
    own
  }
}

function hex(hue: number, saturation: number, light: number): string {
  const a = saturation * Math.min(light, 1 - light)
  const part = (n: number) => {
    const k = (n + hue / 30) % 12
    return Math.round(255 * (light - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0')
  }
  return `#${part(0)}${part(8)}${part(4)}`
}

const BINS = 24
const apart = (a: number, b: number) => Math.min(Math.abs(a - b), BINS - Math.abs(a - b))

/**
 * A palette from the pixels of a picture, four bytes each: blue, green, red, alpha. The strongest hue
 * gives the accent. The lightness is fixed, so the text stays readable on any picture.
 */
export function paletteFrom(pixels: Uint8Array): Palette {
  const weight = new Array<number>(BINS).fill(0)
  let total = 0
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    const [b, g, r] = [pixels[i]! / 255, pixels[i + 1]! / 255, pixels[i + 2]! / 255]
    const max = Math.max(r, g, b)
    const chroma = max - Math.min(r, g, b)
    if (chroma === 0) continue
    const sector = max === r ? ((g - b) / chroma + 6) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4
    // Squared, so a small bright part wins over a large dull one.
    weight[Math.floor((sector * BINS) / 6) % BINS]! += chroma * chroma
    total += chroma * chroma
  }
  // A picture with almost no color gets gray, not the hue of its noise.
  if (total / (pixels.length / 4) < 0.002) return WALLPAPERS.contour.palette
  const first = weight.indexOf(Math.max(...weight))
  const others = weight.map((value, bin) => (apart(bin, first) >= 3 ? value : 0))
  const best = Math.max(...others)
  const next = best > weight[first]! * 0.08 ? others.indexOf(best) : (first + 3) % BINS
  const degrees = (bin: number) => ((bin + 0.5) * 360) / BINS
  return {
    base: hex(degrees(first), 0.32, 0.1),
    text: hex(degrees(first), 0.35, 0.94),
    accent: hex(degrees(first), 0.8, 0.75),
    second: hex(degrees(next), 0.72, 0.7)
  }
}

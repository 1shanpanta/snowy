/**
 * Page scripts that tell which text and which controls a person cannot see. They run in an isolated world.
 * When a rule is unsure, the answer is that a person can see it.
 */

// String.raw, so a backslash in a pattern reaches the page as it is.
const SEEN = String.raw`
const SKIP = /^(script|style|noscript|template|textarea|option)$/i
const INK = /[^\s\u00ad\u200b-\u200f\u2060\ufeff]/
const PICTURE = /^(img|video|canvas|svg|picture|iframe|object|embed)$/i

const once = (read) => {
  const known = new Map()
  return (key) => {
    if (!known.has(key)) known.set(key, read(key))
    return known.get(key)
  }
}
const css = once((el) => getComputedStyle(el))
const pseudos = once((el) => ['::before', '::after']
  .map((which) => getComputedStyle(el, which))
  .filter((p) => p.content !== 'none' && p.content !== 'normal' && p.visibility === 'visible' && Number(p.opacity) >= 0.1))

const parentOf = (el) => el.assignedSlot || el.parentElement || el.getRootNode().host || null
const aroundOf = (el) => {
  const all = []
  for (let n = el; n; n = parentOf(n)) all.push(n)
  return all
}
const everyElement = (root) => [...root.querySelectorAll('*')]
  .flatMap((el) => [el, ...(el.shadowRoot ? everyElement(el.shadowRoot) : [])])

const clipsAll = (s) => {
  if (s.position === 'absolute' || s.position === 'fixed') {
    const rect = /^rect\((.*)\)$/.exec(s.clip)
    if (rect) {
      const [top, right, bottom, left] = rect[1].split(/[, ]+/).map(parseFloat)
      if (bottom - top <= 1 || right - left <= 1) return true
    }
  }
  if (/^circle\(0(px|%)?[ )]/.test(s.clipPath)) return true
  const inset = /^inset\(([^()]*?)( round [^)]*)?\)/.exec(s.clipPath)
  if (inset) {
    const [top, right = top, bottom = top, left = right] = inset[1].split(' ')
      .map((v) => (v.endsWith('%') || v === '0px' ? parseFloat(v) : NaN))
    return top + bottom >= 100 || left + right >= 100
  }
  const polygon = /^polygon\((?:(?:evenodd|nonzero), )?([^()]+)\)/.exec(s.clipPath)
  if (!polygon) return false
  const points = polygon[1].split(', ').map((point) => point.split(' '))
  // px and % cannot be compared without the size of the box.
  const units = points.flat().filter((v) => parseFloat(v) !== 0).map((v) => v.replace(/^[-\d.e]+/, ''))
  if (new Set(units).size > 1) return false
  // No area means every point is on one line.
  const [[ax, ay], ...rest] = points.map((point) => point.map(parseFloat))
  const [bx, by] = rest.find(([x, y]) => x !== ax || y !== ay) || [ax, ay]
  return rest.every(([x, y]) => (bx - ax) * (y - ay) === (by - ay) * (x - ax))
}

// What an element and all around it do to its content.
const box = once((el) => {
  if (!el) return { opacity: 1, x: 0, y: 0 }
  const up = box(parentOf(el))
  const s = css(el)
  const r = el.getBoundingClientRect()
  const root = el === document.documentElement || el === document.body
  const faded = /opacity\(([\d.]+)(%?)\)/.exec(s.filter)
  const opacity = up.opacity * Number(s.opacity) * (faded ? faded[1] / (faded[2] ? 100 : 1) : 1)

  const flat = !root && !/^(inline|contents)$/.test(s.display) &&
    ((s.overflowX !== 'visible' && r.width <= 1) || (s.overflowY !== 'visible' && r.height <= 1))
  // A fixed child gets out of any overflow box, an absolute one only out of a box that is not positioned.
  const escapes = s.position === 'fixed' || (s.position === 'absolute' && up.cut === 'static')
  const cut = flat ? (s.position === 'static' ? 'static' : 'positioned') : escapes ? undefined : up.cut

  // Inside a transform, position fixed does not count from the window.
  const held = up.held || s.transform !== 'none' || s.filter !== 'none' || s.perspective !== 'none' ||
    /paint|layout|strict|content/.test(s.contain)
  // A fixed body is a scroll lock: the page is where it was, and what is above it comes back.
  const fixed = up.fixed || (!root && !up.held && s.position === 'fixed')
  const scrolls = /auto|scroll/.test(s.overflowX + s.overflowY) &&
    (el.scrollWidth > el.clientWidth || el.scrollHeight > el.clientHeight)
  // What scrolls inside a fixed box is on screen when the box is.
  const port = up.port || (fixed && scrolls ? r : undefined)

  // A box that runs right to left or bottom up starts at its far end, so its content can be before it.
  const reversed = s.flexDirection.endsWith('reverse')
  const backX = el.scrollWidth > el.clientWidth && (s.direction === 'rtl' || reversed)
  const backY = (el.scrollHeight > el.clientHeight && reversed) || (root && s.position === 'fixed')
  const x = backX ? Infinity : up.x + (root ? 0 : el.scrollLeft)
  const y = backY ? Infinity : up.y + (root ? 0 : el.scrollTop)

  return { opacity, cut, clipped: up.clipped || clipsAll(s), held, fixed, port, x, y }
})
const gone = (el) => {
  const b = box(el)
  return Boolean(b.cut || b.clipped || b.opacity < 0.1)
}

let rtl
const outside = (el, r) => {
  const b = box(el)
  if (b.fixed) {
    const q = b.port || r
    return q.right <= 0 || q.bottom <= 0 || q.left >= innerWidth || q.top >= innerHeight
  }
  rtl ??= css(document.documentElement).direction === 'rtl' || css(document.body).direction === 'rtl'
  return (!rtl && r.right + scrollX + b.x <= 0) || r.bottom + scrollY + b.y <= 0
}

const canvas = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
const rgba = once((color) => {
  const m = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(color)
  if (m) return [+m[1], +m[2], +m[3], m[4] === undefined ? 1 : +m[4]]
  canvas.clearRect(0, 0, 1, 1)
  canvas.fillStyle = color
  canvas.fillRect(0, 0, 1, 1)
  const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data
  return [r, g, b, a / 255]
})
const luminance = ([r, g, b]) => {
  const linear = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
}
const over = ([r, g, b, a], [x, y, z]) => [r * a + x * (1 - a), g * a + y * (1 - a), b * a + z * (1 - a)]

const paints = (s) => s.backgroundImage !== 'none' || rgba(s.backgroundColor)[3] > 0
// A ::before or ::after can be behind the text only when it is at least as large.
const covers = (el, r) => pseudos(el).some((p) => paints(p) &&
  parseFloat(p.width) + parseFloat(p.paddingLeft) + parseFloat(p.paddingRight) >= r.width &&
  parseFloat(p.height) + parseFloat(p.paddingTop) + parseFloat(p.paddingBottom) >= r.height)

let painters
// Something that is not around the text can lie behind it: a hero picture, a video, a coloured layer.
const somethingBehind = (el, r) => {
  painters ??= everyElement(document)
    .map((n) => ({ n, solid: PICTURE.test(n.localName) || paints(css(n)) }))
    .filter(({ n, solid }) => solid || pseudos(n).some(paints))
    .map((p) => ({ ...p, q: p.n.getBoundingClientRect() }))
  const around = new Set(aroundOf(el))
  return painters.some(({ n, q, solid }) => {
    if (around.has(n)) return covers(n, r)
    if (el.contains(n) || q.left >= r.right || q.right <= r.left || q.top >= r.bottom || q.bottom <= r.top) return false
    return (solid || covers(n, r)) && !gone(n) && css(n).visibility === 'visible'
  })
}

// Text in a colour too close to what is behind it.
const faint = (el, r) => {
  const s = css(el)
  if (s.textShadow !== 'none' || parseFloat(s.webkitTextStrokeWidth) > 0) return false
  const ink = rgba(s.webkitTextFillColor)
  const around = aroundOf(el)
  if (ink[3] < 0.1) return !around.some((n) => css(n).backgroundClip.includes('text'))
  // Only a plain colour can be compared.
  const layers = []
  let solid = false
  for (const n of around) {
    const p = css(n)
    if (p.backgroundImage !== 'none' || p.mixBlendMode !== 'normal') return false
    const colour = rgba(p.backgroundColor)
    if (colour[3] > 0) layers.push(colour)
    if ((solid = colour[3] === 1)) break
  }
  if (!solid && css(document.documentElement).colorScheme.includes('dark')) return false
  let back = solid ? layers.pop() : [255, 255, 255]
  while (layers.length) back = over(layers.pop(), back)
  const [light, dark] = [luminance(over(ink, back)), luminance(back)].sort((a, b) => b - a)
  return (light + 0.05) / (dark + 0.05) < 1.2 && !somethingBehind(el, r)
}

const textNodes = (root) => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const all = []
  while (walker.nextNode()) {
    const node = walker.currentNode
    if (INK.test(node.data) && !SKIP.test(node.parentElement?.localName)) all.push(node)
  }
  return all
}

const range = document.createRange()
// 'none' for text that is not rendered at all, so innerText does not have it either.
const textState = (node) => {
  const el = node.parentElement || node.parentNode.host
  range.selectNodeContents(node)
  const s = css(el)
  if (!range.getClientRects().length || s.visibility !== 'visible') return 'none'
  if (s.display !== 'contents' && !el.checkVisibility()) return 'none'
  const r = range.getBoundingClientRect()
  const hidden = gone(el) || r.width <= 2 || r.height <= 2 || outside(el, r) ||
    (!(el instanceof SVGElement) && faint(el, r))
  return hidden ? 'hidden' : 'seen'
}
`

const TEXT = String.raw`
const split = () => {
  const shown = new Set()
  const hidden = []
  const dirty = new Set()
  for (const node of textNodes(document.body)) {
    const state = textState(node)
    if (state === 'seen') shown.add(node)
    if (state !== 'hidden') continue
    hidden.push(node)
    for (let el = node.parentElement; el && !dirty.has(el); el = el.parentElement) dirty.add(el)
  }
  if (!hidden.length) return { visible: document.body.innerText, hidden: '' }

  // An element with nothing hidden in it gives its own innerText, so only the rest is put together here.
  let out = ''
  const newLine = () => {
    out = out.replace(/ +$/, '')
    if (out && !out.endsWith('\n')) out += '\n'
  }
  const add = (el) => {
    const pre = css(el).whiteSpace.startsWith('pre')
    for (const c of el.childNodes) {
      if (c.nodeType === 3) {
        // Spaces between elements have no state.
        if (!shown.has(c) && (INK.test(c.data) || css(el).visibility !== 'visible')) continue
        const text = pre ? c.data : c.data.replace(/\s+/g, ' ')
        out += !pre && /(^|\s)$/.test(out) ? text.replace(/^ /, '') : text
        continue
      }
      if (c.nodeType !== 1 || SKIP.test(c.localName)) continue
      if (c.localName === 'br') {
        out += '\n'
        continue
      }
      const s = css(c)
      if (s.display === 'none' || s.contentVisibility === 'hidden') continue
      if (s.display !== 'contents' && !c.checkVisibility()) continue
      const cell = s.display === 'table-cell'
      const inline = /^(inline|contents)/.test(s.display)
      if (!cell && !inline) newLine()
      // innerText trims an inline element, and gives all the text of one that has no box.
      if (!inline && !dirty.has(c) && c.innerText !== undefined) out += c.innerText
      else add(c)
      if (cell && c.nextElementSibling) out += '\t'
      if (!cell && !inline) newLine()
    }
  }
  add(document.body)
  const line = (node) => css(node.parentElement).whiteSpace.startsWith('pre')
    ? node.data.trim()
    : node.data.replace(/\s+/g, ' ').trim()
  return {
    visible: out.replace(/\n{3,}/g, '\n\n').replace(/^\n+|\s+$/g, ''),
    hidden: hidden.map(line).join('\n')
  }
}
`

/**
 * The visible text of the page, or with `onlyHidden` the rest of it, cut from `offset`. `hidden` counts
 * what a reply of visible text left out.
 */
export const pageTextScript = (offset: number, length: number, onlyHidden: boolean): string =>
  `((offset, length, onlyHidden) => {
  if (!document.body) return { text: '', total: 0, hidden: 0 }
  ${SEEN}
  ${TEXT}
  const { visible, hidden } = split()
  const text = onlyHidden ? hidden : visible
  return { text: text.slice(offset, offset + length), total: text.length, hidden: onlyHidden ? 0 : hidden.length }
})(${offset}, ${length}, ${onlyHidden})`

const CONTROLS = String.raw`
// A person sees a control through its text, or through a picture, an icon or a drawn shape.
const unseen = (el) => {
  // A styled checkbox or menu toggle hides the input, and its label is what a person sees.
  if (el.localName === 'input' && [...el.labels || []].some((label) => !unseen(label))) return false
  if (gone(el)) return true
  const inside = [el, ...everyElement(el)]
  const shown = (n) => {
    const r = n.getBoundingClientRect()
    return r.width > 2 && r.height > 2 && css(n).visibility === 'visible' && !gone(n) && !outside(n, r)
  }
  const drawn = (n) => PICTURE.test(n.localName) || css(n).backgroundImage !== 'none' ||
    pseudos(n).some((p) => !/^"\s*"$/.test(p.content) || paints(p)) ||
    // The control's own colour can be the colour of its text.
    (n !== el && (paints(css(n)) || parseFloat(css(n).borderTopWidth) > 0))
  if (inside.some((n) => drawn(n) && shown(n))) return false
  const states = textNodes(el).map(textState).filter((state) => state !== 'none')
  return states.length ? !states.includes('seen') : !inside.some(shown)
}
`

/** The elements a person cannot see, among those that can be a button, link, heading, menu item or tab. */
export const HIDDEN_CONTROLS_SCRIPT = `(() => {
  if (!document.body) return []
  ${SEEN}
  ${CONTROLS}
  return everyElement(document)
    .filter((el) => el.matches('a[href],area[href],button,summary,input,h1,h2,h3,h4,h5,h6,[role]') && unseen(el))
})()`

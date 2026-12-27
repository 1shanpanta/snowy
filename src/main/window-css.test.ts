import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '../..')

/** The window's CSS files in the order the bundler emits them: the order the modules import them. */
function cssOrder(entry: string, seen = new Set<string>()): string[] {
  if (seen.has(entry)) return []
  seen.add(entry)
  if (entry.endsWith('.css')) return [entry]
  return [...readFileSync(entry, 'utf8').matchAll(/^import (?:.*? from )?'(\.[^']+)'/gm)].flatMap((match) => {
    const target = join(dirname(entry), match[1]!)
    const found = [`${target}.tsx`, `${target}.ts`, target].find((path) => existsSync(path))
    return found ? cssOrder(found, seen) : []
  })
}

/** What wins for a property among rules of equal specificity: the last one in the bundle. */
function winner(selectors: string[], property: string): string | undefined {
  const files = cssOrder(join(root, 'src/renderer/main.tsx'))
  const css = files.map((path) => readFileSync(path, 'utf8')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '')
  let value: string | undefined
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selectors.includes(selector!.trim())) continue
    for (const line of body!.split(';')) {
      const [name, ...rest] = line.split(':')
      if (name!.trim() === property) value = rest.join(':').trim()
    }
  }
  return value
}

describe('card and question CSS', () => {
  const read = (file: string) => readFileSync(join(root, 'src/renderer', file), 'utf8')

  it('the list on an approval card scrolls, also with the wheel inside a drag window', () => {
    const list = /^dl \{([^}]*)\}/m.exec(read('prompt.css'))![1]!
    for (const rule of ['min-height: 0', 'overflow-y: auto', '-webkit-app-region: no-drag']) expect(list).toContain(rule)
  })

  it('a long address in a question wraps', () => {
    expect(/^\.question p \{([^}]*)\}/m.exec(read('styles.css'))![1]).toContain('overflow-wrap: anywhere')
  })
})

describe('window CSS', () => {
  it('the Record button is red while a recording runs', () => {
    expect(winner(['.reopen', '.reopen.on', '.record.on'], 'background')).toBe('rgba(255, 90, 90, 0.18)')
  })

  it('the hint of Point at Element has no field behind it', () => {
    expect(winner(['.address', '.inspect-hint'], 'background')).toBe('none')
  })

  it('Delete on a bookmark row turns red under the pointer', () => {
    expect(winner(['.icon', '.icon:hover:not(:disabled)', '.bookmark-row .delete:hover'], 'color')).toBe('#e0836a')
  })

  it('Show in Finder does not have the color of the download toast behind it', () => {
    expect(winner(['.toast'], 'background')).not.toBe(winner(['.toast-show'], 'background'))
  })
})

describe('window CSP', () => {
  it('lets the sidebar load the icon of an http tab', () => {
    const html = readFileSync(join(root, 'src/renderer/index.html'), 'utf8')
    expect(/img-src ([^;"]+)/.exec(html)![1]!.split(' ')).toContain('http:')
  })
})

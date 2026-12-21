import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(import.meta.dirname, '../..')

describe('window CSP', () => {
  it('lets the sidebar load the icon of an http tab', () => {
    const html = readFileSync(join(root, 'src/renderer/index.html'), 'utf8')
    expect(/img-src ([^;"]+)/.exec(html)![1]!.split(' ')).toContain('http:')
  })
})

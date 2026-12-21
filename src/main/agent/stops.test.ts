import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadStops } from './stops'

let dir: string
let path: string
beforeEach(() => {
  dir = mkdtempSync('/tmp/snowy-test-')
  path = join(dir, 'stops.json')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('loadStops', () => {
  it('reads what was saved', () => {
    writeFileSync(path, '{"paused":false,"clients":["bot"]}')
    expect(loadStops(path)).toEqual({ paused: false, clients: ['bot'] })
  })

  it('stops nothing when there is no file', () => {
    expect(loadStops(path)).toEqual({ paused: false, clients: [] })
  })

  it.each(['{"paused":', '{}', 'null'])('stops everything when the file holds %s', (text) => {
    writeFileSync(path, text)
    expect(loadStops(path)).toMatchObject({ paused: true })
  })
})

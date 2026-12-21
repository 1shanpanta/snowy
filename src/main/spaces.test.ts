import { describe, expect, it } from 'vitest'
import { DEFAULT_SPACES, mainGroups, parseSpaces } from './spaces'

describe('parseSpaces', () => {
  it('reads a saved list', () => {
    expect(parseSpaces('[{"id":"work","name":"Work"},{"id":"my-app","name":" My App "}]')).toEqual([
      { id: 'work', name: 'Work' },
      { id: 'my-app', name: 'My App' }
    ])
  })
  it('gives the default for text that is not JSON, not a list, or empty', () => {
    expect(parseSpaces('{oops')).toEqual(DEFAULT_SPACES)
    expect(parseSpaces('{"id":"a"}')).toEqual(DEFAULT_SPACES)
    expect(parseSpaces('[]')).toEqual(DEFAULT_SPACES)
  })
  it('drops bad entries and keeps the good ones', () => {
    const text = JSON.stringify([
      { id: 'ok', name: 'Ok' },
      { id: 'Bad Id', name: 'x' },
      { id: '../evil', name: 'x' },
      { id: 'blank', name: '  ' },
      { id: 'ok', name: 'Duplicate' },
      { id: 5, name: 'x' },
      null
    ])
    expect(parseSpaces(text)).toEqual([{ id: 'ok', name: 'Ok' }])
  })
})

describe('mainGroups', () => {
  it('makes one Main group per space', () => {
    expect(mainGroups([{ id: 'a', name: 'A' }])).toEqual([{ id: 'a-main', profileId: 'a', name: 'Main' }])
  })
})

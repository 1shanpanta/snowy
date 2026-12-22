import { describe, expect, it } from 'vitest'
import { blockClip, parseBlocks } from './blocks'

describe('parseBlocks', () => {
  it('splits text, a code block and a table', () => {
    const source = 'Results:\n\n| Plan | Price |\n|:--|--:|\n| Free | $0 |\nRun it?\n\n```sh\nnpm test\n\nnpm run build\n```\nThanks'
    expect(parseBlocks(source)).toEqual([
      { kind: 'text', text: 'Results:' },
      { kind: 'table', rows: [['Plan', 'Price'], ['Free', '$0']] },
      { kind: 'text', text: 'Run it?' },
      { kind: 'code', text: 'npm test\n\nnpm run build' },
      { kind: 'text', text: 'Thanks' }
    ])
  })

  it('runs a fence with no end to the end of the text', () => {
    expect(parseBlocks('Run:\n```\nrm a\n| x | y |')).toEqual([
      { kind: 'text', text: 'Run:' },
      { kind: 'code', text: 'rm a\n| x | y |' }
    ])
  })

  it('closes a fence only with the same mark, at least as long', () => {
    expect(parseBlocks('````\n```\n~~~~\n````')).toEqual([{ kind: 'code', text: '```\n~~~~' }])
  })

  it('takes the indent of the fence off the code', () => {
    expect(parseBlocks('  ```\n  a\n    b\n  ```')).toEqual([{ kind: 'code', text: 'a\n  b' }])
  })

  it('keeps inline triple backticks as text', () => {
    expect(parseBlocks('```a``` is inline')).toEqual([{ kind: 'text', text: '```a``` is inline' }])
  })

  it('keeps an escaped pipe in its cell', () => {
    expect(parseBlocks('| a \\| b | c |\n|---|---|\n| d | e \\|')).toEqual([
      { kind: 'table', rows: [['a | b', 'c'], ['d', 'e |']] }
    ])
  })

  it('reads a table with no outer pipes, keeps empty cells and drops extra ones', () => {
    expect(parseBlocks('a | b\n-|-\n| | 2 | 3\n| 1 |')).toEqual([
      { kind: 'table', rows: [['a', 'b'], ['', '2'], ['1']] }
    ])
  })

  it.each([
    ['one pipe and no line of dashes', 'Use a | b to pipe'],
    ['dashes with another number of cells', '| a | b |\n|---|'],
    ['a line of dashes with no pipe', 'a | b\n---']
  ])('is no table: %s', (_name, source) => {
    expect(parseBlocks(source)).toEqual([{ kind: 'text', text: source }])
  })

  it('reads CRLF line ends', () => {
    expect(parseBlocks('| a |\r\n|---|\r\n| 1 |\r\n```\r\nx\r\ny\r\n```')).toEqual([
      { kind: 'table', rows: [['a'], ['1']] },
      { kind: 'code', text: 'x\ny' }
    ])
  })

  it('takes linear time on very long input', () => {
    const wide = `${'|a'.repeat(20_000)}|\n${'|-'.repeat(20_000)}|\n${'|\n'.repeat(20_000)}`
    const long = `${wide}\n${'\n'.repeat(100_000)}x${' '.repeat(100_000)}\n${'`'.repeat(100_000)}`
    const from = performance.now()
    parseBlocks(long)
    expect(performance.now() - from).toBeLessThan(1000)
  })
})

describe('blockClip', () => {
  it('gives code as plain text only', () => {
    expect(blockClip({ kind: 'code', text: 'a\n\tb' })).toEqual({ 'text/plain': 'a\n\tb' })
  })

  it('gives a table as tab-separated text and an escaped HTML table', () => {
    expect(blockClip({ kind: 'table', rows: [['a\tb', '"c"'], ['<img src=x>', '&']] })).toEqual({
      'text/plain': 'a b\t"c"\n<img src=x>\t&',
      'text/html':'<table><tr><th>a\tb</th><th>&quot;c&quot;</th></tr><tr><td>&lt;img src=x&gt;</td><td>&amp;</td></tr></table>'
    })
  })
})

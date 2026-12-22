import { describe, expect, it } from 'vitest'
import { parseToolArgs } from './args'

describe('parseToolArgs', () => {
  it('does not read an empty number as 0', () => {
    expect(parseToolArgs('device_tap', ['deviceId=ios:1', 'x=', 'y=5'])['x']).toBe('')
  })
  it('keeps text as text', () => {
    expect(parseToolArgs('navigate', ['tabId=abc', 'url=https://a.com'])).toEqual({ tabId: 'abc', url: 'https://a.com' })
  })
  it('turns a numeric ref into a number', () => {
    expect(parseToolArgs('click', ['tabId=abc', 'ref=42'])).toEqual({ tabId: 'abc', ref: 42 })
  })
  it('keeps a numeric string when the field is text', () => {
    expect(parseToolArgs('type', ['tabId=1', 'ref=2', 'text=123'])).toEqual({ tabId: '1', ref: 2, text: '123' })
  })
  it('turns submit=true into a boolean', () => {
    expect(parseToolArgs('type', ['tabId=a', 'ref=2', 'text=x', 'submit=true']).submit).toBe(true)
  })
  it('reads a list field as JSON', () => {
    expect(parseToolArgs('ask_user', ['question=Go?', 'options=["Yes","No"]'])).toEqual({
      question: 'Go?',
      options: ['Yes', 'No']
    })
  })
  it('keeps JSON-looking text as text when the field is text', () => {
    expect(parseToolArgs('ask_user', ['question=["a"]']).question).toBe('["a"]')
  })
  it('rejects a word with no equals sign', () => {
    expect(() => parseToolArgs('navigate', ['oops'])).toThrow('key=value')
  })
})

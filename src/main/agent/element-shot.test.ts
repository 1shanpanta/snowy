import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { Rig } from './test-kit'

let rig: Rig
beforeEach(async () => {
  rig = await new Rig().start()
})
afterEach(() => rig.stop())

const shoot = async (args: object) => {
  const live = await rig.agent()
  return live.send('screenshot', { tabId: 'tab', ...args })
}
const did = (method: string) => rig.page.calls.some((call) => call.method === method)
const refused = (error: string) => ({ ok: false, error: expect.stringContaining(error) })

describe('screenshot of one element', () => {
  it('refuses a ref with a selector', async () => {
    expect(await shoot({ ref: 7, selector: '#field' })).toMatchObject(refused('not both'))
  })

  it('refuses a selector that can read a value, before the page is asked', async () => {
    expect(await shoot({ selector: '[value^="a"]' })).toMatchObject(refused('simple CSS selector'))
    expect(did('DOM.querySelector')).toBe(false)
  })

  it('takes a ref from read_page, and refuses it after a load', async () => {
    const live = await rig.agent()
    await live.send('read_page', { tabId: 'tab' })
    expect(await live.send('screenshot', { tabId: 'tab', ref: 7 })).toMatchObject({ ok: true })
    await live.send('navigate', { tabId: 'tab', url: 'https://a.test/other' })
    expect(await live.send('screenshot', { tabId: 'tab', ref: 7 })).toMatchObject(refused('page changed'))
  })

  it.each(['#field', '#none'])('tells nothing and scrolls nothing when a sensitive page came in: %s', async (selector) => {
    const send = rig.page.debugger.sendCommand
    rig.page.debugger.sendCommand = async (method, params) => {
      if (method === 'DOM.enable') rig.page.url = 'https://www.paypal.com/home'
      return send(method, params)
    }
    expect(await shoot({ selector, save: 'card' })).toMatchObject(refused('The page changed. Try again.'))
    expect(did('Runtime.callFunctionOn')).toBe(false)
    expect(rig.saved).toEqual([])
  })
})

describe('save', () => {
  it('writes the picture for the agent that asked, and gives its path', async () => {
    expect(await shoot({ save: 'card-before' })).toMatchObject({ result: { path: '/saved/card-before.jpg' } })
    expect(rig.saved).toEqual([['bot', 'card-before', 'AAAA']])
  })

  it('writes no file when the tab went to a sensitive site during the picture', async () => {
    const send = rig.page.debugger.sendCommand
    rig.page.debugger.sendCommand = async (method, params) => {
      if (method === 'Page.captureScreenshot') rig.page.url = 'https://www.paypal.com/home'
      return send(method, params)
    }
    const reply = await shoot({ save: 'card' })
    expect(reply).toMatchObject({ result: { hidden: expect.any(String) } })
    expect(reply).not.toHaveProperty('result.path')
    expect(rig.saved).toEqual([])
  })

  it.each(['../x', 'A', '-a', 'a.jpg', 'a'.repeat(41)])('refuses the name %s', async (save) => {
    expect(await shoot({ save })).toMatchObject(refused('save takes'))
    expect(did('Page.captureScreenshot')).toBe(false)
  })
})

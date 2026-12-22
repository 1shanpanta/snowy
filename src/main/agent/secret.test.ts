import { afterEach, beforeEach, expect, it } from 'vitest'
import { fillSecret } from './secret'
import { FakePage, Rig } from './test-kit'

let rig: Rig
let secret: string
beforeEach(async () => {
  secret = 'hunter2'
  rig = await new Rig().start({ askSecret: async () => secret })
})
afterEach(() => rig.stop())

const ask = { tabId: 'tab', ref: 7, label: 'PIN' }

it('types no secret into a contenteditable box, whose text get_page_text reads', async () => {
  const live = await rig.agent()
  const field = rig.page.add(7)
  Object.setPrototypeOf(field, Object.prototype)
  Object.assign(field, { isContentEditable: true, focus: () => (rig.page.focused = field), matches: () => true })
  Object.assign(field, { insert: (text: string) => (field.text = text) })
  expect(await live.send('request_secret', ask)).toMatchObject({ ok: false, error: expect.stringContaining('not an input') })
  expect(JSON.stringify(await live.send('get_page_text', { tabId: 'tab' }))).not.toContain('hunter2')
})

it('gives the same outline hash for two different secrets', async () => {
  const live = await rig.agent()
  const hashAfter = async (pin: string) => {
    secret = pin
    expect(await live.send('request_secret', ask)).toMatchObject({ result: { filled: true } })
    const clicked = await live.send('click', { tabId: 'tab', ref: 7 })
    return (clicked as unknown as { result: { outlineHash: string } }).result.outlineHash
  }
  expect(await hashAfter('1111')).toBe(await hashAfter('2222'))
})

it('masks a password field too, so Show password does not put the secret in a screenshot', async () => {
  const page = new FakePage()
  const field = page.add(7, 'password')
  expect(await fillSecret(page.wc, 7, 'hunter2', async () => undefined)).toBe(true)
  // The page's own Show password button does this.
  field.type = 'text'
  expect(field.css['-webkit-text-security']).toBe('disc')
})

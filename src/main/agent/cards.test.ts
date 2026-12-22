import { afterEach, expect, it } from 'vitest'
import { Peer, Rig, tick } from './test-kit'

let rig: Rig
afterEach(() => rig.stop())

it.each([
  ['write', 'click', {}],
  ['secret', 'request_secret', { label: 'Token' }]
])('opens no %s card for an agent that left while the page was read', async (_card, tool, args) => {
  let cards = 0
  rig = await new Rig().start({
    confirmWrite: async () => ++cards < 0,
    askSecret: async () => (cards++, null)
  })
  const live = await rig.agent()
  rig.page.outlineDelay = 100
  void live.send(tool, { tabId: 'tab', ref: 7, ...args })
  await tick(30)
  live.close()
  await tick(200)
  expect(cards).toBe(0)
})

it('pairs from a folder path longer than 300 characters and shows its end', async () => {
  let cwd = ''
  rig = await new Rig().start({ confirmConnect: async (_client, _names, _hours, from) => !!(cwd = from.cwd) })
  const asker = await Peer.open(rig.path)
  const folder = `/Users/me/${'deep-folder/'.repeat(30)}project`
  const answer = await asker.send('connect', { client: 'bot', from: { cwd: folder, parent: 'zsh' } })
  asker.close()
  expect(answer).toMatchObject({ ok: true })
  expect(cwd).toBe(folder.slice(-300))
})

it('asks again for a live connection when the connection that asked first closes', async () => {
  rig = await new Rig().start({
    // The user allows after 150 ms. A card whose agent left closes with no answer, as in prompt.ts.
    confirmWrite: (_request, gone) =>
      new Promise((resolve) => {
        gone.addEventListener('abort', () => resolve(false), { once: true })
        setTimeout(() => resolve(true), 150)
      })
  })
  const key = await rig.connect('bot')
  const first = await rig.hello('bot', key)
  const second = await rig.hello('bot', key)
  rig.agents.setShared('bot', 'tab', true)
  void first.send('click', { tabId: 'tab', ref: 7 })
  await tick(30)
  const waiting = second.send('click', { tabId: 'tab', ref: 7 })
  await tick(30)
  first.close()
  expect(await waiting).toMatchObject({ ok: true })
})

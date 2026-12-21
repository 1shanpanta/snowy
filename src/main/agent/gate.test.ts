import { describe, expect, it } from 'vitest'
import { WRITE_WINDOW_MS, WriteGate } from './gate'

function setup() {
  let time = 1_000_000
  let asked = 0
  const gate = new WriteGate(() => time)
  const ask = (answer: boolean) => async () => {
    asked++
    return answer
  }
  return { gate, ask, count: () => asked, advance: (ms: number) => (time += ms) }
}

describe('WriteGate', () => {
  it('asks once, then lets writes through for the whole window', async () => {
    const { gate, ask, count, advance } = setup()
    await gate.require(ask(true))
    advance(WRITE_WINDOW_MS - 1)
    await gate.require(ask(true))
    expect(count()).toBe(1)
  })

  it('asks again when the window has ended', async () => {
    const { gate, ask, count, advance } = setup()
    await gate.require(ask(true))
    advance(WRITE_WINDOW_MS)
    await gate.require(ask(true))
    expect(count()).toBe(2)
  })

  it('refuses after a denial and does not ask again during the cooldown', async () => {
    const { gate, ask, count, advance } = setup()
    await expect(gate.require(ask(false))).rejects.toThrow('denied this action')
    advance(5_000)
    await expect(gate.require(ask(true))).rejects.toThrow('denied a moment ago')
    expect(count()).toBe(1)
    advance(30_000)
    await gate.require(ask(true))
    expect(count()).toBe(2)
  })

  it('asks the user once when two writes arrive together', async () => {
    const { gate } = setup()
    let questions = 0
    let release: (allow: boolean) => void = () => undefined
    const slow = () => {
      questions++
      return new Promise<boolean>((resolve) => {
        release = resolve
      })
    }
    const first = gate.require(slow)
    const second = gate.require(slow)
    release(true)
    await Promise.all([first, second])
    expect(questions).toBe(1)
  })

  it('does not count a question that was never answered as a denial', async () => {
    const { gate, ask } = setup()
    await expect(
      gate.require(async () => {
        throw new Error('connection closed')
      })
    ).rejects.toThrow('connection closed')
    await gate.require(ask(true))
  })
})

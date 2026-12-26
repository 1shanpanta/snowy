import type { WebContents } from 'electron'

/** How long a page may take to answer a close. One that hangs must not keep its tab open. */
export const ANSWER_MS = 1500

/** The tabs the user closes, while their page has not answered. */
export class Closing {
  private timers = new Map<string, NodeJS.Timeout>()

  has(id: string): boolean {
    return this.timers.has(id)
  }

  /** Asks the page to close. `silent` runs when it gives no answer in time. */
  ask(id: string, wc: WebContents, silent: () => void): void {
    this.timers.set(id, setTimeout(silent, ANSWER_MS))
    wc.close({ waitForBeforeUnload: true })
  }

  /** The page answered, or its tab is gone. True when a close was waiting for it. */
  settle(id: string): boolean {
    clearTimeout(this.timers.get(id))
    return this.timers.delete(id)
  }
}

/** Asks the page to close. True when it refuses, because it has unsaved work. Null when it gives no answer in time. */
export function refusesToClose(wc: WebContents): Promise<boolean | null> {
  return new Promise((done) => {
    const answer = (refused: boolean | null) => {
      clearTimeout(timer)
      wc.off('destroyed', left)
      wc.off('will-prevent-unload', stayed)
      done(refused)
    }
    const left = () => answer(false)
    const stayed = () => answer(true)
    const timer = setTimeout(() => answer(null), ANSWER_MS)
    wc.once('destroyed', left)
    wc.once('will-prevent-unload', stayed)
    wc.close({ waitForBeforeUnload: true })
  })
}

export const unsavedLine = (count: number): string => `${count === 1 ? '1 tab has' : `${count} tabs have`} unsaved changes.`

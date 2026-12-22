/** One frame of a 60 Hz screen. The window cannot show more than one state in that time. */
export const FRAME_MS = 16

/**
 * Runs `work` at once, then at most once a frame while calls keep coming. The last call always gets
 * a run, so the window never stays behind. `work` must read the current state itself.
 */
export function perFrame(work: () => void): () => void {
  let waiting = false
  let again = false
  const run = (): void => {
    waiting = true
    setTimeout(() => {
      waiting = false
      if (!again) return
      again = false
      run()
    }, FRAME_MS)
    work()
  }
  return () => {
    if (waiting) again = true
    else run()
  }
}

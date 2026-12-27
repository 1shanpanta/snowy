import type { WebContents } from 'electron'

/** The zoom steps of Chrome. */
const STEPS = [25, 100 / 3, 50, 200 / 3, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500].map((percent) => percent / 100)
/** A saved zoom can lie a hair off a step, and a press must change what the user sees. */
const NEAR = 0.005

export const zoomPercent = (wc: WebContents | undefined): number => Math.round((wc?.getZoomFactor() ?? 1) * 100)

/** One step in or out, or the actual size with `by` null. */
export function zoomStep(wc: WebContents, by: 1 | -1 | null): void {
  const now = wc.getZoomFactor()
  const next = by === null ? 1 : by > 0 ? STEPS.find((step) => step > now + NEAR) : STEPS.findLast((step) => step < now - NEAR)
  if (next !== undefined) wc.setZoomFactor(next)
}

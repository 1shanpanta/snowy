/** Pure helpers for scripts/perf.mjs: the median, the budget check and the result table. */

/** The middle value of a list. An even count gives the mean of the two middle values. */
export function median(values) {
  if (values.length === 0) throw new Error('median needs at least one value')
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

/**
 * Compares each measured list with its budget in milliseconds.
 * A measure with no budget, or a budget with no measure, is an error: both mean a rename went half way.
 * @param {Record<string, number[]>} samples
 * @param {Record<string, number>} budgets
 * @returns {{ name: string, median: number, budget: number, ok: boolean }[]}
 */
export function checkBudgets(samples, budgets) {
  const names = Object.keys(samples)
  for (const name of names) if (!(name in budgets)) throw new Error(`No budget for "${name}"`)
  for (const name of Object.keys(budgets)) if (!(name in samples)) throw new Error(`Budget "${name}" has no measure`)
  return names.map((name) => {
    const mid = median(samples[name])
    return { name, median: mid, budget: budgets[name], ok: mid <= budgets[name] }
  })
}

/** A fixed-width table, one row per measure, with the verdict last. */
export function formatTable(rows) {
  const head = ['measure', 'median', 'budget', 'result']
  const body = rows.map((row) => [
    row.name,
    `${Math.round(row.median)} ms`,
    `${row.budget} ms`,
    row.ok ? 'ok' : 'OVER BUDGET'
  ])
  const widths = head.map((title, col) => Math.max(title.length, ...body.map((line) => line[col].length)))
  const line = (cells) => cells.map((cell, col) => cell.padEnd(widths[col])).join('  ').trimEnd()
  return [line(head), line(widths.map((width) => '-'.repeat(width))), ...body.map(line)].join('\n')
}

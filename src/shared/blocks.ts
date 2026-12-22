/** A part of an agent's text. The first row of a table is its header. */
export type Block =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'table'; rows: string[][] }

const FENCE = /^( {0,3})(`{3,}|~{3,})/

type Fence = { indent: number; mark: string }

function openingFence(line: string): Fence | null {
  const [all, indent = '', mark = ''] = FENCE.exec(line) ?? []
  // A backtick after a backtick fence makes the line inline code.
  if (all === undefined || (mark.startsWith('`') && line.slice(all.length).includes('`'))) return null
  return { indent: indent.length, mark }
}

function closes(line: string, open: Fence): boolean {
  const [all, , mark = ''] = FENCE.exec(line) ?? []
  return all !== undefined && mark.startsWith(open.mark) && line.slice(all.length).trim() === ''
}

/** The cells of a pipe table row. `\|` is a pipe in a cell, and the outer pipes are optional. */
function cells(line: string): string[] {
  const row = line.trim()
  const found: string[] = []
  let cell = ''
  for (let i = 0; i < row.length; i++) {
    if (row[i] === '\\' && row[i + 1] === '|') cell += row[++i]
    else if (row[i] !== '|') cell += row[i]
    else {
      // A pipe at the start of the row opens no cell.
      if (i > 0) found.push(cell.trim())
      cell = ''
    }
  }
  // A pipe at the end of the row leaves nothing after it.
  if (cell.trim()) found.push(cell.trim())
  return found
}

/** The header of a table that starts at `lines[at]`: a row with a pipe, then a line of dashes with as many cells. */
function tableHeader(lines: string[], at: number): string[] | null {
  const [head = '', rule = ''] = [lines[at], lines[at + 1]]
  if (!head.includes('|') || !rule.includes('|')) return null
  const dashes = cells(rule)
  if (!dashes.every((cell) => /^:?-+:?$/.test(cell))) return null
  const names = cells(head)
  return names.length === dashes.length && names.length > 0 ? names : null
}

/**
 * Splits text into plain text, fenced code blocks and pipe tables, as GitHub Markdown writes them. A fence
 * with no end runs to the end of the text. A table ends at the first line with no pipe, so a sentence
 * right after a table stays text.
 */
export function parseBlocks(source: string): Block[] {
  const lines = source.split(/\r\n?|\n/)
  const blocks: Block[] = []
  let text: string[] = []
  const flush = () => {
    const joined = text.join('\n').replace(/^\n+|(?<!\n)\n+$/g, '')
    if (joined.trim()) blocks.push({ kind: 'text', text: joined })
    text = []
  }
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at]!
    const fence = openingFence(line)
    const header = fence ? null : tableHeader(lines, at)
    if (fence) {
      flush()
      const code: string[] = []
      const indent = new RegExp(`^ {0,${fence.indent}}`)
      while (++at < lines.length && !closes(lines[at]!, fence)) code.push(lines[at]!.replace(indent, ''))
      blocks.push({ kind: 'code', text: code.join('\n') })
    } else if (header) {
      flush()
      const rows = [header]
      for (at += 2; at < lines.length && lines[at]!.includes('|') && !openingFence(lines[at]!); at++) {
        // Cells past the header are dropped. A short row stays short, so the work grows with the text only.
        rows.push(cells(lines[at]!).slice(0, header.length))
      }
      at--
      blocks.push({ kind: 'table', rows })
    } else text.push(line)
  }
  flush()
  return blocks
}

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }
const escapeHtml = (text: string): string => text.replace(/[&<>"]/g, (char) => ENTITIES[char]!)

/**
 * What a copy of a code block or a table puts on the clipboard, by MIME type. A table goes as
 * tab-separated text for a sheet, and as an HTML table for an editor that takes one.
 */
export function blockClip(block: Exclude<Block, { kind: 'text' }>): Record<string, string> {
  if (block.kind === 'code') return { 'text/plain': block.text }
  const text = block.rows.map((row) => row.map((cell) => cell.replaceAll('\t', ' ')).join('\t')).join('\n')
  const row = (values: string[], tag: 'th' | 'td') =>
    `<tr>${values.map((cell) => `<${tag}>${escapeHtml(cell)}</${tag}>`).join('')}</tr>`
  const [head = [], ...body] = block.rows
  return {
    'text/plain': text,
    'text/html': `<table>${row(head, 'th')}${body.map((values) => row(values, 'td')).join('')}</table>`
  }
}

import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebContents } from 'electron'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AttachmentStore } from './attachments'
import { AgentSession, ResultLog } from './session'
import { ToolError } from './tool-error'
import { callTool, type Host, type Hooks } from './tools'

type Call = { method: string; params?: Record<string, unknown> }

/** A page whose debugger answers from a script. `fileInput` is whether the element is an input of type file. */
function fakePage(opts: { fileInput?: boolean; stale?: boolean; heldNames?: string[] } = {}) {
  const calls: Call[] = []
  const { fileInput = true, stale = false, heldNames = ['report.txt'] } = opts
  const answer = (method: string, params?: Record<string, unknown>): unknown => {
    if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main', loaderId: '1' } } }
    if (method === 'DOM.resolveNode') {
      if (stale) throw new Error('No node with given id found')
      return { object: { objectId: 'obj-1' } }
    }
    if (method === 'DOM.getContentQuads') return { quads: [] }
    if (method === 'Accessibility.getFullAXTree') return { nodes: [] }
    if (method === 'Runtime.evaluate') return { result: { objectId: 'fields' } }
    if (method === 'Runtime.getProperties') return { result: [] }
    if (method === 'Runtime.callFunctionOn') {
      const fn = String(params?.['functionDeclaration'])
      return { result: { value: fn.includes('HTMLInputElement') ? fileInput : heldNames } }
    }
    return {}
  }
  const wc = {
    id: 7,
    getURL: () => 'https://example.com/form',
    getTitle: () => 'Form',
    getZoomFactor: () => 1,
    isLoading: () => false,
    debugger: {
      attach: () => undefined,
      detach: () => undefined,
      isAttached: () => true,
      sendCommand: async (method: string, params?: Record<string, unknown>) => {
        calls.push({ method, params })
        return answer(method, params)
      }
    }
  } as unknown as WebContents
  return { wc, calls, methods: () => calls.map((c) => c.method) }
}

let dir: string
let store: AttachmentStore
let asked: string[]

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'snowy-upload-')))
  store = new AttachmentStore()
  asked = []
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const attach = (client: string, name: string, content = 'data') => {
  const path = join(dir, name)
  writeFileSync(path, content)
  store.add(client, { path, size: content.length })
  return path
}

async function upload(
  page: ReturnType<typeof fakePage>,
  args: Record<string, unknown>,
  deny = false,
  client = 'claude-code'
): Promise<unknown> {
  const host = { wc: () => page.wc } as unknown as Host
  const session = new AgentSession('s', client, new Set(['p']), new Set(['tab-1']))
  const hooks: Hooks = {
    requireWrite: async (describe) => {
      asked.push(await describe())
      if (deny) throw new ToolError('The user denied this action.')
    },
    requireOpen: async () => undefined,
    cleared: () => true,
    requireDevice: async () => undefined,
    pace: async () => undefined,
    askUser: async () => ({ kind: 'none', text: '' }),
    refuseTaken: () => undefined,
    takenSignal: () => undefined,
    beginWait: () => ({ released: new AbortController().signal, end: () => undefined }),
    gone: new AbortController().signal,
    askSecret: async () => null,
    takeInbox: () => [],
    mention: () => {
      throw new Error('not used by upload_file')
    },
    recipes: {
      library: () => ({ recipes: [], skipped: [] }),
      current: () => 0,
      record: () => {
        throw new Error('not used by upload_file')
      }
    },
    attachments: { list: () => store.list(client), find: (name) => store.find(client, name) }
  }
  return callTool(host, session, new ResultLog(), 'upload_file', { tabId: 'tab-1', ref: 42, ...args }, hooks)
}

describe('upload_file', () => {
  it('asks the user, sets the file by backend node id, reads it back and returns the page state', async () => {
    const path = attach('claude-code', 'report.txt')
    const page = fakePage()
    const result = await upload(page, { name: 'report.txt' })
    expect(asked).toEqual(['Upload "report.txt" to example.com'])
    expect(page.calls.find((c) => c.method === 'DOM.setFileInputFiles')?.params).toEqual({
      files: [path],
      backendNodeId: 42
    })
    expect(page.methods().indexOf('DOM.setFileInputFiles')).toBeLessThan(page.methods().lastIndexOf('Runtime.callFunctionOn'))
    expect(result).toMatchObject({ url: 'https://example.com/form', title: 'Form' })
  })

  it('refuses a name that is not attached, before it asks the user or touches the page', async () => {
    attach('someone-else', 'report.txt')
    const page = fakePage()
    await expect(upload(page, { name: 'report.txt' })).rejects.toThrow(/attached_files/)
    expect(asked).toEqual([])
    expect(page.calls).toEqual([])
  })

  it('does not take a path in place of a name', async () => {
    const path = attach('claude-code', 'report.txt')
    const page = fakePage()
    await expect(upload(page, { name: path })).rejects.toThrow(ToolError)
    expect(page.calls).toEqual([])
  })

  it('does not touch the page when the user denies', async () => {
    attach('claude-code', 'report.txt')
    const page = fakePage()
    await expect(upload(page, { name: 'report.txt' }, true)).rejects.toThrow(/denied/)
    // It reads which document is open before it asks, and does nothing else.
    expect(page.methods()).toEqual(['Page.getFrameTree'])
  })

  it('throws when the element is not a file input, and sets nothing', async () => {
    attach('claude-code', 'report.txt')
    const page = fakePage({ fileInput: false })
    await expect(upload(page, { name: 'report.txt' })).rejects.toThrow(/not a file input/)
    expect(page.methods()).not.toContain('DOM.setFileInputFiles')
  })

  it('throws when the element is gone', async () => {
    attach('claude-code', 'report.txt')
    await expect(upload(fakePage({ stale: true }), { name: 'report.txt' })).rejects.toThrow(/gone/)
  })

  it('throws when the input does not hold the file afterwards', async () => {
    attach('claude-code', 'report.txt')
    await expect(upload(fakePage({ heldNames: [] }), { name: 'report.txt' })).rejects.toThrow(/did not take the file/)
    await expect(upload(fakePage({ heldNames: ['other.txt'] }), { name: 'report.txt' })).rejects.toThrow(
      /did not take the file/
    )
  })

  it('refuses a file that became a symlink while the user decided', async () => {
    const path = attach('claude-code', 'report.txt')
    const secret = join(dir, 'secret.txt')
    writeFileSync(secret, 's')
    rmSync(path)
    symlinkSync(secret, path)
    const page = fakePage()
    await expect(upload(page, { name: 'report.txt' })).rejects.toThrow(/moved or changed/)
    expect(page.methods()).not.toContain('DOM.setFileInputFiles')
  })
})

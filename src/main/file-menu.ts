import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { dialog, ipcMain, Menu, type BrowserWindow, type MenuItemConstructorOptions, type WebContents } from 'electron'
import type { AgentInfo, PromptData } from '../shared/types'
import { AttachError, resolveAttachable } from './agent/attachment-files'
import { MAX_ATTACHMENTS, type AttachResult } from './agent/attachments'
import { isInside } from './files'
import { githubRepoUrl, openInCursor } from './folder-actions'
import { plain } from './plain'
import { addToPullRequest, isCommentMedia, isPullRequestUrl } from './pull-request'
import { resolveVideo, viewerPage, viewerUrl } from './video'

/** What the right-click menus of the files panel need from the app. */
export type FileMenuDeps = {
  win(): BrowserWindow
  /** True only for the app window, so a page can never open these menus. */
  fromChrome(sender: WebContents): boolean
  roots(): string[]
  agents(): AgentInfo[]
  attached(client: string): number
  attach(client: string, file: { path: string; size: number }): AttachResult
  /** Shows a card without taking focus. Resolves true only on Allow. */
  confirm(data: PromptData): Promise<boolean>
  /** Opens a page as a tab in the active space. */
  openUrl(url: string): void
  /** The page of the active tab, when it is on screen. */
  page(): WebContents | undefined
  notify(text: string): void
}

type Item = MenuItemConstructorOptions

export function wireFileMenu(deps: FileMenuDeps): void {
  /** Hands a file to an agent after the user allows it on a card. */
  async function attachTo(client: string, file: { path: string; size: number }): Promise<void> {
    const allowed = await deps.confirm({ kind: 'attach', client, name: plain(basename(file.path)), size: file.size })
    if (!allowed) return
    const result = deps.attach(client, file)
    if (!result.ok) await dialog.showMessageBox(deps.win(), { type: 'warning', message: result.error })
  }

  async function attachItem(path: string): Promise<Item> {
    const label = 'Attach to agent'
    let file: { path: string; size: number }
    try {
      file = await resolveAttachable(deps.roots(), path)
    } catch (error) {
      if (!(error instanceof AttachError)) throw error
      return { label, submenu: [{ label: error.message, enabled: false }] }
    }
    const agents = deps.agents().filter((agent) => !agent.stopped)
    if (agents.length === 0) return { label, submenu: [{ label: 'No agent has access', enabled: false }] }
    return {
      label,
      submenu: agents.map((agent) => {
        const full = deps.attached(agent.client) >= MAX_ATTACHMENTS
        return {
          label: full ? `${agent.client} (${MAX_ATTACHMENTS} files attached)` : agent.client,
          enabled: !full,
          click: () => void attachTo(agent.client, file)
        }
      })
    }
  }

  /** For a picture or a video. It works only while a pull request is on screen. */
  function pullRequestItems(path: string): Item[] {
    if (!isCommentMedia(path)) return []
    const wc = deps.page()
    return [
      {
        label: 'Add to Pull Request',
        enabled: wc !== undefined && isPullRequestUrl(wc.getURL()),
        click: () => void (wc && addToPullRequest(wc, path, deps.notify))
      }
    ]
  }

  async function folderItems(path: string): Promise<Item[]> {
    const items: Item[] = [
      {
        label: 'Open in Cursor',
        click: () =>
          void openInCursor(path).catch(() =>
            dialog.showMessageBox(deps.win(), { type: 'warning', message: 'Cursor did not open. Is it installed?' })
          )
      }
    ]
    const repo = await githubRepoUrl(path)
    if (repo) items.push({ label: 'Open repo on GitHub', click: () => deps.openUrl(repo) })
    return items
  }

  /** Review a video, or compare two. The first of a pair is remembered by the panel, which gets it back as `first`. */
  async function videoItems(path: string, firstPath: unknown): Promise<Item[]> {
    const video = await resolveVideo(deps.roots(), path)
    if (!video) return []
    const first = typeof firstPath === 'string' ? await resolveVideo(deps.roots(), firstPath) : null
    const review: Item = { label: 'Review video', click: () => deps.openUrl(viewerUrl(viewerPage(), video)) }
    if (first && first !== video) {
      return [
        review,
        {
          label: `Compare with ${plain(basename(first))}`,
          click: () => {
            deps.openUrl(viewerUrl(viewerPage(), first, video))
            deps.win().webContents.send('files:compare-first', null)
          }
        }
      ]
    }
    return [review, { label: 'Compare with...', click: () => deps.win().webContents.send('files:compare-first', video) }]
  }

  ipcMain.on('files:menu', async (e, path, first) => {
    if (!deps.fromChrome(e.sender) || typeof path !== 'string' || !(await isInside(deps.roots(), path))) return
    // The row's own claim of file or folder is not trusted: the disk decides.
    const info = await stat(path).catch(() => null)
    if (!info) return
    const items = info.isDirectory() ? await folderItems(path) : await fileItems(path, first)
    Menu.buildFromTemplate(items).popup({ window: deps.win() })
  })

  async function fileItems(path: string, first: unknown): Promise<Item[]> {
    const video = await videoItems(path, first)
    return [await attachItem(path), ...pullRequestItems(path), ...(video.length ? [{ type: 'separator' as const }, ...video] : [])]
  }
}

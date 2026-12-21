import { parse } from 'node:path'

export const MAX_ATTACHMENTS = 20
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024

/** A file the user handed to one agent. `path` is a real path, so a symlink cannot move it later. */
export type Attachment = { name: string; path: string; size: number }

export type AttachResult = { ok: true; attachment: Attachment } | { ok: false; error: string }

/** The files each agent may read, by client. It holds only what the user allowed. Nothing is saved to disk. */
export class AttachmentStore {
  private byClient = new Map<string, Attachment[]>()

  /** Adds a file. The same path again keeps its name and updates the size. */
  add(client: string, file: { path: string; size: number }): AttachResult {
    if (file.size > MAX_ATTACHMENT_BYTES) {
      return { ok: false, error: `A file over ${MAX_ATTACHMENT_BYTES / 1024 / 1024} MB cannot be attached.` }
    }
    const list = this.byClient.get(client) ?? []
    const same = list.find((item) => item.path === file.path)
    if (same) {
      same.size = file.size
      return { ok: true, attachment: { ...same } }
    }
    if (list.length >= MAX_ATTACHMENTS) {
      return { ok: false, error: `${client} already has ${MAX_ATTACHMENTS} attached files. Remove one first.` }
    }
    const attachment = { name: uniqueName(list, file.path), path: file.path, size: file.size }
    this.byClient.set(client, [...list, attachment])
    return { ok: true, attachment: { ...attachment } }
  }

  list(client: string): Attachment[] {
    return (this.byClient.get(client) ?? []).map((item) => ({ ...item }))
  }

  find(client: string, name: string): Attachment | undefined {
    const found = this.byClient.get(client)?.find((item) => item.name === name)
    return found && { ...found }
  }

  /** Forgets one client, or every client when no name is given. */
  clear(client?: string): void {
    if (client === undefined) this.byClient.clear()
    else this.byClient.delete(client)
  }
}

/** The file name, or `name (2).ext` when another attached file already has it. */
function uniqueName(list: Attachment[], path: string): string {
  const { name, ext } = parse(path)
  const taken = new Set(list.map((item) => item.name))
  let candidate = name + ext
  for (let n = 2; taken.has(candidate); n++) candidate = `${name} (${n})${ext}`
  return candidate
}

import { randomUUID } from 'node:crypto'
import { clip } from '../../shared/clip'
import { MENTION_LABEL_MAX, type Mention, type MentionKind, type MentionLink } from '../../shared/mentions'
import { httpUrl } from '../../shared/url'

export const MENTIONS_PER_CLIENT = 50

/** What an agent sends. The server adds the id, the client and the time. */
export type MentionInput = {
  kind: MentionKind
  label: string
  url: string
  profile?: string | undefined
  links?: MentionLink[] | undefined
}

export type MentionDraft = Omit<Mention, 'id' | 'client' | 'at'>

/** One line of plain text: control characters become spaces, so a label cannot break the layout. */
const oneLine = (text: string) => clip(text.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim(), MENTION_LABEL_MAX)

/**
 * Checks what an agent mentioned. Every URL must be http or https, and the space must be in the
 * agent's grant. With no space given, the first granted space is used.
 */
export function prepareMention(
  input: MentionInput,
  granted: ReadonlySet<string>
): { ok: true; draft: MentionDraft } | { ok: false; error: string } {
  const profile = input.profile ?? [...granted][0]
  if (!profile || !granted.has(profile)) {
    return { ok: false, error: `Profile "${input.profile ?? ''}" is not in this grant. Use one of: ${[...granted].join(', ')}` }
  }
  const label = oneLine(input.label)
  const url = httpUrl(input.url)
  if (!label || !url) return { ok: false, error: 'Give a label and a full http or https URL.' }
  const links: MentionLink[] = []
  const seen = new Set([url])
  for (const link of input.links ?? []) {
    const linkLabel = oneLine(link.label)
    const linkUrl = httpUrl(link.url)
    if (!linkLabel || !linkUrl) return { ok: false, error: 'Each link needs a label and a full http or https URL.' }
    // A repeated page would open as one tab anyway, and the list needs a unique key.
    if (seen.has(linkUrl)) continue
    seen.add(linkUrl)
    links.push({ label: linkLabel, url: linkUrl })
  }
  return { ok: true, draft: { kind: input.kind, label, url, profile, links } }
}

/** The newest mentions of each client, kept in memory. Oldest go first when a client passes the cap. */
export class MentionBoard {
  /** Oldest first, across clients, so the order is the order of arrival even within one millisecond. */
  private items: Mention[] = []

  constructor(
    private onChange: () => void,
    private cap = MENTIONS_PER_CLIENT,
    private now: () => number = Date.now,
    private newId: () => string = randomUUID
  ) {}

  add(client: string, draft: MentionDraft): Mention {
    const mention: Mention = { ...draft, id: this.newId(), client, at: this.now() }
    this.items.push(mention)
    const own = this.items.filter((item) => item.client === client)
    if (own.length > this.cap) this.items = this.items.filter((item) => item !== own[0])
    this.onChange()
    return mention
  }

  /** Newest first. */
  list(): Mention[] {
    return this.items.toReversed()
  }

  drop(client: string): void {
    this.items = this.items.filter((item) => item.client !== client)
    this.onChange()
  }

  dropProfile(profile: string): void {
    this.items = this.items.filter((item) => item.profile !== profile)
    this.onChange()
  }
}

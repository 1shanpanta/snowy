export const MENTION_KINDS = ['pr', 'task', 'report', 'repo', 'url'] as const
export type MentionKind = (typeof MENTION_KINDS)[number]

export const MENTION_LABEL_MAX = 120
export const MENTION_LINKS_MAX = 5

export type MentionLink = { label: string; url: string }

/** Something an agent told the user about. `profile` is the space it opens in. */
export type Mention = {
  id: string
  client: string
  kind: MentionKind
  label: string
  url: string
  profile: string
  links: MentionLink[]
  at: number
}

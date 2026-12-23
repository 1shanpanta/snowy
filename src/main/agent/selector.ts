import { clip } from '../../shared/clip'

/** A node of the CDP DOM tree, as DOM.getDocument returns it. `attributes` is a flat list of name, value pairs. */
export type DomNode = {
  nodeType: number
  localName?: string
  backendNodeId: number
  attributes?: string[]
  children?: DomNode[]
}

const ELEMENT = 1
/** Attributes that tests and apps keep stable, in the order of trust. */
const ANCHORS = ['id', 'data-testid', 'data-test', 'data-cy']
/** An id is stable when it reads like a name. A run of digits is a sign of a generated id. */
const STABLE_ID = /^[A-Za-z][\w-]*$/
const GENERATED = /\d{4,}/

const attr = (node: DomNode, name: string): string | undefined => {
  const list = node.attributes ?? []
  for (let i = 0; i + 1 < list.length; i += 2) if (list[i] === name) return list[i + 1]
  return undefined
}

/** A control character cannot stand in a CSS string, so it is written as its hex code. */
const quote = (value: string) =>
  `"${value.replace(/["\\]/g, '\\$&').replace(/\p{Cc}/gu, (c) => `\\${c.charCodeAt(0).toString(16)} `)}"`

/** A tag such as `o:p` needs its colon escaped, or CSS reads it as a pseudo-class. */
const cssTag = (name: string) => name.replace(/[^\w-]/g, '\\$&')

/** The selector part of one anchor attribute, or null when its value is not worth keeping. */
function anchorPart(name: string, value: string): string | null {
  if (!value || value.length > 64) return null
  if (name === 'id') return STABLE_ID.test(value) && !GENERATED.test(value) ? `#${value}` : null
  return `[${name}=${quote(value)}]`
}

export type Located = { selector: string; tag: string }

/** The role and name from the accessibility tree, as CDP gives them. */
export type AxName = { ignored?: boolean; role?: { value?: unknown }; name?: { value?: unknown } }

const PLAIN_ROLES = new Set(['generic', 'none', 'presentation'])

/** A short name for the picked element: its role and name, for example `button "Buy now"`, else its tag. */
export function targetLabel(tag: string, ax: AxName | undefined, maxName = 60): string {
  const role = !ax?.ignored && typeof ax?.role?.value === 'string' ? ax.role.value : ''
  if (!role || PLAIN_ROLES.has(role)) return `<${tag}>`
  const name = typeof ax?.name?.value === 'string' ? ax.name.value.replace(/\s+/g, ' ').trim() : ''
  if (!name) return role
  return `${role} "${clip(name, maxName, '...')}"`
}

/**
 * A CSS path to one element, built from the DOM tree alone, so the page never runs our code.
 * It climbs from the element until it reaches an anchor attribute that is unique in the document,
 * otherwise it goes up to the root. Classes are never used, because hashed class names change on every build.
 * Returns null when the element is not in this tree, for example inside an iframe or a shadow root.
 */
export function locate(root: DomNode, backendNodeId: number): Located | null {
  const parents = new Map<DomNode, DomNode>()
  const anchors = new Map<string, number>()
  let target: DomNode | null = null
  const stack = [root]
  for (let node = stack.pop(); node; node = stack.pop()) {
    if (node.backendNodeId === backendNodeId && node.nodeType === ELEMENT) target = node
    if (node.nodeType === ELEMENT) {
      for (const name of ANCHORS) {
        const part = anchorPart(name, attr(node, name) ?? '')
        if (part) anchors.set(part, (anchors.get(part) ?? 0) + 1)
      }
    }
    for (const child of node.children ?? []) {
      parents.set(child, node)
      stack.push(child)
    }
  }
  if (!target?.localName) return null

  const segments: string[] = []
  for (let node: DomNode | undefined = target; node?.nodeType === ELEMENT; node = parents.get(node)) {
    const anchor = ANCHORS.map((name) => anchorPart(name, attr(node!, name) ?? '')).find(
      (part) => part !== null && anchors.get(part) === 1
    )
    if (anchor) {
      segments.unshift(anchor)
      break
    }
    const tag = node.localName ?? ''
    const same = (parents.get(node)?.children ?? []).filter((n) => n.nodeType === ELEMENT && n.localName === tag)
    segments.unshift(same.length > 1 ? `${cssTag(tag)}:nth-of-type(${same.indexOf(node) + 1})` : cssTag(tag))
  }
  return { selector: segments.join(' > '), tag: target.localName }
}

/** A CSS escape. Only one way to read it, so the pattern below cannot backtrack badly. */
const ESCAPE = String.raw`\\(?:(?:[\da-fA-F]{6}|[\da-fA-F]{1,5}(?![\da-fA-F]))(?: |(?! ))|[^\da-fA-F\r\n\f])`
const SIMPLE = new RegExp(
  String.raw`^(?:[\w#.*>+~, \u0080-\uffff-]|${ESCAPE}|:nth-(?:child|of-type)\(\d+\)` +
    String.raw`|\[(?:id|class|role|aria-label|data-testid|data-test|data-cy|name|type)(?:="(?:[^"\\\r\n\f]|${ESCAPE})*")?\])+$`
)

/**
 * A free selector reads hidden values letter by letter, with `[value^="a"]` or `:has()`. So only tags, ids,
 * classes, positions and the exact value of a few attributes pass. All that `locate` makes must pass.
 */
export const isSimpleSelector = (selector: string): boolean => SIMPLE.test(selector)

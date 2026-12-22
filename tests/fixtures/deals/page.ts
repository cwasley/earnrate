import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'

const READER = path.join(
  import.meta.dirname,
  '../../../ios/earnrate/DealsShared/PageReader.js',
)
export const readerSource = readFileSync(READER, 'utf8')

export const fixture = (name: string) =>
  readFileSync(path.join(import.meta.dirname, name), 'utf8')

const VOID = new Set(['meta', 'link', 'img', 'input', 'br'])
const INLINE = new Set([
  'a',
  'span',
  'strong',
  'small',
  'sup',
  'b',
  'i',
  'label',
])

interface El {
  tag: string
  attrs: Record<string, string>
  parent: El | null
  kids: (El | string)[]
}

const unescape = (s: string) =>
  s.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&amp;', '&')

// Well-formed HTML only: every element closed, every attribute quoted.
function parse(html: string): El {
  const root: El = { tag: 'root', attrs: {}, parent: null, kids: [] }
  let at = root
  for (const m of html.matchAll(
    /<!--[\s\S]*?-->|<!doctype[^>]*>|<(\/?)([a-z][\w-]*)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*(\/?)>|([^<]+)/gi,
  )) {
    const [, close, name, attrs, selfClose, text] = m
    if (text !== undefined) at.kids.push(unescape(text))
    if (name === undefined) continue
    const tag = name.toLowerCase()
    if (close) {
      if (at.tag !== tag || !at.parent)
        throw new Error(`</${tag}> closes <${at.tag}>`)
      at = at.parent
      continue
    }
    const el: El = { tag, attrs: {}, parent: at, kids: [] }
    for (const a of (attrs ?? '').matchAll(/([\w-]+)(?:="([^"]*)")?/g))
      el.attrs[a[1] ?? ''] = unescape(a[2] ?? '')
    at.kids.push(el)
    if (!VOID.has(tag) && !selfClose) at = el
  }
  if (at !== root) throw new Error(`<${at.tag}> is never closed`)
  return root
}

function find(el: El, tag: string): El | undefined {
  for (const k of el.kids) {
    if (typeof k === 'string') continue
    const hit = k.tag === tag ? k : find(k, tag)
    if (hit) return hit
  }
  return undefined
}

const styleOf = (el: El): Record<string, string> =>
  Object.fromEntries(
    (el.attrs.style ?? '')
      .split(';')
      .filter(Boolean)
      .map((s) => s.split(':').map((p) => p.trim()) as [string, string]),
  )

function visibility(el: El | null): string {
  for (let e = el; e; e = e.parent) {
    const v = styleOf(e).visibility
    if (v) return v
  }
  return 'visible'
}

export interface Sent {
  v: number
  bank: string | null
  failed?: boolean
  addedPage?: boolean
  signIn?: boolean
  cutShort?: boolean
  tree?: unknown[]
}

export interface Reading {
  json: string
  sent: Sent
  // Everything the script touched that a read-only script has no use for.
  forbidden: string[]
  calls: number
}

export const CHASE =
  'https://secure.chase.com/web/offers?accountId=918273645546'
export const USBANK = 'https://onlinebanking.usbank.com/deals?id=918273645546'

// Browser globals a reader has no use for. Without them here a use inside
// try/catch would pass unseen.
const GLOBALS = [
  'Image',
  'Audio',
  'navigator',
  'history',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'EventSource',
  'Worker',
  'BroadcastChannel',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'caches',
  'cookieStore',
  'setTimeout',
  'setInterval',
  'requestAnimationFrame',
  'MutationObserver',
  'postMessage',
  'open',
  'close',
  'alert',
  'webkit',
  'parent',
  'self',
]

// Runs PageReader.js against a page that only offers what reading needs. Any
// other property, and every write, is refused and noted.
export function readPage(
  html: string,
  address: string,
  source = readerSource,
): Reading {
  const forbidden: string[] = []
  const guard = <T extends object>(name: string, target: T): T =>
    new Proxy(target, {
      get(t, key) {
        if (typeof key === 'symbol') return undefined
        if (key in t) return t[key as keyof T]
        forbidden.push(`${name}.${key}`)
        throw new Error('not allowed')
      },
      set(_t, key) {
        forbidden.push(`${name}.${String(key)} =`)
        throw new Error('not allowed')
      },
      deleteProperty(_t, key) {
        forbidden.push(`delete ${name}.${String(key)}`)
        throw new Error('not allowed')
      },
    })

  const openDocument = (source: string): object => {
    const body = find(parse(source), 'body')
    if (!body) throw new Error('no body')
    const nodes = new Map<El, object>()
    const doc: object = guard('document', {
      get body() {
        return node(body)
      },
      get defaultView() {
        return view
      },
    })
    const wrap = (kids: (El | string)[]) =>
      kids.map((k) =>
        typeof k === 'string'
          ? guard('text', { nodeType: 3, nodeValue: k })
          : node(k),
      )
    const node = (el: El): object => {
      const made = nodes.get(el)
      if (made) return made
      const shadow = el.kids.find(
        (k): k is El =>
          typeof k !== 'string' && k.attrs.shadowrootmode === 'open',
      )
      const style = styleOf(el)
      const out = guard('element', {
        el,
        nodeType: 1,
        localName: el.tag,
        ownerDocument: doc,
        getAttribute: (name: string) => el.attrs[name] ?? null,
        get childNodes() {
          return wrap(el.kids.filter((k) => k !== shadow))
        },
        get shadowRoot() {
          return shadow
            ? guard('shadowRoot', { childNodes: wrap(shadow.kids) })
            : null
        },
        get contentDocument() {
          const src = el.attrs.src
          if (el.tag !== 'iframe' || !src) return null
          if (src.startsWith('https:')) throw new Error('another site')
          return openDocument(fixture(src))
        },
        assignedNodes: () => [],
        matches: () => !el.attrs.value,
        checked: 'checked' in el.attrs,
        selectedIndex: Math.max(
          0,
          el.kids
            .filter((k) => typeof k !== 'string')
            .findIndex((k) => 'selected' in k.attrs),
        ),
        getBoundingClientRect: () => ({
          width: Number.parseFloat(style.width ?? '100'),
          height: Number.parseFloat(style.height ?? '100'),
        }),
      })
      nodes.set(el, out)
      return out
    }
    return doc
  }

  const view = guard('window', {
    getComputedStyle: ({ el }: { el: El }) => {
      const style = styleOf(el)
      return {
        display: style.display ?? (INLINE.has(el.tag) ? 'inline' : 'block'),
        visibility: visibility(el),
        position: style.position ?? 'static',
        clip: style.clip ?? 'auto',
      }
    },
  })

  const { protocol, hostname, pathname, hash } = new URL(address)
  const results: { json: string }[] = []
  const context = vm.createContext({
    window: view,
    document: openDocument(html),
    location: guard('location', { protocol, hostname, pathname, hash }),
    args: {
      completionFunction: (r: { json: string }) => {
        results.push(r)
      },
    },
  })
  for (const name of GLOBALS)
    Object.defineProperty(context, name, {
      get() {
        forbidden.push(name)
        throw new Error('not allowed')
      },
    })
  vm.runInContext(`${source}\nExtensionPreprocessingJS.run(args)`, context)
  const json = results[0]?.json ?? ''
  return {
    json,
    sent: JSON.parse(json) as Sent,
    forbidden,
    calls: results.length,
  }
}

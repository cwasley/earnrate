import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import { build as viteBuild } from 'vite'
import { afterAll, beforeAll, expect, test } from 'vitest'
import preview from '../site/preview-worker.ts'
import { shortCode } from '../src/engine/link-codes.ts'
import { ROOT } from './helpers.ts'

const out = mkdtempSync(path.join(tmpdir(), 'earnrate-reader-'))
const cssFixture = mkdtempSync(path.join(tmpdir(), 'earnrate-reader-css-'))
const read = (file: string) => readFileSync(path.join(out, file), 'utf8')
const prior =
  readFileSync(path.join(ROOT, 'site/public/_headers'), 'utf8') +
  '\n/statement\n  Cache-Control: no-transform\n'
const paths = ['/who-pays', '/who-pays.html', '/who-pays/']
let html = ''
let code = ''
let policy = ''

const build = () =>
  execFileSync(
    path.join(ROOT, 'node_modules/.bin/vite'),
    [
      'build',
      'site',
      '--config',
      'site/who-pays.config.ts',
      '--outDir',
      out,
      '--logLevel',
      'silent',
    ],
    { cwd: ROOT, stdio: 'pipe' },
  )

beforeAll(() => {
  writeFileSync(path.join(out, '_headers'), prior)
  build()
  html = read('who-pays.html')
  code = /<script type="module">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? ''
  const css = /<style>([\s\S]*?)<\/style>/.exec(html)?.[1] ?? ''
  const hash = (text: string) =>
    createHash('sha256').update(text).digest('base64')
  policy = `default-src 'none'; script-src 'sha256-${hash(code)}'; style-src 'sha256-${hash(css)}'; img-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'`
}, 60_000)

afterAll(() => {
  rmSync(out, { recursive: true, force: true })
  rmSync(cssFixture, { recursive: true, force: true })
})

test('ships only the sealed page and regenerates just its headers', () => {
  const headers = read('_headers')
  expect(html).toContain(
    `http-equiv="Content-Security-Policy" content="${policy}"`,
  )
  expect(html).toContain('name="referrer" content="no-referrer"')
  expect(html).toContain('name="robots" content="noindex, nofollow"')
  expect(html).toContain('href="data:image/svg+xml,')
  expect(html).not.toContain('apple-itunes-app')
  expect(code).toContain('amex-gold')
  expect(code).not.toMatch(
    /localStorage|sessionStorage|indexedDB|document\.cookie|sendBeacon|XMLHttpRequest|WebSocket|EventSource|\bfetch\s*\(|serviceWorker|\bcaches\.|console\.|\bimport\s*\(/,
  )
  expect(headers.startsWith(prior)).toBe(true)
  for (const route of paths) {
    const block = headers.split('\n' + route + '\n')[1]?.split(/\n(?=\S)/)[0]
    expect(block).toContain(
      `Content-Security-Policy: ${policy}; frame-ancestors 'none'`,
    )
    expect(block).toContain('Referrer-Policy: no-referrer')
    expect(block).toContain('Cache-Control: no-transform')
    expect(block).toContain('X-Robots-Tag: noindex, nofollow')
  }
  writeFileSync(
    path.join(out, '_headers'),
    headers.replaceAll(policy, 'stale') + '/after\n  X-Test: keep\n',
  )
  build()
  expect(read('_headers')).toBe(headers + '/after\n  X-Test: keep\n')
  expect(read('who-pays.html')).toBe(html)
  expect(readdirSync(out).sort()).toEqual(['_headers', 'who-pays.html'])
}, 60_000)

test.each([
  '<img src="https://example.invalid/remote.png">',
  '<meta http-equiv="refresh" content="0;url=https://example.invalid">',
])('refuses to build an unexpected loading tag %s', async (tag) => {
  await expect(
    viteBuild({
      configFile: path.join(ROOT, 'site/who-pays.config.ts'),
      build: { outDir: out, write: false },
      logLevel: 'silent',
      plugins: [
        {
          name: 'test-reader-tag',
          transformIndexHtml: (page) =>
            page.replace('</head>', tag + '</head>'),
        },
      ],
    }),
  ).rejects.toThrow('Unexpected load or executable markup')
})

async function buildWithStylesheet(css: string) {
  const file = path.join(cssFixture, 'reader.css')
  writeFileSync(file, css)
  const output = mkdtempSync(path.join(cssFixture, 'output-'))
  writeFileSync(path.join(output, '_headers'), prior)
  await viteBuild({
    configFile: path.join(ROOT, 'site/who-pays.config.ts'),
    build: { outDir: output, assetsInlineLimit: 0 },
    logLevel: 'silent',
    plugins: [
      {
        name: 'test-reader-css-import',
        transform(source, id) {
          if (id.endsWith('/who-pays/main.tsx'))
            return `import ${JSON.stringify(file)}\n${source}`
        },
      },
    ],
  })
  return output
}

test('folds an entry stylesheet into the shell style before hashing and writing headers', async () => {
  const output = await buildWithStylesheet('main { max-width: 42rem }')
  const page = readFileSync(path.join(output, 'who-pays.html'), 'utf8')
  const styles = [...page.matchAll(/<style>([\s\S]*?)<\/style>/g)]
  expect(styles).toHaveLength(1)
  const css = styles[0]?.[1] ?? ''
  expect(css).toContain('color-scheme')
  expect(css).toContain('42rem')
  const hash = createHash('sha256').update(css).digest('base64')
  const directive = `style-src 'sha256-${hash}'`
  expect(page).toContain(directive)
  expect(readFileSync(path.join(output, '_headers'), 'utf8')).toContain(
    directive,
  )
  expect(page).not.toContain('rel="stylesheet"')
  expect(readdirSync(output).sort()).toEqual(['_headers', 'who-pays.html'])
})

test.each([
  'main { background: url("https://example.invalid/a.png") }',
  '@import "https://example.invalid/a.css";',
  'main::after { content: "</style>" }',
])('refuses a stylesheet with a load or closing tag', async (css) => {
  await expect(buildWithStylesheet(css)).rejects.toThrow(
    'Unexpected content in reader stylesheet',
  )
})

test('rejects a stylesheet that emits another local resource', async () => {
  writeFileSync(path.join(cssFixture, 'picture.png'), 'synthetic')
  await expect(
    buildWithStylesheet('main { background: url("./picture.png") }'),
  ).rejects.toThrow('Unexpected reader build outputs')
})

test('strips valid, malformed and empty fragments before drawing shell content', () => {
  const location = new URL('https://reader.invalid/who-pays#bad')
  const history = {
    replaceState: (_: unknown, __: string, path: string) => {
      location.href = new URL(path, location).href
    },
  }
  class MountNode {
    childNodes: MountNode[] = []
    parentNode: MountNode | null = null
    text: string
    constructor(text = '') {
      this.text = text
    }
    replaceChildren() {
      this.childNodes = []
    }
    removeChild(node: MountNode) {
      this.childNodes = this.childNodes.filter((child) => child !== node)
      node.parentNode = null
    }
    insertBefore(node: MountNode, before: MountNode | null) {
      expect(location.href).toBe('https://reader.invalid/who-pays')
      node.parentNode?.removeChild(node)
      const index = before ? this.childNodes.indexOf(before) : -1
      this.childNodes.splice(
        index < 0 ? this.childNodes.length : index,
        0,
        node,
      )
      node.parentNode = this
    }
    get content(): string {
      return this.text + this.childNodes.map((node) => node.content).join('')
    }
    setAttribute() {}
    addEventListener() {}
  }
  const root = new MountNode()
  type Listener = (event: { newURL: string }) => void
  const listeners = new Map<string, Listener>()
  runInNewContext(code, {
    URL,
    setTimeout,
    clearTimeout,
    location,
    history,
    document: {
      querySelector: () => root,
      createElementNS: () => new MountNode(),
      createTextNode: (text: string) => new MountNode(text),
    },
    addEventListener: (name: string, fn: Listener) => listeners.set(name, fn),
  })
  expect(root.content).toContain('This link didn’t work')
  location.hash = '#p=1/' + shortCode('card', 'amex-gold')
  listeners.get('hashchange')?.({ newURL: location.href })
  expect(root.content).toContain('American Express Gold')
  expect(root.content).not.toContain('This link didn’t work')
  const arrival = {
    newURL: location.href + '#p=1/' + shortCode('card', 'amex-gold'),
  }
  location.href = arrival.newURL
  listeners.get('popstate')?.(arrival)
  listeners.get('hashchange')?.(arrival)
  expect(root.content).toContain('American Express Gold')
  listeners.get('popstate')?.({ newURL: location.href })
  expect(root.content).not.toContain('American Express Gold')
  location.hash = '#'
  listeners.get('hashchange')?.({ newURL: location.href })
  expect(root.content).toContain('Pick your friend’s cards')
  expect(root.content).not.toContain('American Express Gold')
})

test('preview serves the same bytes and protects the clean, HTML and redirect responses', async () => {
  for (const route of paths) {
    const redirect = route !== '/who-pays'
    const asset = redirect
      ? new Response(null, { status: 307, headers: { location: '/who-pays' } })
      : new Response(html)
    const response = await preview.fetch(
      new Request('https://reader.invalid' + route),
      { ASSETS: { fetch: () => Promise.resolve(asset) } },
    )
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    expect(response.headers.get('cache-control')).toContain('no-transform')
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow')
    expect(response.status).toBe(redirect ? 307 : 200)
    if (redirect) expect(response.headers.get('location')).toBe('/who-pays')
    else
      expect(response.headers.get('content-security-policy')).toBe(
        policy + "; frame-ancestors 'none'",
      )
    expect(await response.text()).toBe(redirect ? '' : html)
  }
})

test('preview serves the full policy on a HEAD response without a body', async () => {
  const response = await preview.fetch(
    new Request('https://reader.invalid/who-pays', { method: 'HEAD' }),
    {
      ASSETS: {
        fetch: (request) => {
          expect(request.method).toBe('GET')
          return Promise.resolve(new Response(html))
        },
      },
    },
  )
  expect(response.headers.get('content-security-policy')).toBe(
    policy + "; frame-ancestors 'none'",
  )
  expect(response.body).toBeNull()
})

test('preview fails closed when a private asset has a missing or weakened policy', async () => {
  for (const invalid of [
    'missing',
    policy.replace("connect-src 'none'", 'connect-src *'),
  ]) {
    const response = await preview.fetch(
      new Request('https://reader.invalid/who-pays'),
      {
        ASSETS: {
          fetch: () =>
            Promise.resolve(new Response(html.replace(policy, invalid))),
        },
      },
    )
    expect(response.headers.get('content-security-policy')).toContain(
      "default-src 'none'",
    )
    expect(response.headers.get('content-security-policy')).not.toContain(
      'sha256-',
    )
    expect(response.headers.get('content-security-policy')).toContain(
      "form-action 'none'",
    )
  }
})

test('preview leaves a directly served HTML reader free of injected markup', async () => {
  const response = await preview.fetch(
    new Request('https://reader.invalid/who-pays.html'),
    { ASSETS: { fetch: () => Promise.resolve(new Response(html)) } },
  )
  expect(await response.text()).toBe(html)
  expect(response.headers.get('content-security-policy')).toBe(
    policy + "; frame-ancestors 'none'",
  )
  expect(response.headers.get('cache-control')).toContain('no-transform')
})

test('the privacy page explains who can read a copy without distributing the reader', () => {
  const privacy = readFileSync(path.join(ROOT, 'site/privacy.html'), 'utf8')
  const section = privacy.split('<h3 id="who-pays">')[1]?.split('<h3')[0]
  expect(section).toContain('software that handles the full URL')
  expect(section).toContain('cannot be revoked')
  expect(section).toContain('Names never go in a link or code')
  const app = privacy
    .split('<h3 id="iphone-who-pays">')[1]
    ?.split('<p id="card-for-here">')[0]
    ?.replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
  expect(app).toContain(
    "a friend's name and any cards you pick are only for that comparison",
  )
  expect(app).toContain(
    'an optional name you confirm, in a protected file excluded from backups',
  )
  expect(app).toContain('wallet, iCloud copy, widgets and network requests')
  expect(app).toContain('Forget deletes the file')
  expect(privacy).not.toMatch(/href=["'][^"']*\/who-pays/)
})

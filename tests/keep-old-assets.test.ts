import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, test } from 'vitest'
import {
  hashedNames,
  keepOldAssets,
  keptLines,
} from '../scripts/keep-old-assets.ts'
import { ROOT } from './helpers.ts'

let root: string
let server: Server
let site: string
// The build the stub site serves, and answers it gives instead of a file.
let live: string
let answers: Record<
  string,
  {
    status: number
    type?: string
    body?: string
    location?: string
    cutShort?: number
  }
>
let asked: string[]

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'earnrate-old-assets-'))
  answers = {}
  asked = []
  server = createServer((request, response) => {
    void (async () => {
      const url = request.url ?? ''
      asked.push(url)
      const instead = answers[url]
      if (instead?.cutShort) {
        instead.cutShort--
        response.writeHead(200, {
          'content-type': 'text/javascript',
          'content-length': '1000',
        })
        response.write('half')
        setTimeout(() => response.destroy(), 20)
        return
      }
      if (instead && instead.cutShort === undefined) {
        response.writeHead(instead.status, {
          'content-type': instead.type ?? 'text/plain',
          ...(instead.location ? { location: instead.location } : {}),
        })
        response.end(instead.body ?? '')
        return
      }
      const file =
        url === '/' ? 'index.html' : /\.\w+$/.test(url) ? url : `${url}.html`
      const body = await readFile(path.join(live, file)).catch(() => null)
      response.writeHead(body ? 200 : 404, {
        'content-type': file.endsWith('.html')
          ? 'text/html'
          : 'text/javascript',
      })
      response.end(body ?? 'Not found')
    })()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  site = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
})
afterEach(async () => {
  await new Promise((resolve) => server.close(resolve))
  await rm(root, { recursive: true, force: true })
})

// A site build: `id` marks every file whose contents a release changed.
async function build(id: string, more: Record<string, string> = {}) {
  const dir = path.join(root, id)
  const files: Record<string, string> = {
    'index.html': `<!-- ${id} --><script type="module" src="/assets/index-${id}.js"></script><link href="/assets/pages-SAMESAME.css">`,
    'rate.html': `<!-- ${id} --><script type="module" src="/assets/rate-${id}.js"></script>`,
    'privacy.html': `<!-- ${id} --><a href="https://cdn.example.com/assets/terms-12345678.pdf">Terms</a>`,
    'sitemap.xml': id,
    'app/catalog-version.json': `{"version":"${id}"}`,
    [`assets/index-${id}.js`]: `import{a}from"./app-${id}.js";const d=["assets/yaml-${id}.js"];import(\`./yaml-${id}.js\`)`,
    [`assets/app-${id}.js`]: `new Worker(new URL(\`/assets/worker-${id}.js\`,\`\`+import.meta.url))`,
    [`assets/rate-${id}.js`]: `import{a}from"./app-${id}.js"`,
    [`assets/yaml-${id}.js`]: `export const a=\`${id} é\``,
    [`assets/worker-${id}.js`]: `import './app-${id}.js'`,
    'assets/pages-SAMESAME.css': 'body{}',
    ...more,
  }
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true })
    await writeFile(path.join(dir, name), text)
  }
  return dir
}
const filesIn = async (dir: string) =>
  (await readdir(dir, { recursive: true })).sort()
const keep = (dir: string) => keepOldAssets({ site, dir, retryMs: 1 })

const OLD = ['app', 'index', 'rate', 'worker', 'yaml'].map(
  (name) => `${name}-AAAAAAAA.js`,
)

test('every file the previous build’s pages load is in the new build, byte for byte', async () => {
  const old = await build('AAAAAAAA')
  const dir = await build('BBBBBBBB')
  live = old
  const before = await filesIn(dir)
  const result = await keep(dir)
  expect(result.problems).toEqual([])
  expect(result.kept).toEqual(OLD)
  for (const name of OLD)
    expect(await readFile(path.join(dir, 'assets', name))).toEqual(
      await readFile(path.join(old, 'assets', name)),
    )
  expect(await filesIn(dir)).toEqual(
    [...before, ...OLD.map((name) => path.join('assets', name))].sort(),
  )
  for (const file of ['index.html', 'sitemap.xml', 'app/catalog-version.json'])
    expect(await readFile(path.join(dir, file), 'utf8')).toContain('BBBBBBBB')
  expect(asked).not.toContain('/assets/pages-SAMESAME.css')
})

test('the build before the previous one is dropped', async () => {
  live = await build('AAAAAAAA')
  const second = await build('BBBBBBBB')
  await keep(second)
  live = second
  const third = await build('CCCCCCCC')
  const { kept } = await keep(third)
  expect(kept).toEqual(OLD.map((name) => name.replace('AAAAAAAA', 'BBBBBBBB')))
})

test('deploying the same build again adds nothing', async () => {
  live = await build('AAAAAAAA')
  expect(await keep(live)).toEqual({ kept: [], bytes: 0, problems: [] })
})

test('a page the live site does not have yet is not a problem', async () => {
  live = await build('AAAAAAAA')
  const dir = await build('BBBBBBBB', {
    'bills.html': '<script src="/assets/bills-BBBBBBBB.js"></script>',
  })
  const result = await keep(dir)
  expect(asked).toContain('/bills')
  expect(result).toMatchObject({ kept: OLD, problems: [] })
})

test('a file that fails is named, a page sent in its place is not saved, and the rest are kept', async () => {
  live = await build('AAAAAAAA')
  const dir = await build('BBBBBBBB')
  answers['/assets/rate-AAAAAAAA.js'] = { status: 503 }
  answers['/assets/yaml-AAAAAAAA.js'] = {
    status: 200,
    type: 'text/html',
    body: '<html>',
  }
  const result = await keep(dir)
  expect(result.kept).toEqual(OLD.filter((n) => !/^(rate|yaml)/.test(n)))
  expect(result.problems.sort()).toEqual([
    '/assets/rate-AAAAAAAA.js: answered 503',
    '/assets/yaml-AAAAAAAA.js: answered with text/html',
  ])
  expect(asked.filter((a) => a === '/assets/rate-AAAAAAAA.js')).toHaveLength(3)
  expect(await readdir(path.join(dir, 'assets'))).not.toContain(
    'yaml-AAAAAAAA.js',
  )
  expect(keptLines(result).warning).toContain('answered 503')
})

test.each([
  ['JSON', { status: 200, type: 'application/json', body: '{}' }],
  ['plain text', { status: 200, type: 'text/plain', body: 'Try later' }],
  ['a redirect', { status: 302, location: '/assets/app-AAAAAAAA.js' }],
])('%s in a script’s place is not saved', async (_, answer) => {
  live = await build('AAAAAAAA')
  const dir = await build('BBBBBBBB')
  answers['/assets/yaml-AAAAAAAA.js'] = answer
  const result = await keep(dir)
  expect(result.kept).toEqual(OLD.filter((n) => !n.startsWith('yaml')))
  expect(result.problems).toHaveLength(1)
  expect(result.problems[0]).toContain('/assets/yaml-AAAAAAAA.js: answered')
})

test('a download cut short is tried again, and named if it never finishes', async () => {
  live = await build('AAAAAAAA')
  answers['/assets/yaml-AAAAAAAA.js'] = { status: 200, cutShort: 2 }
  expect(await keep(await build('BBBBBBBB'))).toMatchObject({
    kept: OLD,
    problems: [],
  })
  answers['/assets/yaml-AAAAAAAA.js'] = { status: 200, cutShort: 9 }
  const { kept, problems } = await keep(await build('CCCCCCCC'))
  expect(kept).toEqual(OLD.filter((n) => !n.startsWith('yaml')))
  expect(problems).toHaveLength(1)
  expect(problems[0]).toContain('/assets/yaml-AAAAAAAA.js: ')
})

test('a live site that is down, or names no built files, is a warning', async () => {
  live = path.join(root, 'nothing')
  const dir = await build('BBBBBBBB')
  expect((await keep(dir)).problems).toEqual([
    'the live pages name no built files',
  ])
  answers['/'] = answers['/rate'] = { status: 522 }
  const down = await keep(dir)
  expect(down.kept).toEqual([])
  expect(down.problems.sort()).toEqual([
    '/: answered 522',
    '/rate: answered 522',
  ])
  expect(keptLines(down).warning).toMatch(
    /^NOT ALL OF THE PREVIOUS BUILD'S FILES WERE KEPT/,
  )
})

test('only names with a content hash in this site’s /assets count', () => {
  expect(
    hashedNames(
      `src="/assets/app-Dk6Sqep_.js" url(/assets/font-AbCd1234.woff2) "assets/a-b-DqD0-9_-.css" "/assets/logo.svg" "/pages.css" "https://x.com/assets/doc-12345678.pdf" "../assets/up-12345678.js"`,
    ),
  ).toEqual(['app-Dk6Sqep_.js', 'font-AbCd1234.woff2', 'a-b-DqD0-9_-.css'])
})

test('the site deploy keeps the old files after the build and before the upload', async () => {
  const { scripts } = JSON.parse(
    await readFile(path.join(ROOT, 'package.json'), 'utf8'),
  ) as { scripts: Record<string, string> }
  expect(scripts['site:deploy']).toMatch(
    /^yarn site:build && node scripts\/keep-old-assets\.ts && .*wrangler deploy/,
  )
})

import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import {
  dealsProblems,
  parseArchiveArgs,
  PREVIEW_MARKER,
  type DealsExtension,
} from '../scripts/ios-archive.ts'
import { fixtureFor, patched } from '../scripts/ios-deals-pages.ts'
import { fixture, readPage, readerSource } from './fixtures/deals/page.ts'
import { ROOT } from './helpers.ts'

const APP = path.join(ROOT, 'ios/earnrate')
const swiftIn = (folder: string) =>
  readdirSync(path.join(APP, folder), { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.swift'))
    .map((f) => path.join(folder, f))

test.each([...swiftIn('earnrateDeals'), ...swiftIn('DealsShared')])(
  '%s has no way to reach the network',
  (file) => {
    expect(readFileSync(path.join(APP, file), 'utf8')).not.toMatch(
      /URLSession|URLRequest|NSURLConnection|import (?:WebKit|Network|SafariServices)\b|WKWebView|\bNW[A-Z]\w+|CFNetwork|CFStream|CFSocket|\bsocket\(|AsyncImage|contentsOf: *URL\(string|String\(contentsOf|\.open\(|openURL/,
    )
  },
)

test('is offered for one web page, and only reads it', () => {
  const plist = readFileSync(path.join(APP, 'earnrateDeals-Info.plist'), 'utf8')
  const rule = /NSExtensionActivationRule<\/key>\s*<dict>([\s\S]*?)<\/dict>/
  expect(rule.exec(plist)?.[1]?.replaceAll(/\s+/g, '')).toBe(
    '<key>NSExtensionActivationSupportsWebPageWithMaxCount</key><integer>1</integer>',
  )
  expect(plist).toMatch(
    /NSExtensionJavaScriptPreprocessingFile<\/key>\s*<string>PageReader</,
  )
})

describe('made-up pages in the simulator', () => {
  const local = (name: string) => `http://localhost:8791/${name}`

  test('nothing in the app or the extension reads a local page', () => {
    const files = readdirSync(APP, { recursive: true, encoding: 'utf8' })
      .filter((f) => !f.startsWith('DerivedData'))
      .filter((f) => /^(earnrateDeals|DealsShared)|\.(js|plist)$/.test(f))
      .filter((f) => /\.\w+$/.test(f))
    expect(files).toContain('DealsShared/PageReader.js')
    for (const f of files)
      expect(readFileSync(path.join(APP, f), 'utf8'), f).not.toMatch(
        /localhost|127\.0\.0\.1/,
      )
    expect(readPage(fixture('chase.html'), local('chase')).json).toBe(
      '{"v":1,"bank":null}',
    )
  })

  test('a patched simulator build reads them as the bank they name', () => {
    const script = patched(readerSource)
    const bank = (address: string) =>
      readPage(fixture('chase.html'), address, script).sent.bank
    expect(bank(local('chase'))).toBe('chase')
    expect(bank(local('usbank-barely-loaded'))).toBe('usbank')
    expect(bank(local('recipes'))).toBeNull()
    expect(bank('https://secure.chase.com/offers')).toBe('chase')
    expect(bank('https://example.com/chase')).toBeNull()
    expect(patched(script)).toBe(script)
  })

  test('serves only the made-up pages', () => {
    expect(fixtureFor('/chase')).toMatch(/chase\.html$/)
    expect(fixtureFor('/usbank-signed-out')).toMatch(/deals\/signed-out\.html$/)
    expect(fixtureFor('/../page')).toBeNull()
    expect(fixtureFor('/nothing')).toBeNull()
  })
})

describe('a build for people', () => {
  const reader = Buffer.from(readerSource)
  const right: DealsExtension = {
    files: {
      earnrateDeals: Buffer.from('binary'),
      'Info.plist': Buffer.from(''),
      'PageReader.js': reader,
      'PrivacyInfo.xcprivacy': Buffer.from(''),
    },
    id: 'dev.earnrate.app.deals',
    point: 'com.apple.share-services',
    script: 'PageReader',
    groups: ['group.dev.earnrate.app'],
    version: { version: '1.9', build: '90' },
  }
  const app = { version: '1.9', build: '90' }
  const problems = (change: Partial<DealsExtension>) =>
    dealsProblems({ ...right, ...change }, reader, app)

  test('passes with the extension as it should be', () => {
    expect(problems({})).toEqual([])
    expect(problems({ groups: null })).toEqual([])
  })

  test.each<[string, Partial<DealsExtension>, string]>([
    ['bundle id', { id: 'dev.earnrate.deals' }, 'bundle id'],
    ['kind', { point: 'com.apple.ui-services' }, 'not a share one'],
    ['page script', { script: 'PageReaderLocal' }, 'page script'],
    ['App Group', { groups: [] }, 'group.dev.earnrate.app'],
    [
      'privacy manifest',
      { files: { 'PageReader.js': reader } },
      'PrivacyInfo.xcprivacy',
    ],
    [
      'second script',
      { files: { ...right.files, 'Other.js': reader } },
      'second script',
    ],
    [
      'debug string',
      {
        files: { ...right.files, earnrateDeals: Buffer.from('\0localhost\0') },
      },
      'debug string localhost',
    ],
    [
      'version',
      { version: { version: '1.8.3', build: '90' } },
      "It's 1.8.3 (90), the app 1.9 (90)",
    ],
    [
      'build number',
      { version: { version: '1.9', build: '89' } },
      "It's 1.9 (89), the app 1.9 (90)",
    ],
  ])('stops on a wrong %s', (_, change, words) => {
    expect(problems(change).join()).toContain(words)
  })

  test('stops on the simulator script and on no extension at all', () => {
    const files = {
      ...right.files,
      'PageReader.js': Buffer.from(patched(readerSource)),
    }
    expect(problems({ files })).toEqual([
      "Its PageReader.js isn't the one in the source",
      'PageReader.js holds the debug string localhost',
    ])
    expect(dealsProblems(null, reader, app)).toHaveLength(1)
  })

  test('stops when neither the app nor the extension has a version', () => {
    const none = { version: null, build: null }
    expect(dealsProblems({ ...right, version: none }, reader, none)).toEqual([
      "It's no version (no build), the app no version (no build)",
    ])
  })

  test.each([[''], [PREVIEW_MARKER]])(
    'an archive with a wrong extension never uploads (%s)',
    (binary) => {
      const dir = mkdtempSync(path.join(tmpdir(), 'deals-upload-'))
      const bin = path.join(dir, 'bin')
      const called = path.join(dir, 'called')
      const archived = path.join(dir, 'a.xcarchive')
      const product = path.join(archived, 'Products/Applications/earnrate.app')
      mkdirSync(bin)
      mkdirSync(product, { recursive: true })
      writeFileSync(path.join(product, 'earnrate'), binary)
      writeFileSync(
        path.join(bin, 'xcodebuild'),
        `#!/bin/sh\ntouch '${called}'\n`,
        { mode: 0o755 },
      )
      const result = spawnSync(
        process.execPath,
        [
          path.join(ROOT, 'scripts/ios-archive.ts'),
          'upload',
          archived,
          '--testflight-only',
        ],
        {
          encoding: 'utf8',
          env: { ...process.env, PATH: `${bin}:${process.env.PATH ?? ''}` },
        },
      )
      expect(existsSync(called)).toBe(false)
      expect(result.stderr).toContain('No share extension')
      expect(result.status).toBe(1)
    },
  )

  test('yarn ios:archive check takes an archive or an app', () => {
    expect(parseArchiveArgs(['check', 'earnrate.app'])).toEqual({
      command: 'check',
      archive: 'earnrate.app',
    })
  })
})

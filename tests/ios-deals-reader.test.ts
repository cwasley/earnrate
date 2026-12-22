import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'
import { saveDeals, useCatalog } from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import {
  CHASE,
  USBANK,
  fixture,
  readPage,
  readerSource,
} from './fixtures/deals/page.ts'
import {
  CHASE as CHASE_CARD,
  USBANK as USBANK_CARD,
  WALLET,
} from './golden/deals-fixtures.ts'

const SHARED = path.join(import.meta.dirname, '../ios/earnrate/DealsShared')
const PAGES = readdirSync(path.join(import.meta.dirname, 'fixtures/deals'))
  .filter((f) => f.endsWith('.html'))
  .sort()
const catalog = await loadCatalog()
const swiftFiles = readdirSync(SHARED).filter(
  (f) => f.endsWith('.swift') && f !== 'DealsInbox.swift',
)

// Made up, and planted in the pages: none may come out the other end.
const PLANTED = /918273645546|4821|4000|5678|9010|hunter|jordan\.sample/i
const PLANTED_WORDS = /Jordan|Sample|4,212|balance|accountId|https?:|\.com/i

const addressOf = (file: string) => (file.startsWith('usbank') ? USBANK : CHASE)
const MORE = "More terms on the bank's page."
const page = (body: string) =>
  `<!doctype html><html lang="en"><body>${body}</body></html>`

describe('the page script', () => {
  test.each(PAGES)('reads %s once and touches nothing', (file) => {
    const { forbidden, calls, sent, json } = readPage(
      fixture(file),
      addressOf(file),
    )
    expect(forbidden).toEqual([])
    expect(calls).toBe(1)
    expect(sent.failed).toBeUndefined()
    expect(json).not.toMatch(PLANTED)
    expect(json).not.toMatch(/https?:|accountId/)
  })

  test('has no step that changes, moves, stores or sends anything', () => {
    // Its one look at a search box: whether it's empty.
    const [before = '', after = '', ...more] = readerSource
      .replaceAll(/^\s*\/\/.*$/gm, '')
      .split('if (visible && el.value) out.push(')
    expect(after).not.toBe('')
    expect(more).toEqual([])
    expect(before + after).not.toMatch(
      /finalize|\.click|scroll|dispatchEvent|\.focus|\.submit|fetch|XMLHttp|sendBeacon|WebSocket|localStorage|sessionStorage|indexedDB|cookie|innerHTML|setAttribute|appendChild|insert|\.remove|\.style|location\s*=|\.href|\.search\b|\.value\b|setTimeout|MutationObserver|eval|import|new Image|navigator|history/,
    )
  })

  test.each([
    ['new Image()', 'Image'],
    ['navigator.sendBeacon("/x")', 'navigator'],
    ['history.back()', 'history'],
    ['fetch("/x")', 'fetch'],
    ['localStorage.x = 1', 'localStorage'],
    ['document.title', 'document.title'],
  ])('the test page notices %s inside try/catch', (use, name) => {
    const source = readerSource.replace(
      'function readPage() {',
      `function readPage() {\n  try { ${use} } catch {}\n`,
    )
    expect(readPage(fixture('chase.html'), CHASE, source).forbidden).toEqual([
      name,
    ])
  })

  test.each([
    ['<input type="search" />', false],
    ['<input type="search" placeholder="Search deals" />', false],
    ['<input value="Harbor Drug" />', true],
    ['<input placeholder="Search deals" value="Harbor Drug" />', true],
    ['<input style="display: none" value="Harbor Drug" />', false],
  ])('%s is a typed search: %s, and never what', (box, typed) => {
    const { json, forbidden } = readPage(page(`<main>${box}</main>`), USBANK)
    expect(forbidden).toEqual([])
    expect(json.includes('["search",{"aria-checked":"true"},[]]')).toBe(typed)
    expect(json).not.toContain('Harbor Drug')
  })

  test('names, balances and card digits in the page frame are not taken', () => {
    const frame = (tag: string) =>
      `<${tag}><p>Jordan Sample</p><p>$4,212.77</p><button aria-label="Hello Jordan">Sign out</button></${tag}>`
    const { json } = readPage(
      page(
        `${['header', 'nav', 'aside', 'footer'].map(frame).join('')}<div role="banner"><p>Jordan Sample</p></div><main><header><p>Hi Jordan</p></header><p>Card ending in 482</p><p>Visa 482</p><p>(-4821)</p></main>`,
      ),
      CHASE,
    )
    expect(json).not.toMatch(/Jordan|Sample|212|482/)
    expect(json).toMatch(/Sign out/)
  })

  test('a page of 26,000 elements is cut short', () => {
    const sent = (n: number) =>
      readPage(page('<i title="a"></i>'.repeat(n)), CHASE).sent
    expect(sent(24_000).cutShort).toBe(false)
    expect(sent(26_000)).toMatchObject({ cutShort: true })
    expect(JSON.stringify(sent(26_000).tree).split('"i"')).toHaveLength(25_000)
  })

  test.each([
    'https://chase.com/offers',
    'https://secure.chase.com/offers',
    'https://onlinebanking.usbank.com/deals',
  ])('reads %s', (address) => {
    expect(readPage(fixture('chase.html'), address).sent.tree).toBeDefined()
  })

  test.each([
    'https://chase.com.example.com/offers',
    'https://notchase.com/offers',
    'https://example.com/chase.com',
    'https://usbank.com.example.org/',
    'https://myusbank.com/',
    'http://secure.chase.com/offers',
    'https://global.americanexpress.com/offers/eligible',
    'https://www.bankofamerica.com/',
    'https://earnrate.dev/',
  ])('takes nothing from %s', (address) => {
    expect(readPage(fixture('chase.html'), address).json).toBe(
      '{"v":1,"bank":null}',
    )
  })
})

test('the readers keep, log and send nothing', () => {
  for (const f of swiftFiles)
    expect(readFileSync(path.join(SHARED, f), 'utf8')).not.toMatch(
      /URLSession|import (?:WebKit|Network|OSLog|os)\b|UserDefaults|FileManager|\bprint\(|NSLog|Logger|\.write\(/,
    )
})

interface Deal {
  store: string
  amount: string
  terms: string | null
  ends: string | null
  added: boolean | null
  channel: 'online' | 'in_store' | null
}
interface Page {
  format: 1
  bank: string
  page: string
  status: string
  pageSays: number | null
  deals: Deal[]
}
interface Refusal {
  format: 1
  refused: string
  bank: string | null
  read: number
  unreadable: number
  pageSays: number | null
}

const MAIN = `import Foundation

let input = String(data: FileHandle.standardInput.readDataToEndOfFile(), encoding: .utf8)!
let loose = CommandLine.arguments.contains("loose")
  ? BankRules(countsRepeats: false, needsTileMark: false, needsCount: false, everything: ChaseReader.rules.everything) : nil
let read = DealsReader.read(input, rules: loose)
if CommandLine.arguments.contains("end") {
  if case .page(let page) = read { print(page.status, page.deals.count, page.reachedEnd ? "all here" : "maybe more") }
  exit(0)
}
let output = try JSONEncoder().encode(read)
FileHandle.standardOutput.write(output)
`

describe.skipIf(process.platform !== 'darwin')(
  'the Swift readers (skipped without macOS: run by the Mac job in CI)',
  () => {
    let program = ''

    beforeAll(() => {
      useCatalog(catalog)
      const dir = mkdtempSync(path.join(tmpdir(), 'deals-reader-'))
      const main = path.join(dir, 'main.swift')
      writeFileSync(main, MAIN)
      program = path.join(dir, 'reader')
      execFileSync('xcrun', [
        'swiftc',
        '-swift-version',
        '5',
        '-warnings-as-errors',
        '-o',
        program,
        ...swiftFiles.map((f) => path.join(SHARED, f)),
        main,
      ])
    }, 120_000)

    const parse = (json: string, ...args: string[]) =>
      execFileSync(program, args, { input: json, encoding: 'utf8' })
    const read = (html: string, address = CHASE) => {
      const { forbidden, json } = readPage(html, address)
      expect(forbidden).toEqual([])
      return JSON.parse(parse(json)) as Page | Refusal
    }
    const deals = (html: string, address = CHASE) => {
      const out = read(html, address)
      if (!('deals' in out)) throw new Error(`refused: ${out.refused}`)
      return out
    }
    const refused = (html: string, address = CHASE) => {
      const out = read(html, address)
      if ('deals' in out) throw new Error(`read ${String(out.deals.length)}`)
      return out
    }
    const byStore = (out: Page, key: 'added' | 'channel' | 'ends' | 'terms') =>
      Object.fromEntries(out.deals.map((d) => [d.store, d[key]]))

    // Boxes for the small cases, with stores named Shop A, Shop B and so on.
    const shop = (i: number) => `Shop ${String.fromCharCode(65 + i)}`
    const box = (i: number, extra = '', amount = '5% cash back') =>
      `<div class="commerce-tile"><p>${shop(i)}</p><p>${amount}</p>${extra}</div>`
    const boxes = (n: number) =>
      Array.from({ length: n }, (_, i) => box(i)).join('')
    const nameless = (n: number) =>
      '<div class="commerce-tile"><img src="x.png" /><p>5% cash back</p></div>'.repeat(
        n,
      )
    const tab = (text: string, on: boolean) =>
      `<button role="tab" aria-selected="${String(on)}">${text}</button>`
    const all = (n: number) => `<h2>All offers (${String(n)})</h2>`
    // One Chase tile, with whatever is in it.
    const tile = (inside: string) =>
      `<div class="commerce-tile">${inside}</div>`
    const one = (inside: string, address = CHASE) =>
      deals(grid(tile(inside)), address).deals
    const none = (inside: string, address = CHASE) =>
      refused(grid(tile(inside)), address)
    const grid = (html: string, head = '') =>
      page(`<main>${head}<div>${html}</div></main>`)

    test('Chase: every deal, its status, terms and end as written', () => {
      const out = deals(fixture('chase.html'))
      expect(out).toMatchObject({
        format: 1,
        bank: 'chase',
        page: 'offers',
        status: 'full',
        pageSays: 12,
      })
      expect(out.deals).toHaveLength(12)
      expect(byStore(out, 'added')).toEqual({
        'Fern Bakery': false,
        'Moss & Main Books': true,
        'Cobalt Kite Coffee': false,
        'Juniper Hound Supply': false,
        'Harbor Lane Hardware': true,
        'Little Owl Toyshop': null,
        'Quarry Road Cycles': false,
        'Saffron Table': true,
        'Willow Street Florist': false,
        'Tandem Fox Luggage': false,
        'North Pier Spectacles': true,
        'The Extraordinarily Long Winded Emporium of Handmade Lanterns, Kites, Teapots and Other Fine Things': false,
      })
      expect(out.deals.map((d) => d.amount)).toEqual([
        '10% cash back',
        '5% cash back',
        '$5 back',
        'Up to 15% cash back',
        '8% cash back',
        '$12.50 back',
        '3% cash back',
        '20% cash back',
        '10% cash back',
        '$20 back',
        '6% cash back',
        '4% cash back',
      ])
      expect(out.deals.filter((d) => d.ends).map((d) => d.ends)).toEqual([
        '12 days left',
        'Expires 12/31/2026',
      ])
      expect(byStore(out, 'terms')).toMatchObject({
        'Fern Bakery': null,
        'Harbor Lane Hardware': MORE,
        'Tandem Fox Luggage': `Spend $100 or more, get $20 back · ${MORE}`,
      })
      expect(byStore(out, 'channel')).toMatchObject({
        'Fern Bakery': null,
        'Juniper Hound Supply': 'online',
        'North Pier Spectacles': 'in_store',
      })
    })

    test('U.S. Bank: deals repeated across sections come back once', () => {
      const out = deals(fixture('usbank.html'), USBANK)
      expect(out).toMatchObject({
        bank: 'usbank',
        page: 'offers',
        status: 'partial',
        pageSays: null,
      })
      expect(out.deals).toHaveLength(10)
      expect(byStore(out, 'added')).toEqual({
        'Fern Bakery': false,
        'Tandem Fox Luggage': false,
        'Moss & Main Books': true,
        'Juniper Hound Supply': true,
        'Little Owl Toyshop': false,
        'Saffron Table': false,
        'Cobalt Kite Coffee': false,
        'Harbor Lane Hardware': null,
        'Quarry Road Cycles': true,
        'Willow Street Florist': false,
      })
      expect(byStore(out, 'ends')).toMatchObject({
        'Fern Bakery': 'Exp. Jan 15, 2027',
        'Tandem Fox Luggage': '9 days left',
        'Saffron Table': null,
      })
    })

    test('the engine gets every key, null when the page has no answer', () => {
      const out = deals(grid(box(0)))
      expect(out).toEqual({
        format: 1,
        bank: 'chase',
        page: 'offers',
        status: 'partial',
        pageSays: null,
        deals: [
          {
            store: 'Shop A',
            amount: '5% cash back',
            terms: null,
            ends: null,
            added: null,
            channel: null,
          },
        ],
      })
    })

    test.each(PAGES)('%s gives up no account details', (file) => {
      const out = JSON.stringify(read(fixture(file), addressOf(file)))
      expect(out).not.toMatch(PLANTED)
      expect(out).not.toMatch(PLANTED_WORDS)
    })

    test('digits are dropped again in Swift, and dates and prices kept', () => {
      const read = (line: string, store = 'Shop A') =>
        JSON.parse(
          parse(
            JSON.stringify({
              v: 1,
              bank: 'chase',
              tree: [
                'body',
                0,
                [['div', { tile: 'part' }, [store, '5% back', line]]],
              ],
            }),
          ),
        ) as Page | Refusal
      const line = (s: string) => {
        const out = read(s)
        const deal = 'deals' in out ? out.deals[0] : undefined
        return [deal?.terms, deal?.ends]
      }
      for (const card of [
        'On your card ending in 4821',
        'On your card ending in 482',
        'On your card ...4821',
        'On your card …4821',
        'On your card 4821',
        'On your card 4000 1234 5678 9010',
        'On your card 123-45-6789',
      ])
        expect(line(card)).toEqual([MORE, null])
      expect(line('Min. purchase $1,250')).toEqual([
        'Min. purchase $1,250',
        null,
      ])
      for (const ends of [
        'Ends 12-31-2026',
        'Ends 2026-12-31',
        'Ends Dec 2026',
        'Ends in 12 days',
      ])
        expect(line(ends)).toEqual([null, ends])
      expect(read('', 'Shop 918273645546')).toMatchObject({
        refused: 'nothing',
      })
    })

    test('a frame of the same site and an open shadow root are read', () => {
      expect(deals(fixture('chase-frame.html')).deals).toHaveLength(12)
      const shadow = `<x-tile class="commerce-tile"><template shadowrootmode="open"><p>Shop A</p><p>5% cash back</p></template></x-tile>`
      expect(deals(grid(shadow)).deals).toHaveLength(1)
    })

    test("a frame Safari won't open is refused", () => {
      const html = page('<iframe src="https://example.com/offers"></iframe>')
      expect(refused(html).refused).toBe('nothing')
    })

    test('a half loaded page is partial and a barely loaded one is refused', () => {
      const half = deals(fixture('chase-half.html'))
      expect([half.status, half.pageSays]).toEqual(['partial', 12])
      expect(half.deals).toHaveLength(8)
      expect(refused(fixture('usbank-barely-loaded.html'), USBANK)).toEqual({
        format: 1,
        refused: 'too_little',
        bank: 'usbank',
        read: 3,
        unreadable: 0,
        pageSays: null,
      })
    })

    test("the page's own count: only a match is full, under half is refused", () => {
      const of = (n: number) => read(grid(boxes(n), all(10)))
      expect(of(10)).toMatchObject({ status: 'full', pageSays: 10 })
      expect(of(9)).toMatchObject({ status: 'partial', pageSays: 10 })
      expect(of(5)).toMatchObject({ status: 'partial' })
      expect(of(4)).toMatchObject({ refused: 'too_little', read: 4 })
    })

    test('one unreadable box is partial, over half is refused', () => {
      const mix = (good: number, bad: number) =>
        read(grid(boxes(good) + nameless(bad), all(good)))
      expect(mix(9, 0)).toMatchObject({ status: 'full' })
      expect(mix(9, 1)).toMatchObject({ status: 'partial' })
      expect(mix(5, 5)).toMatchObject({ status: 'partial' })
      expect(mix(4, 5)).toMatchObject({ refused: 'too_little', unreadable: 5 })
    })

    test.each([
      ['no count', ''],
      ['a spinner', `${all(5)}<p>Loading more offers</p>`],
      ['a button for more', `${all(5)}<button>See more offers</button>`],
      ['another number of offers', '<p>86 offers</p>'],
      ['the same number, not said to be all', '<p>5 offers</p>'],
      ['a number beside the All tab', `${tab('All', true)}<p>5 offers</p>`],
      ['the number shown', `${tab('All offers', true)}<p>Showing 5 offers</p>`],
      [
        "a section's own count",
        `${tab('All offers', true)}<h2>New this week</h2><p>5 offers</p>`,
      ],
      ['a line nothing here knows', `${all(5)}<p>Only the best ones</p>`],
      ['a typed search', `<input type="search" value="shop" />${all(5)}`],
      [
        'a frame that would not open',
        `${all(5)}<iframe src="https://example.com/x"></iframe>`,
      ],
      [
        'a filter in a sidebar',
        `<aside><p>Filtered by Dining</p><button>Clear filters</button></aside>${all(5)}`,
      ],
      [
        'a search in a header',
        `<header><p>5 results for shop</p></header>${all(5)}`,
      ],
      ['a filter in a menu', `${all(5)}<nav><p>1 filter applied</p></nav>`],
      [
        'more to show in a footer',
        `${all(5)}<footer><button>Show more</button></footer>`,
      ],
      ['more to load in a menu', `${all(5)}<nav><b>Load more</b></nav>`],
      [
        'pages in a menu',
        `${all(5)}<nav aria-label="Pages"><a href="1">1</a><a href="2">2</a><button aria-label="Go to page 2">›</button></nav>`,
      ],
      ['a page of pages', `${all(5)}<p>Page 1 of 5</p>`],
      ['a next page', `${all(5)}<nav><a href="/2">Next</a></nav>`],
      [
        'a tab that is off, beside a category',
        `${tab('All (86)', false)}${tab('Dining (5)', true)}`,
      ],
      ['a category that is on', `${all(5)}${tab('Dining (5)', true)}`],
      [
        'a category that is on in the page frame',
        `<nav>${tab('Dining', true)}</nav>${all(5)}`,
      ],
      ['a pressed filter', `${all(5)}<b aria-pressed="true">Dining</b>`],
      [
        'a checked filter',
        `${all(5)}<label><input type="checkbox" checked />Online</label>`,
      ],
      [
        'a chosen category',
        `${all(5)}<select><option>All</option><option selected>Dining</option></select>`,
      ],
      ['a search', `${all(5)}<p>Results for shop</p>`],
      ['a filter to clear', `${all(5)}<button>Clear filters</button>`],
      ['only the added heading', '<h2>Added offers (5)</h2>'],
      ['counts that disagree', `${all(5)}<p>86 offers</p>`],
    ])('five boxes under %s are partial', (_name, head) => {
      const out = deals(grid(boxes(5), head))
      expect(out).toMatchObject({ page: 'offers', status: 'partial' })
      expect(out.deals.map((d) => d.added)).toEqual(Array(5).fill(null))
    })

    test('a count over a thousand is read whole', () => {
      expect(read(grid(boxes(5), '<h2>All offers (1,086)</h2>'))).toMatchObject(
        { refused: 'too_little', pageSays: 1086 },
      )
    })

    test.each([
      ['a heading', all(5)],
      ['a sentence', '<p>Showing all 5 offers</p>'],
      ['a tab that is on', tab('All (5)', true) + tab('Dining (3)', false)],
      ['a search not typed in', `<input type="search" />${all(5)}`],
      [
        'the footer of the list',
        `${all(5)}<footer><a href="/p">Privacy</a><p>Member FDIC</p></footer>`,
      ],
      [
        'a radio button',
        `<label><input type="radio" checked />All</label>${all(5)}`,
      ],
      ['the list first', `<select><option>All</option></select>${all(5)}`],
    ])('five boxes and %s counting all five are full', (_name, head) => {
      expect(deals(grid(boxes(5), head)).status).toBe('full')
    })

    test("the bank's rules can be loosened in one place", () => {
      const plain = Array.from(
        { length: 3 },
        (_, i) => `<div><p>${shop(i)}</p><p>5% cash back</p></div>`,
      ).join('')
      const loose = (head: string) =>
        JSON.parse(
          parse(readPage(grid(plain, head), CHASE).json, 'loose'),
        ) as Page
      expect(loose(tab('All', true))).toMatchObject({ status: 'full' })
      expect(loose(`${tab('All', true)}<p>86 offers</p>`)).toMatchObject({
        status: 'partial',
      })
      expect(loose('')).toMatchObject({ status: 'partial' })
      expect(loose('').deals).toHaveLength(3)
    })

    test('a count in the labels, "1 of 10", is the page\'s own count too', () => {
      const of = (n: number) =>
        read(
          grid(
            Array.from(
              { length: n },
              (_, i) =>
                `<button class="commerce-tile" aria-label="${String(i + 1)} of 10 ${shop(i)} 5% cash back"></button>`,
            ).join(''),
            tab('All', true),
          ),
        )
      expect(of(10)).toMatchObject({ status: 'full', pageSays: 10 })
      expect(of(6)).toMatchObject({ status: 'partial', pageSays: 10 })
      expect(of(4)).toMatchObject({ refused: 'too_little', read: 4 })
    })

    test('repeated deals are full only under a count of them all', () => {
      const section = (name: string, count: number, shown: number[]) =>
        `<section><h2>${name} (${String(count)})</h2>${shown.map((i) => box(i)).join('')}</section>`
      const every = Array.from({ length: 10 }, (_, i) => i)
      const load = (last: number[], head = '') =>
        read(
          page(
            `<main>${head}${section('Ending soon', 4, [0, 1, 2, 3])}${section('Picked for you', 4, [2, 3, 4, 5])}${section('More to explore', 10, last)}</main>`,
          ),
          USBANK,
        )
      for (const [head, status] of [
        ['', 'partial'],
        ['<h1>Cash back deals (18)</h1>', 'partial'],
        ['<p>Showing 18 of 18</p>', 'partial'],
        ['<h1>All deals (18)</h1>', 'partial'],
        ['<h1>All deals (10)</h1>', 'full'],
      ] as const) {
        const out = load(every, head)
        expect(out).toMatchObject({ status, pageSays: null })
        expect('deals' in out && out.deals).toHaveLength(10)
        expect(load(every.slice(0, 5), head)).toMatchObject({
          status: 'partial',
          pageSays: null,
        })
      }
    })

    test('a repeat never stands in for a deal that did not load', () => {
      const label = (at: number, i: number) =>
        `<button class="commerce-tile" aria-label="${String(at)} of 10 ${shop(i)} 5% cash back"></button>`
      const seven = Array.from({ length: 7 }, (_, i) => label(i + 1, i)).join(
        '',
      )
      const again = `<div>${label(1, 0)}${label(2, 1)}${label(3, 2)}</div>`
      expect(read(grid(seven + again, all(10)))).toMatchObject({
        status: 'partial',
        pageSays: null,
      })
    })

    test('a repeat never hides a gap, told as one deal or as two', () => {
      const li = (i: number, extra = '') =>
        `<li><h3>${shop(i)}</h3><p>5% cash back</p>${extra}</li>`
      const load = (first: string, last: string, head = '') =>
        deals(
          page(
            `<main>${head}<h2>Ending soon</h2><ul>${first}</ul><h2>All deals (4)</h2><ul>${last}</ul></main>`,
          ),
          USBANK,
        )
      const three = li(0) + li(1) + li(2)
      expect(load(li(0), three).status).toBe('partial')
      expect(load(li(0), three, tab('All (4)', true)).status).toBe('partial')
      expect(load(li(0), three + li(3)).status).toBe('full')
      const twice = load(
        li(0, '<p>9 days left</p>'),
        li(0, '<p>Exp. Jan 1, 2027</p>') + li(1) + li(2),
      )
      expect([twice.deals.length, twice.status]).toEqual([4, 'partial'])
    })

    test('filters with counts are not sections of deals', () => {
      const chips = ['Dining (40)', 'Travel (30)', 'Home (20)']
        .map((c) => `<button>${c}</button>`)
        .join('')
      for (const head of [chips + all(10), all(10) + chips]) {
        const out = deals(grid(boxes(10), head))
        expect([out.status, out.pageSays]).toEqual(['full', 10])
      }
    })

    test('a page of thousands of boxes stops early and is partial', () => {
      const many = Array.from(
        { length: 6000 },
        (_, i) =>
          `<div class="commerce-tile"><h3>Shop ${'ABCDEFGHIJ'.charAt(i % 10)}${String(i)}</h3><p>5% cash back</p><p>Online only</p></div>`,
      ).join('')
      const { json } = readPage(grid(many, all(6000)), CHASE)
      const start = performance.now()
      const out = JSON.parse(parse(json)) as Page
      expect(performance.now() - start).toBeLessThan(10_000)
      expect(out.status).toBe('partial')
      expect(out.deals).toHaveLength(1500)
    }, 30_000)

    test.each([
      ['letters', 'a'],
      ['commas and digits', '1,'],
      ['a mask', 'x'],
      ['dots', '.'],
      ['an address', 'a@'],
      ['account words', 'number-'],
      ['digits', '7'],
      ['dollars', '$1'],
    ])('a long run of %s takes no time', (_name, part) => {
      const run = part.repeat(100_000 / part.length)
      const start = performance.now()
      for (const html of [
        grid(boxes(3), `<p>${run}</p>`),
        grid(boxes(3), `<p>${run.slice(0, 999)}</p>`.repeat(100)),
        grid(boxes(3), `<header><p>${run}</p></header>`),
        grid(boxes(3) + `<b aria-label="${run}"></b>`),
      ])
        expect(deals(html)).toMatchObject({ status: 'partial' })
      expect(performance.now() - start).toBeLessThan(4000)
    })

    test('a page of lines before its deals takes no time', () => {
      const html = grid(boxes(3).repeat(200), '<p>Some words</p>'.repeat(6000))
      const { json } = readPage(html, CHASE)
      const start = performance.now()
      expect(JSON.parse(parse(json))).toMatchObject({ page: 'offers' })
      expect(performance.now() - start).toBeLessThan(4000)
    })

    test('counts too big to add up are refused', () => {
      const heads = [
        '9,000,000,000,000,000,000',
        '900,000,000,000,000,000',
        '99,999,999,999,999,999,999',
      ]
      for (const n of heads)
        expect(
          refused(grid(boxes(3), `<h2>Points (${n})</h2><h2>Miles (${n})</h2>`))
            .refused,
        ).toBe('too_little')
    })

    test('a Chase redesign with renamed parts is refused', () => {
      expect(refused(fixture('chase-redesign.html'))).toMatchObject({
        refused: 'nothing',
        unreadable: 11,
      })
    })

    test('a redesign with no box per deal is refused, never paired up', () => {
      expect(refused(fixture('chase-no-boxes.html'))).toEqual({
        format: 1,
        refused: 'nothing',
        bank: 'chase',
        read: 0,
        unreadable: 12,
        pageSays: 12,
      })
    })

    test.each([
      [
        "a neighbor's amount",
        '<ul><li><p>Shop A</p></li><li><p>5% cash back</p></li></ul>',
      ],
      [
        "a neighbor's amount in tiles with buttons",
        '<div><p>Shop A</p><b class="commerce-tile-button">+</b></div><div><p>5% cash back</p><b class="commerce-tile-button">+</b></div>',
      ],
      [
        'two stores',
        '<div><p>Shop A</p><p>Shop B</p><p>5% cash back</p></div>',
      ],
      [
        'two amounts',
        '<div><p>Shop A</p><p>5% cash back</p><p>10% cash back</p></div>',
      ],
      [
        'a label that disagrees',
        '<div aria-label="Shop A 10% cash back"><p>Shop A</p><p>5% cash back</p></div>',
      ],
      ['a heading for a store', `<h2>Dining</h2>${nameless(1)}`],
      ['a heading over equal amounts', `<h2>Shop A</h2>${nameless(3)}`],
      [
        'an account balance',
        '<div><p>Rewards balance</p><p>$45.20</p><p>Cash back</p></div>',
      ],
      [
        'a name and a balance',
        '<div><p>Jordan Sample</p><p>$4,212.77</p><p>Back</p></div>',
      ],
      [
        'a small balance and a Back button',
        '<div><p>Jordan Sample</p><p>$12.50</p><button>Back</button></div>',
      ],
      [
        'a balance beside a Back link',
        '<div><p>Jordan Sample</p><p>$212.50 <a href="/">Back</a></p></div>',
      ],
      [
        'cash in an account',
        '<div><p>Jordan Sample</p><p>$45</p><p>Cash</p></div>',
      ],
      [
        'a tile labeled as an ad',
        '<div><p>Advertisement</p><p>Shop A</p><p>5% cash back</p></div>',
      ],
      [
        'a tile under an ad label',
        '<div><p>Sponsored</p><div><p>Shop A</p><p>5% cash back</p></div></div>',
      ],
    ])('makes no deal of %s', (_name, html) => {
      for (const address of [CHASE, USBANK]) {
        const marked = html.replaceAll('<div>', '<div class="commerce-tile">')
        expect(refused(grid(marked), address).refused).toBe('nothing')
      }
    })

    test("on Chase, only a tile with Chase's own mark is a deal", () => {
      const ad = '<div><p>Pretend Unlimited</p><p>Earn 1.5% cash back</p></div>'
      const out = deals(grid(boxes(3) + ad, all(3)))
      expect(out.deals.map((d) => d.store)).toEqual([
        'Shop A',
        'Shop B',
        'Shop C',
      ])
      expect(out.status).toBe('full')
      expect(refused(grid(ad)).refused).toBe('nothing')
    })

    test.each([
      ['cents', '$12<sup>50</sup> back'],
      ['round cents', '$5<sup>00</sup> back'],
      ['cents and a line below', '$12<sup>50</sup></p><p>back'],
      ['cents in a block', '$12</p><p>50</p><p>back'],
      ['cents in a block with the word', '$12</p><p>50 back'],
      ['a first digit in a block', '1</p><p>5% cash back'],
      ['digits of a percent', '1<span>5</span>% cash back'],
    ])('an amount with %s apart is not read', (_name, amount) => {
      for (const address of [CHASE, USBANK])
        expect(none(`<p>Shop A</p><p>${amount}</p>`, address).refused).toBe(
          'nothing',
        )
      const out = deals(
        grid(boxes(3) + tile(`<p>Shop E</p><p>${amount}</p>`), all(4)),
      )
      expect([out.status, out.deals.length]).toEqual(['partial', 3])
    })

    test.each([
      ['$12<sup>.50</sup> back', '$12.50 back'],
      ['$12.<sup>50</sup> back', '$12.50 back'],
      ['$<span>12</span> back', '$12 back'],
      ['<b>15</b>% cash back', '15% cash back'],
      ['Up to</p><p>15% cash back', 'Up to 15% cash back'],
      ['Up to</p><p>15%</p><p>cash back', 'Up to 15% cash back'],
    ])('%s is %s', (html, amount) => {
      expect(one(`<p>Shop A</p><p>${html}</p>`)[0]?.amount).toBe(amount)
    })

    test('an offer in steps is kept whole', () => {
      const steps = 'Spend $50, get $10 back. Spend $100, get $25 back.'
      expect(one(`<p>Shop A</p><p>${steps}</p>`)).toMatchObject([
        { store: 'Shop A', amount: steps, terms: steps },
      ])
      expect(none(`<p>Shop A</p><p>$25 back</p><p>${steps}</p>`).refused).toBe(
        'nothing',
      )
    })

    describe('which name is the store', () => {
      const logo = (name: string) => `<img src="x.png" alt="${name}" />`
      const amount = '<p>5% cash back</p>'
      const slogan = '<p>Fresh every day</p>'

      test('a slogan that is not the name on the logo is unreadable', () => {
        const inside = [
          (i: number) => `${logo(`${shop(i)} logo`)}${slogan}${amount}`,
          (i: number) =>
            `<div>${logo(shop(i))}</div><div>${slogan}${amount}</div>`,
          (i: number) =>
            `<div class="commerce-tile-logo">${logo(shop(i))}</div><div class="commerce-tile-info">${slogan}${amount}</div>`,
          (i: number) =>
            `<div>${logo(shop(i))}</div><h4>Restaurants</h4><div>${slogan}${amount}</div>`,
        ]
        for (const make of inside)
          for (const address of [CHASE, USBANK])
            expect(
              refused(
                grid([0, 1, 2].map((i) => tile(make(i))).join('')),
                address,
              ),
            ).toMatchObject({ refused: 'nothing', unreadable: 3 })
      })

      test('a logo that is one of the lines settles it', () => {
        for (const extra of [slogan, '<p>Pretend category</p>'])
          for (const html of [
            `${logo('Shop A logo')}<p>Shop A</p>${extra}${amount}`,
            `<div>${logo('Shop A')}</div><div>${extra}<h3>Shop A</h3>${amount}</div>`,
          ])
            expect(one(html)).toMatchObject([{ store: 'Shop A', terms: MORE }])
      })

      test('an extra line that may be a limit is kept', () => {
        for (const limit of [
          'Not for gift cards',
          'Cap of $50',
          'One per home',
        ])
          expect(
            one(`${logo('Shop A')}<p>Shop A</p><p>${limit}</p>${amount}`),
          ).toMatchObject([
            { store: 'Shop A', terms: limit.startsWith('Cap') ? MORE : limit },
          ])
      })

      test('a category never becomes the store, nor hides it', () => {
        for (const category of [
          'Restaurants',
          'Food & drink',
          'Home and garden',
          'Shopping',
        ]) {
          expect(none(`<p>${category}</p>${amount}`).refused).toBe('nothing')
          expect(one(`<p>Shop A</p><p>${category}</p>${amount}`)).toMatchObject(
            [{ store: 'Shop A' }],
          )
        }
      })

      test('a name that cannot be a store is never swapped for the next line', () => {
        const next = '<p>Gear for every trail</p>'
        for (const name of ['Sports &amp; Outdoors', 'Best Lantern Deals'])
          for (const html of [
            `${logo(`${name} logo`)}<h3>${name}</h3>${next}${amount}`,
            `<h3>${name}</h3>${next}${amount}`,
            `<p>${name}</p>${next}${amount}`,
            `<h3>${name}</h3><div>${next}${amount}</div>`,
            `${logo(`${name} logo`)}${next}${amount}`,
            `<i aria-label="${name} 5% cash back"></i>${next}${amount}`,
          ])
            for (const address of [CHASE, USBANK])
              expect(none(html, address)).toMatchObject({
                refused: 'nothing',
                unreadable: 1,
              })
      })

      test('a greeting is never a store', () => {
        for (const name of [
          'Hi Jordan',
          'Hello, Jordan',
          'Good morning Jordan',
        ])
          expect(none(`<h2>${name}</h2>${amount}`, USBANK).refused).toBe(
            'nothing',
          )
      })

      test('one line over different amounts is not a store', () => {
        const html = ['5%', '10%', '15%']
          .map((n) => tile(`${slogan}<p>${n} cash back</p>`))
          .join('')
        expect(refused(grid(html)).refused).toBe('nothing')
      })

      test('a tile header is not read, so its tile is not either', () => {
        const html = `<article class="commerce-tile"><header><h3>Shop A</h3></header>${slogan}${amount}</article>`
        expect(refused(grid(html)).refused).toBe('nothing')
        const long = `<div class="commerce-tile"><header><h3>Shop A</h3><p>Est. 1990</p><p>Downtown</p></header>${slogan}${amount}</div>`
        expect(
          refused(page(`<div>${all(1)}<div>${long}</div></div>`)),
        ).toMatchObject({
          refused: 'nothing',
          unreadable: 1,
        })
      })

      test.each(['1800Flowers', 'Studio 1893', 'Forever 21', '1-800-Pretend'])(
        '%s keeps its digits',
        (store) => {
          expect(one(`<p>${store}</p>${amount}`)[0]?.store).toBe(store)
        },
      )
    })

    test.each([
      'Valid for Jordan Sample only',
      'Valid online for JORDAN SAMPLE',
      'Expires 12/31/2026 for Jordan Sample',
      'Spend $50 or more, Jordan',
      'Min. purchase $40 on card ending in 482',
      'On your card ending in 482',
      'On your card, Jordan Sample',
      'On your card 4 8 2 1',
      'Expires 12/31/2026 4821',
    ])('a line that may name the person leaves only a mark: %s', (line) => {
      const [deal] = one(
        `<img src="x.png" alt="Shop A" /><p>Shop A</p><p>5% cash back</p><p>${line}</p>`,
      )
      expect(deal?.terms).toBe(MORE)
      expect(JSON.stringify(deal)).not.toMatch(/jordan|48|4 8/i)
    })

    test('ordinary terms and ends are kept as written', () => {
      for (const line of [
        'Spend $50 or more at Shop A, get $5 back',
        'Min. Purchase $40',
        'In-Store Only',
        'Valid Through January 5',
      ])
        expect(
          deals(
            grid(tile(`<p>Shop A</p><p>$5 back</p><p>${line}</p>`)),
          ).deals.map((d) => d.terms ?? d.ends),
        ).toEqual([line])
    })

    describe("nothing in a deal's box is dropped in silence", () => {
      const logo = '<img src="x.png" alt="Fern Bakery logo" />'
      const fern = (extra: string, amount = '10% cash back', label = '') =>
        `<div class="commerce-tile"${label && ` aria-label="${label}"`}>${logo}<h3>Fern Bakery</h3><p>${amount}</p>${extra}<button class="commerce-tile-button" aria-label="Get this"></button></div>`
      const only = (html: string) => {
        const out = deals(grid(html, all(1)))
        expect(out.status).toBe('full')
        return out.deals[0]
      }
      const saved = (html: string) => {
        const out = saveDeals({
          deals: null,
          share: deals(grid(html, all(1))),
          cardId: CHASE_CARD,
          wallet: WALLET,
          readOn: '2026-12-21',
          today: '2026-12-21',
        })
        return out.ok ? out.deals.deals[0] : undefined
      }
      const hidden = (text: string) =>
        `<span style="display: block; position: absolute; width: 1px; height: 1px">${text}</span>`

      test.each([
        'New customers',
        'First purchase',
        'First-time customers',
        'Select locations',
        'Participating locations',
        'Single use',
        'Redeemed',
        'You may only use this on a first order',
        'Offers for new customers only',
        'This deal is only for orders placed directly with the bakery at the counter and it does not cover gift cards, catering or orders placed through other apps',
        'Online at Fernbakery.com',
        'Valid until 1/31/2027 with a $50 minimum purchase',
      ])('a line is kept as written: %s', (line) => {
        expect(only(fern(`<p>${line}</p>`))?.terms).toBe(
          line === 'Redeemed' ? MORE : line,
        )
        expect(saved(fern(`<p>${line}</p>`))).toMatchObject({ unclear: true })
      })

      test.each([
        'In-store at Elm Street',
        'Online orders at ShopFern',
        'One-time use at Elm Plaza',
        'On your first order at ShopFern',
        `Not for ${'gift cards, '.repeat(60)}or fuel`,
        'x'.repeat(2000),
      ])('a line that is not safe to keep leaves a mark: %s', (line) => {
        expect(only(fern(`<p>${line}</p>`))?.terms).toBe(MORE)
        expect(saved(fern(`<p>${line}</p>`))).toMatchObject({
          terms: MORE,
          unclear: true,
        })
      })

      test('parts of an offer in elements of their own are kept', () => {
        expect(only(fern('<p>3 times</p>', '$5 cash back'))?.terms).toBe(
          '3 times',
        )
        expect(only(fern('<p>after 3 visits</p>', '$5 back'))?.terms).toBe(
          'after 3 visits',
        )
        expect(only(fern('', 'As much as</p><p>10% cash back'))).toMatchObject({
          amount: '10% cash back',
          terms: MORE,
        })
      })

      test('an end keeps only the date, and its line the rest', () => {
        const long =
          'Expires 1/31/2027. Minimum purchase of $50 is required and the most you can get back is $8. This deal can be used one time and cannot be combined with any other deal, and it must be paid directly with the bakery using the card on file.'
        expect(only(fern(`<p>${long}</p>`))).toMatchObject({
          ends: 'Expires 1/31/2027',
          terms: long,
        })
        const second = 'Valid until 1/31/2027 with a $50 minimum purchase'
        expect(
          only(fern(`<p>Expires 1/31/2027</p><p>${second}</p>`)),
        ).toMatchObject({ ends: 'Expires 1/31/2027', terms: second })
        expect(only(fern('<p>Expired</p>'))).toMatchObject({
          ends: 'Expired',
          terms: null,
        })
        expect(only(fern('<p>Ending soon</p>'))).toMatchObject({
          ends: 'Ending soon',
          terms: null,
        })
      })

      test('text for a screen reader is kept', () => {
        for (const html of [
          hidden('Minimum purchase $50'),
          '<i aria-label="Minimum purchase $50"></i>',
          '<i aria-description="Minimum purchase $50"></i>',
          '<svg><title>Minimum purchase $50</title></svg>',
        ])
          expect(only(fern(html))?.terms).toBe('Minimum purchase $50')
        expect(
          only(fern(`<p>Online only</p>${hidden('Minimum purchase $50')}`))
            ?.terms,
        ).toBe('Online only · Minimum purchase $50')
        expect(
          only(fern(`<i aria-label="${'a long story, '.repeat(30)}"></i>`))
            ?.terms,
        ).toBe(MORE)
      })

      test('what a label adds to the text is kept, and what it repeats is not', () => {
        const label = (text: string, extra = '', amount = '10% cash back') =>
          only(fern(extra, amount, text))?.terms
        const online = '<p>Online only</p>'
        expect(
          label('Fern Bakery 10% cash back, max $8, online only', online),
        ).toBe('Online only · max $8, online only')
        expect(label('Fern Bakery 10% cash back, new customers only')).toBe(
          'new customers only',
        )
        const spend = 'Fern Bakery, spend $50 or more, get $10 back'
        expect(label(spend, '', '$10 back')).toBe(spend)
        expect(label('Fern Bakery up to 10% cash back')).toBe(
          'Fern Bakery up to 10% cash back',
        )
        expect(
          label(
            '1 of 1 Fern Bakery, 10% cash back, 12 days left, online only',
            `${online}<p>12 days left</p>`,
          ),
        ).toBe('Online only')
      })

      test('a store known only from a label has to be all of its start', () => {
        const bare = (label: string) =>
          `<div class="commerce-tile" aria-label="${label}"><i></i></div>`
        expect(one(bare('Fern Bakery 10% cash back'))[0]?.store).toBe(
          'Fern Bakery',
        )
        for (const label of [
          'Fern Bakery, spend $50 or more, get $10 back',
          'Fern Bakery, new customers, 10% cash back',
        ])
          expect(none(bare(label)).refused).toBe('nothing')
      })

      test('controls, pictures and repeats add no terms', () => {
        for (const html of [
          '<button>Learn more</button>',
          '<button aria-label="Add Fern Bakery offer to card">Add offer</button>',
          '<button aria-label="Add Fern Bakery 10% cash back offer"></button>',
          '<a href="/x" aria-label="View details for Fern Bakery">Details</a>',
          '<p>New</p>',
          hidden('Opens in a new window'),
          hidden('Get 10% cash back at Fern Bakery'),
          '<svg><title>Plus icon</title></svg>',
        ])
          expect(only(fern(html))?.terms).toBeNull()
        expect(saved(fern(''))).toMatchObject({
          reward: { kind: 'percent', percent: 10 },
          unclear: false,
        })
      })

      test('text of a tile that its box does not take in is not lost', () => {
        const li = `<li><div><div>${logo}<h3>Fern Bakery</h3><p>10% cash back</p></div><p>New customers</p></div></li>`
        expect(
          refused(page(`<main><ul>${li}</ul></main>`), USBANK),
        ).toMatchObject({ refused: 'nothing', unreadable: 1 })
      })

      describe('a second amount in another part of the tile', () => {
        const offer = '<h3>Shop A</h3><p>5% cash back</p>'
        const cap =
          '<p>Earn 5% cash back on your purchase, with a $8.00 cash back maximum</p>'
        const spend = '<p>Spend $50 or more, get 5% cash back</p>'
        const slogan = '<p>Fresh every day</p>'
        const part = (html: string) =>
          `<div class="commerce-tile-part">${html}</div>`
        // The tile, then two that are fine.
        const tiles = (html: string): [string, string][] => [
          [grid(tile(html) + box(1) + box(2)), CHASE],
          ...['li', 'div'].map((tag): [string, string] => [
            page(
              `<main>${[html, box(1), box(2)].map((t) => `<${tag}>${t}</${tag}>`).join('')}</main>`,
            ),
            USBANK,
          ]),
        ]

        test.each([
          ['after it', part(offer) + part(cap)],
          ['deeper', part(part(offer)) + part(part(cap))],
          ['beside a logo', part(offer) + part(cap + logo)],
          [
            'far below',
            part(offer) + '<p>Some words</p>'.repeat(45) + part(cap),
          ],
          [
            'under a label',
            `<a aria-label="Shop A 5% cash back"></a>${part('<p>5% cash back</p>')}${part(cap)}`,
          ],
          ['beside a slogan', part(offer) + part(slogan + cap)],
          ['before it, with a slogan', part(slogan + cap) + part(offer)],
        ])('is never lost: %s', (_name, html) => {
          for (const [body, address] of tiles(html)) {
            const out = deals(body, address)
            expect(out.status).toBe('partial')
            expect(out.deals.map((d) => d.store)).toEqual(['Shop B', 'Shop C'])
          }
        })

        test('is never lost outside an article in a list item', () => {
          const li = `<li><article>${offer}</article>${part(cap)}</li>`
          expect(
            deals(
              page(`<main><ul>${li}<li>${box(1)}</li></ul></main>`),
              USBANK,
            ).deals.map((d) => d.store),
          ).toEqual(['Shop B'])
        })

        test('is kept in the terms when it repeats the first', () => {
          for (const [body, address] of tiles(part(offer) + part(spend)))
            expect(byStore(deals(body, address), 'terms')).toEqual({
              'Shop A': 'Spend $50 or more, get 5% cash back',
              'Shop B': null,
              'Shop C': null,
            })
        })

        test('never hides a switch that is off', () => {
          const off = '<div role="switch" aria-checked="false"></div>'
          for (const rest of [spend + off, slogan + spend + off, cap + off])
            for (const [body, address] of tiles(
              part(`${offer}<p>Added</p>`) + part(rest),
            ))
              expect(byStore(deals(body, address), 'added')).not.toMatchObject({
                'Shop A': true,
              })
        })

        test('is not taken from another tile', () => {
          const next = '<h3>Shop B</h3><p>Earn 10% cash back</p>'
          const list = `<ul><li>${offer}</li><li>${next}</li></ul>`
          expect(
            deals(page(`<main>${list}</main>`), USBANK).deals,
          ).toMatchObject([
            { store: 'Shop A', amount: '5% cash back', terms: null },
            { store: 'Shop B', amount: '10% cash back' },
          ])
          const ad = `<div>${next}</div>`
          for (const html of [box(0) + ad, ad + box(0)])
            expect(deals(grid(html, all(1)))).toMatchObject({
              status: 'full',
              deals: [{ store: 'Shop A', terms: null }],
            })
        })
      })
    })

    test('the pretend pages give dollars where their terms are understood', () => {
      for (const [file, address, card, unclear] of [
        [
          'chase.html',
          CHASE,
          CHASE_CARD,
          [
            'Harbor Lane Hardware',
            'Juniper Hound Supply',
            'Tandem Fox Luggage',
          ],
        ],
        ['usbank.html', USBANK, USBANK_CARD, ['Juniper Hound Supply']],
      ] as const) {
        const out = saveDeals({
          deals: null,
          share: deals(fixture(file), address),
          cardId: card,
          wallet: WALLET,
          readOn: '2026-12-21',
          today: '2026-12-21',
        })
        if (!out.ok) throw new Error(out.reason)
        expect(
          out.deals.deals
            .filter((d) => d.unclear)
            .map((d) => d.store)
            .sort(),
        ).toEqual(unclear)
      }
    })

    test('a label naming store and amount settles which line is the store', () => {
      const out = deals(
        grid(
          '<div class="commerce-tile" aria-label="1 of 1 Shop B 5% cash back"><p>Pretend tagline</p><p>Shop B</p><p>5% cash back</p></div>',
        ),
      )
      expect(out.deals.map((d) => d.store)).toEqual(['Shop B'])
    })

    test("Chase's added status comes only from its icon, its button or Added", () => {
      const status = (extra: string) =>
        deals(grid(box(0, extra))).deals.map((d) => d.added)
      expect(status('<i class="x commerce-tile-icon"></i>')).toEqual([true])
      expect(status('<i data-testid="commerce-tile-icon"></i>')).toEqual([true])
      expect(status('<i id="commerce-tile-icon-3"></i>')).toEqual([true])
      expect(status('<p>Added</p>')).toEqual([true])
      expect(
        status('<button class="commerce-tile-button">Added</button>'),
      ).toEqual([null])
      expect(status('<button class="commerce-tile-button"></button>')).toEqual([
        false,
      ])
      for (const unclear of [
        '',
        '<button>Add offer</button>',
        '<p>Not added</p>',
        '<p>Just added</p>',
        '<i class="commerce-tile-icon-wrapper"></i>',
        '<i class="commerce-tile-icon"></i><i class="commerce-tile-button"></i>',
        '<i class="commerce-tile-icon" style="display: none"></i>',
      ])
        expect(status(unclear)).toEqual([null])
    })

    test.each([
      'not yet added',
      'has not been added',
      "isn't added",
      'can be added to your card',
      'to be added',
      'once added',
      'not yet activated',
    ])('"%s" never means added', (words) => {
      const label = `aria-label="Shop A 5% cash back, ${words}"`
      const inside =
        '<img src="x.png" alt="Shop A" /><p>Shop A</p><p>5% cash back</p>'
      const button = '<b class="commerce-tile-button"></b>'
      const icon = '<b class="commerce-tile-icon"></b>'
      const added = (html: string, address = CHASE) =>
        deals(grid(html), address).deals.map((d) => d.added)
      const box = (mark: string) =>
        `<div class="commerce-tile" ${label}>${inside}${mark}</div>`
      expect(added(box(button))).toEqual([false])
      expect(added(box(''))).toEqual([null])
      expect(added(box(icon))).toEqual([null])
      expect(added(tile(`${inside}<p>${words}</p>`), USBANK)[0] ?? false).toBe(
        false,
      )
      expect(added(`<ul><li ${label}>${inside}</li></ul>`, USBANK)[0]).not.toBe(
        true,
      )
    })

    test('"added" with half of its sentence in the next element is unknown', () => {
      const shopA =
        '<img src="x.png" alt="Shop A" /><p>Shop A</p><p>5% cash back</p>'
      for (const said of [
        '<p>Not</p><p>added</p>',
        '<p>No longer</p><p>added</p>',
        '<p>Added</p><p>after purchase</p>',
      ])
        for (const address of [CHASE, USBANK])
          expect(one(shopA + said, address).map((d) => d.added)).toEqual([null])
      expect(
        one(`${shopA}<p>Online only</p><p>Added</p>`).map((d) => d.added),
      ).toEqual([true])
    })

    test('a Chase tile with no amount counts as unreadable', () => {
      const mark = '<b class="commerce-tile-button"></b>'
      const out = deals(
        grid(
          Array.from({ length: 4 }, (_, i) => box(i, mark)).join('') +
            `<div><p>Shop E</p><p>Surprise</p>${mark}</div>`,
        ),
      )
      expect([out.status, out.deals.length]).toEqual(['partial', 4])
    })

    test('U.S. Bank: a pressed heart is not an added deal', () => {
      const status = (extra: string) =>
        deals(grid(box(0, extra)), USBANK).deals.map((d) => d.added)
      const heart =
        '<button aria-label="Favorite" aria-pressed="true">♥</button>'
      expect(status(heart)).toEqual([null])
      expect(status(`${heart}<button>Activate</button>`)).toEqual([false])
      expect(status('<button aria-pressed="true">Activate</button>')).toEqual([
        null,
      ])
      expect(status('<button aria-pressed="true">Activated</button>')).toEqual([
        true,
      ])
      expect(status('<p>Activated</p><p>Activate</p>')).toEqual([null])
    })

    test('repeats that disagree on added leave it unknown', () => {
      const repeats = (...said: string[]) =>
        deals(
          grid(said.map((s) => box(0, `<p>${s}</p>`)).join('')),
          USBANK,
        ).deals.map((d) => d.added)
      expect(repeats('Activated', 'Activated')).toEqual([true])
      expect(repeats('Activated', 'Activate', 'Activated')).toEqual([null])
    })

    test.each([
      ['deal-activated-badge', true],
      ['isActivated', true],
      ['icon-check', null],
      ['activate-button', false],
      ['not-activated', false],
      ['not-added', false],
      ['is-added-false', false],
      ['unactivated', null],
      ['recently-added', null],
      ['show-when-activated', null],
      ['added-value-club', null],
      ['deal-added-value', null],
    ])('U.S. Bank: a part named %s means %s', (name, added) => {
      const html = `<p>Shop A</p><p>5% cash back</p><i class="${name}"></i>`
      expect(one(html, USBANK).map((d) => d.added)).toEqual([added])
    })

    describe('added comes only from a tile, never from its page', () => {
      const at = (path: string) => `https://secure.chase.com/x${path}`
      const tabs = (...names: [string, boolean][]) =>
        `<div role="tablist">${names.map(([t, on]) => tab(t, on)).join('')}</div>`
      const kind = (html: string, address = CHASE) => {
        const out = deals(html, address)
        return [out.page, out.status, ...out.deals.map((d) => d.added)]
      }
      const added = tabs(['Offers', false], ['Added (2)', true])

      test.each([
        ['the tab', added, CHASE],
        ["U.S. Bank's tab", tabs(['All', false], ['Activated', true]), USBANK],
        ['the heading', '<h2>Added offers (2)</h2>', CHASE],
        ['the address', '', at('/added')],
        ['the address and tab', added, at('#/added?id=9')],
      ])('an added page known by %s says nothing', (_name, head, address) => {
        expect(kind(grid(boxes(2), head), address)).toEqual([
          'offers',
          'partial',
          null,
          null,
        ])
      })

      test('only the tile with a mark of its own is added on the added tab', () => {
        const icon = '<b class="commerce-tile-icon"></b>'
        const button = '<b class="commerce-tile-button"></b>'
        expect(
          kind(grid(box(0, icon) + box(1) + box(2, button), added)),
        ).toEqual(['offers', 'partial', true, null, false])
        const said = '<p>Activated</p>'
        expect(kind(grid(box(0, said) + box(1), added), USBANK)).toEqual([
          'offers',
          'partial',
          true,
          null,
        ])
      })

      test.each([
        ['added', tabs(['All offers (4)', false], ['Added (1)', true])],
        ['added, over a count of all', added + all(1)],
        ['a category', tabs(['All', false], ['Dining', true]) + all(1)],
        ['offers', tabs(['Offers', true], ['Added', false]) + all(1)],
        ['added and all', tabs(['All (1)', true], ['Added (1)', true])],
        ['added, by its heading', '<h2>Added offers</h2><p>All 1 offers</p>'],
        [
          'added, with no state',
          '<button>Added</button><p>Showing all 1 offers</p>',
        ],
      ])('a page with only the tab for %s removes no deal', (_name, head) => {
        const icon = '<b class="commerce-tile-icon"></b>'
        const save = (saved: unknown, share: Page) => {
          const out = saveDeals({
            deals: saved,
            share,
            cardId: CHASE_CARD,
            wallet: WALLET,
            readOn: '2026-12-21',
            today: '2026-12-21',
          })
          if (!out.ok) throw new Error(out.reason)
          return out.deals
        }
        const first = save(null, deals(grid(boxes(4), all(4))))
        expect(first.deals).toHaveLength(4)
        for (const extra of ['', icon]) {
          const share = deals(grid(box(0, extra), head))
          expect(share).toMatchObject({ page: 'offers', status: 'partial' })
          expect(
            save(first, share)
              .deals.map((d) => d.store)
              .sort(),
          ).toEqual(['Shop A', 'Shop B', 'Shop C', 'Shop D'])
        }
      })
    })

    describe('a switch that is off', () => {
      const shopA =
        '<img src="x.png" alt="Shop A" /><p>Shop A</p><p>5% cash back</p>'
      const said = '<p>Activated</p>'
      const added = (extra: string, address: string) =>
        one(shopA + extra, address).map((d) => d.added)

      test.each([
        '<button aria-pressed="false">Activated</button>',
        '<button aria-pressed="false" aria-label="Activated"></button>',
        '<button aria-pressed="mixed">Activated</button>',
        '<div role="switch" aria-checked="false" aria-label="Activated"></div>',
        '<div role="checkbox" aria-checked="false">Activated</div>',
        '<label><input type="checkbox" />Activated</label>',
        '<label><input type="checkbox" style="display: none" />Activated</label>',
        `<div role="switch" aria-checked="false"></div>${said}`,
        `<div role="checkbox" aria-checked="false"></div>${said}`,
        `<button aria-pressed="false"><svg></svg></button>${said}`,
        `<button aria-pressed="false">✓</button>${said}`,
        `<div role="switch" aria-checked="false">Off</div>${said}`,
        `<x-switch state="off"></x-switch>${said}`,
        '<button aria-pressed="false">Activate</button>',
        '<i class="deal-activated-badge" aria-checked="false"></i>',
      ])('never says added: %s', (extra) => {
        expect(added(extra, USBANK)).toEqual([null])
        expect(added(extra, CHASE)).toEqual([null])
        expect(
          added(`${extra}<b class="commerce-tile-icon"></b>`, CHASE),
        ).toEqual([null])
      })

      test('counts when it is around the tile too', () => {
        const li = `<li role="checkbox" aria-checked="false"><div><h3>Shop A</h3><p>5% cash back</p><p>Activated</p></div></li>`
        const beside = `<li><div><h3>Shop B</h3><p>5% cash back</p><p>Activated</p></div><div role="switch" aria-checked="false"></div></li>`
        const fine = `<li><h3>Shop C</h3><p>5% cash back</p><p>Activated</p></li>`
        expect(
          deals(
            page(`<main><ul>${li}${beside}${fine}</ul></main>`),
            USBANK,
          ).deals.map((d) => d.added),
        ).toEqual([null, null, true])
      })

      test.each([
        '<button aria-pressed="false">♥</button>',
        '<button aria-pressed="false" aria-label="Favorite">♡</button>',
        '<button aria-pressed="false" aria-label="Add Shop A to favorites"><svg></svg></button>',
        '<div role="switch" aria-checked="false" aria-label="Heart icon"></div>',
        '<label><input type="checkbox" />Favorite</label>',
      ])('says nothing when it is a heart: %s', (heart) => {
        expect(added(`${heart}<p>Activated</p>`, USBANK)).toEqual([true])
        expect(added(`${heart}<button>Activate</button>`, USBANK)).toEqual([
          false,
        ])
        expect(
          added(`${heart}<b class="commerce-tile-icon"></b>`, CHASE),
        ).toEqual([true])
      })
    })

    describe('a heading over deals', () => {
      const terms = (html: string, address = CHASE) =>
        deals(page(`<main>${html}</main>`), address).deals.map((d) => d.terms)
      const li = (i: number, extra = '') =>
        `<li><h3>${shop(i)}</h3><p>5% cash back</p>${extra}</li>`

      test.each([
        '<h2>Online only (1)</h2>',
        '<h2>New customers (1)</h2>',
        '<h2>First purchase deals</h2>',
        '<h2>Online</h2>',
        '<p>In-store only (2)</p>',
        '<div role="heading">New customers</div>',
        '<h2><button>New customers</button></h2>',
        '<h2><span>New</span><div>customers</div></h2>',
        '<h2 style="position: absolute; width: 1px; height: 1px">New customers</h2>',
        '<h2>On your card ending in 4821</h2>',
        '<h2>New customers</h2><h3>Dining (2)</h3>',
        '<h2>New customers</h2><p>Dining (2)</p>',
        '<h2><b style="display: block">New customers</b><b style="display: block">Ending soon</b></h2>',
      ])('may be a limit on them: %s', (head) => {
        expect(terms(head + boxes(2))).toEqual([MORE, MORE])
        expect(terms(`${head}<ul>${li(0)}${li(1)}</ul>`, USBANK)).toEqual([
          MORE,
          MORE,
        ])
      })

      test.each([
        '<h1>Chase offers</h1>',
        '<h2>All offers (2)</h2>',
        '<h2>My offers</h2>',
        '<h2>Added offers (2)</h2>',
        '<h2>Ending soon (2)</h2>',
        '<h2>Picked for you</h2>',
        '<h2>Food &amp; drink (2)</h2>',
        '<p>Dining (2)</p>',
        '<h1>Good evening, Jordan</h1><h2>All offers (2)</h2>',
        '<h2>New customers</h2><h2>Dining</h2>',
        '<h3>New customers</h3><h2>Dining</h2>',
        '<ul><li><a href="/x">Online only (2)</a></li></ul>',
        '<button>Online only (12)</button>',
        '<ul><li><h3>Shop Z</h3><p>Surprise</p></li></ul>',
      ])('says nothing of them when it is plain: %s', (head) => {
        expect(terms(head + boxes(2))).toEqual([null, null])
      })

      test.each([
        '<h3>Online only (2)</h3>',
        '<div><div><h2>New customers</h2></div></div>',
        '<h3>Online only (2)</h3><a href="/x">View all</a>',
        '<p>Online only (2)</p>',
        'Online only (2)',
      ])('covers them from a row or tile part of its own: %s', (head) => {
        const both = [MORE, MORE]
        expect(
          terms(`<div class="commerce-tile-header">${head}</div>${boxes(2)}`),
        ).toEqual(both)
        expect(
          terms(
            `<ul><li>${head}</li><li>${box(0)}</li><li>${box(1)}</li></ul>`,
          ),
        ).toEqual(both)
        expect(
          terms(`<ul><li>${head}</li>${li(0)}${li(1)}</ul>`, USBANK),
        ).toEqual(both)
      })

      test('covers the deals of its section, list item or article', () => {
        const part = (tag: string, head: string, i: number) =>
          `<${tag}>${head}<ul>${li(i)}</ul></${tag}>`
        for (const tag of ['section', 'article', 'div'])
          expect(
            terms(
              part(tag, '<h2>New customers (1)</h2>', 0) +
                part(tag, '<h2>Dining (1)</h2>', 1),
              USBANK,
            ),
          ).toEqual([MORE, null])
        expect(
          terms(
            `<ul>${part('li', '<h2>New customers</h2>', 0)}${part('li', '<h2>Dining</h2>', 1)}</ul>`,
            USBANK,
          ),
        ).toEqual([MORE, null])
        expect(
          terms(
            part('section', '<header><h2>New customers</h2></header>', 0) +
              part('section', '<h2>Dining</h2>', 1),
            USBANK,
          ),
        ).toEqual([MORE, null])
      })

      test('goes after the terms a deal has, once', () => {
        const head = '<h2>New customers</h2>'
        expect(terms(head + box(0, '<p>Online only</p>'))).toEqual([
          `Online only · ${MORE}`,
        ])
        expect(terms(head + box(0, '<p>Valid at Elm Plaza</p>'))).toEqual([
          MORE,
        ])
      })

      test('leaves its deals with no dollars', () => {
        const save = (head: string) => {
          const out = saveDeals({
            deals: null,
            share: deals(grid(boxes(1), head)),
            cardId: CHASE_CARD,
            wallet: WALLET,
            readOn: '2026-12-21',
            today: '2026-12-21',
          })
          return out.ok ? out.deals.deals.map((d) => d.unclear) : out.reason
        }
        expect(save('<h2>Online only (1)</h2>')).toEqual([true])
        expect(save('<h2>All offers (1)</h2>')).toEqual([false])
      })
    })

    describe("U.S. Bank: the person's own card or rewards", () => {
      const amount = '<p>5% cash back</p>'
      const list = `<ul>${[0, 1, 2].map((i) => `<li><h3>${shop(i)}</h3>${amount}</li>`).join('')}</ul>`
      const stores = (html: string) => {
        const out = deals(
          page(`<main><h1>All deals (3)</h1>${html}${list}</main>`),
          USBANK,
        )
        expect(out.status).toBe('partial')
        return out.deals.map((d) => d.store)
      }

      test.each([
        `<p>Cash+ 4821</p>${amount}`,
        `<p>Cash+ 2045</p>${amount}`,
        `<p>Cash+ 4 8 2 1</p>${amount}`,
        `<p>Cash+</p><p>4821</p>${amount}`,
        `<p>Cash+</p><p>•••• 4821</p>${amount}`,
        `<p>Cash+ 4821</p>${amount}<button>Activate</button>`,
        '<p>Jordan, you’ve earned</p><p>$25 cash back</p>',
        "<p>You've earned</p><p>$25 cash back</p>",
        '<p>Your summary</p><p>You have earned</p><p>$25 cash back</p>',
        '<p>Cash back earned</p><p>$25 cash back</p>',
        '<p>Lifetime savings</p><p>$25 back</p>',
        '<p>Jordan’s card</p><p>$25 cash back</p>',
        "<p>Jordan's Cash+ card</p><p>$25 cash back</p>",
      ])('is never a deal: %s', (html) => {
        expect(stores(`<div>${html}</div>`)).toEqual([
          'Shop A',
          'Shop B',
          'Shop C',
        ])
      })

      test('a store with four digits is one in a list or with its logo', () => {
        const studio = `<h3>Studio 1893</h3>${amount}`
        const load = (html: string) =>
          deals(page(`<main>${html}</main>`), USBANK).deals.map((d) => d.store)
        expect(load(`<ul><li>${studio}</li></ul>`)).toEqual(['Studio 1893'])
        expect(
          load(
            `<div><img src="x.png" alt="Studio 1893 logo" />${studio}</div>`,
          ),
        ).toEqual(['Studio 1893'])
      })
    })

    test.each(['*', '†', '‡', '§'])(
      'a lone %s makes the deal unclear',
      (mark) => {
        const sup = `<sup style="display: block">${mark}</sup>`
        for (const inside of [
          `<p>Shop A</p><p>5% cash back</p>${sup}`,
          `<p>Shop A</p>${sup}<p>5% cash back</p>`,
          `<p>Shop A</p><p>5%</p>${sup}<p>cash back</p>`,
          `<p>Shop A<sup>${mark}</sup></p><p>5% cash back</p>`,
          `<img src="x.png" alt="Shop A" /><p>Shop A</p><p>5% cash back</p><a href="/x">Details${mark}</a>`,
          `<p>Shop A</p><p>5% cash back</p><i aria-label="Shop A 5% cash back${mark}"></i>`,
        ])
          for (const address of [CHASE, USBANK]) {
            const share = deals(grid(tile(inside)), address)
            expect(share.deals).toMatchObject([
              { store: 'Shop A', amount: '5% cash back' },
            ])
            const out = saveDeals({
              deals: null,
              share,
              cardId: address === CHASE ? CHASE_CARD : USBANK_CARD,
              wallet: WALLET,
              readOn: '2026-12-21',
              today: '2026-12-21',
            })
            expect(out.ok && out.deals.deals).toMatchObject([{ unclear: true }])
          }
        expect(one(`<p>Shop A</p><p>5% cash back</p>${sup}`)[0]?.terms).toBe(
          MORE,
        )
      },
    )

    test('a mark beside Added does not hide it', () => {
      expect(
        one('<p>Shop A</p><p>5% cash back</p><p>*</p><p>Added</p>')[0]?.added,
      ).toBe(true)
    })

    test.each([
      'Expired 12/1/2026',
      'Expired: 12/1/2026',
      'Offer expired on 12/1/2026.',
      'This deal has expired',
      'Ended Dec 1, 2026',
      'Expired yesterday',
      'Expired 3 days ago',
    ])('"%s" is a deal that has ended', (line) => {
      for (const html of [
        `<p>Shop A</p><p>5% cash back</p><p>${line}</p>`,
        `<p>Shop A</p><p>5% cash back</p><i aria-label="Shop A 5% cash back, ${line}"></i>`,
      ])
        for (const address of [CHASE, USBANK]) {
          const share = deals(grid(tile(html)), address)
          expect(share.deals).toMatchObject([
            { store: 'Shop A', terms: null, ends: line.replace(/\.$/, '') },
          ])
          expect(
            saveDeals({
              deals: null,
              share,
              cardId: address === CHASE ? CHASE_CARD : USBANK_CARD,
              wallet: WALLET,
              readOn: '2026-12-21',
              today: '2026-12-21',
            }),
          ).toMatchObject({ ok: true, saved: 0, deals: { deals: [] } })
        }
    })

    describe('U.S. Bank: deals in counted groups', () => {
      const html = fixture('usbank-groups.html')
      // One tile as the bank builds it, with its wrappers and its own mark.
      const card = (name: string, mark: string, extra = '') =>
        `<section><button aria-label="Non Favorited deal"></button><button aria-disabled="false" aria-label="Offer from ${name} 5% cash back"><img alt="${name}" /><section><p>${name}</p><p>5% cash back</p></section></button><div class="vicinityCard__activate--button"><p class="vicinityCard__activate--text"><span>Online only</span></p>${mark}</div>${extra}</section>`
      const YES =
        '<span class="vicinityCard__activated-offer" data-testid="activated-offer"></span>'
      const NO =
        '<span class="vicinityCard__activate-offer" data-testid="activate-offer"><svg><title>Activate Offer</title></svg></span>'
      const save = (share: Page) => {
        const out = saveDeals({
          deals: null,
          share,
          cardId: USBANK_CARD,
          wallet: WALLET,
          readOn: '2026-12-22',
          today: '2026-12-22',
        })
        if (!out.ok) throw new Error(out.reason)
        return out.deals.deals
      }

      test('the title and the favorite button add no terms', () => {
        const out = deals(html, USBANK)
        expect(out.deals).toHaveLength(15)
        expect(byStore(out, 'terms')).toEqual({
          'Tidewater Hotel': 'Online only',
          'Gull & Anchor Inn': null,
          'Paper Lantern Tours': 'Online only',
          'Velvet Curtain Cinema': 'In store only',
          'Marble Run Arcade': null,
          'Harbor Drug': null,
          'Little Fox Books': 'Online only',
          'Northside Pets': 'Online only',
          'Juniper Hound Supply': null,
          Dining: null,
          Grocery: null,
          'Fern Bakery': 'In store only',
          'Gas / EV Charging': null,
          'Copper Kettle Fuel': 'Pay at pump only',
          'Willow Street Florist': null,
        })
      })

      test('a limit in the title still marks its deals', () => {
        for (const title of [
          'Your online-only cash-back deals',
          'New customer cash-back deals',
          'Your cash-back deals on your first purchase',
        ])
          for (const d of deals(
            html.replace('Your cash-back deals', title),
            USBANK,
          ).deals)
            expect(d.terms).toContain(MORE)
      })

      test('a group with a limit in its heading marks only its own deals', () => {
        const out = deals(html.replace('Travel (3)', 'New members (3)'), USBANK)
        expect(out.deals.map((d) => d.terms?.endsWith(MORE) ?? false)).toEqual(
          Array.from({ length: 15 }, (_, i) => i < 3),
        )
      })

      test('ends and ways to pay come through saveDeals', () => {
        const saved = save(deals(html, USBANK))
        expect(saved).toHaveLength(15)
        const by = Object.fromEntries(saved.map((d) => [d.store, d]))
        expect(by).toMatchObject({
          'Tidewater Hotel': {
            ends: { date: '2026-12-29' },
            channel: 'online',
            unclear: false,
          },
          'Paper Lantern Tours': {
            ends: { date: '2026-12-22' },
            channel: 'online',
            unclear: false,
          },
          'Little Fox Books': { ends: { date: '2026-12-24' } },
          'Fern Bakery': { ends: null, channel: 'in_store', unclear: false },
          'Copper Kettle Fuel': {
            terms: 'Pay at pump only',
            channel: null,
            unclear: true,
          },
        })
        expect(saved.filter((d) => d.unclear)).toHaveLength(1)
      })

      test('a category is the store only when the label says the offer is from it', () => {
        const store = (line: string, label: string) => {
          const out = read(
            grid(
              `<div><button aria-label="${label}"><p>${line}</p><p>5% cash back</p></button></div>`,
            ),
            USBANK,
          )
          return 'deals' in out ? out.deals.map((d) => d.store) : out.refused
        }
        expect(store('Dining', 'Offer from Dining 5% cash back')).toEqual([
          'Dining',
        ])
        expect(store('Dining', 'Dining 5% cash back')).toBe('nothing')
        expect(store('Harbor Drug', 'Offer from Dining 5% cash back')).toBe(
          'nothing',
        )
        expect(store('Hi Jordan', 'Offer from Hi Jordan 5% cash back')).toBe(
          'nothing',
        )
      })

      test("a deal's own mark says whether it is added, never its wrappers", () => {
        const out = deals(html, USBANK)
        expect(out.deals.filter((d) => d.added).map((d) => d.store)).toEqual([
          'Tidewater Hotel',
          'Velvet Curtain Cinema',
          'Harbor Drug',
          'Juniper Hound Supply',
        ])
        expect(out.deals.filter((d) => d.added === null)).toEqual([])
      })

      test.each([
        ['added', YES, true],
        ['not added', NO, false],
        [
          'not added, with no words',
          '<span data-testid="activate-offer"></span>',
          false,
        ],
        ['both', YES + NO, null],
        [
          'both, with no words',
          `${YES}<span data-testid="activate-offer"></span>`,
          null,
        ],
        ['neither', '', null],
        ['added beside Activate', `${YES}<button>Activate</button>`, null],
        [
          'not added beside Activated',
          '<span data-testid="activate-offer"></span><p>Activated</p>',
          null,
        ],
        [
          'added, with a switch that is off',
          `${YES}<div role="switch" aria-checked="false"></div>`,
          null,
        ],
        [
          'a negated name',
          '<span data-testid="not-activated-offer"></span>',
          false,
        ],
        [
          'added, with a class that says it is not',
          '<span class="activated-offer--false" data-testid="activated-offer"></span>',
          null,
        ],
        [
          'added, beside the button to activate it',
          '<span data-testid="activated-offer"></span><span class="activate-offer-button"></span>',
          null,
        ],
        [
          'not added, beside a badge that says it is',
          '<span data-testid="activate-offer"></span><span class="activated-badge"></span>',
          null,
        ],
      ])('own mark: %s', (_name, mark, added) => {
        expect(
          deals(page(`<main>${card('Shop A', mark)}</main>`), USBANK).deals.map(
            (d) => d.added,
          ),
        ).toEqual([added])
      })

      const status = (body: string) => deals(body, USBANK).status
      const end = (body: string, address = USBANK) =>
        parse(readPage(body, address).json, 'end').trim()
      // The site's own parts around the list, as its real page has them.
      const framed = (body: string) =>
        body
          .replace(
            '<header>',
            '<button aria-label="Hamburger Menu"></button><button>Rewards &amp; benefits</button><header>',
          )
          .replace(
            '</footer>',
            '<p>Find more cards that fit you</p></footer><div><p>Notifications</p><a aria-label="settings">Settings</a></div>',
          )

      test('is full when every group holds what it counts', () => {
        expect(deals(html, USBANK)).toMatchObject({
          page: 'offers',
          status: 'full',
          pageSays: null,
        })
      })

      test.each<[string, string | RegExp, string]>([
        ['a group one short', 'Shopping (4)', 'Shopping (5)'],
        ['a group one over', 'Shopping (4)', 'Shopping (3)'],
        [
          'two groups off by one',
          /Travel \(3\)|Entertainment \(2\)/g,
          'Travel (4)',
        ],
        ['a group with no count', 'Travel (3)', 'Travel'],
        ['a group with none loaded', '<footer>', '<h2>Home (4)</h2><footer>'],
        [
          'a closed group',
          '<footer>',
          '<button><h2>Home (4)</h2></button><footer>',
        ],
        [
          'an uncounted group with none loaded',
          '<footer>',
          '<h2>Ending soon</h2><footer>',
        ],
        [
          'a search typed',
          '<input type="text" />',
          '<input type="text" value="x" />',
        ],
        [
          'another tab',
          '<span aria-label="All deals is selected">All deals</span>',
          '<span aria-label="Activated deals is selected">Activated deals</span>',
        ],
        [
          'a second tab',
          '<form',
          '<b aria-label="Travel is selected"></b><form',
        ],
        ...[
          '<h2><button aria-expanded="false">Home</button></h2>',
          '<h2><button aria-pressed="false">Home</button></h2>',
          '<button><h2>Home</h2></button>',
          '<h2>Home (0)</h2>',
          '<button>Home (0)</button>',
          '<h2>Favorites</h2>',
          '<h2>Just added</h2>',
          '<h2>Your deals</h2>',
        ].map((group): [string, string, string] => [
          `a group that may hold more: ${group}`,
          '<footer>',
          `${group}<footer>`,
        ]),
        [
          'a tab not said to be on',
          'aria-label="All deals is selected"',
          'aria-label="All deals"',
        ],
        ['a filter', '<form', '<p>Deals for one card</p><form'],
        ['more to load', '<footer>', '<button>Show more</button><footer>'],
        ['another count of them all', '<form', '<p>All 20 deals</p><form'],
        [
          'a tile that cannot be read',
          /<p>Harbor Drug<\/p>/,
          '<p>Harbor Mart</p>',
        ],
      ])('is partial with %s', (_name, from, to) => {
        const changed = html.replaceAll(
          typeof from === 'string' ? from : new RegExp(from.source, 'g'),
          to,
        )
        expect(changed).not.toBe(html)
        expect(status(changed)).toBe('partial')
        expect(end(framed(changed))).toMatch(/^partial \d+ maybe more$/)
      })

      test('is all here with every group whole, whatever else its site says', () => {
        expect(end(html)).toBe('full 15 all here')
        expect(end(framed(html))).toBe('partial 15 all here')
        expect(framed(html)).toContain('Hamburger Menu')
        expect(end(fixture('usbank.html'))).toMatch(/maybe more$/)
      })

      test.each<[string, string, string]>([
        ['text between groups', '<h2>Other', '<p>Rewards</p><h2>Other'],
        [
          'a frame that will not open',
          '</body>',
          '<iframe src="https://example.com/"></iframe></body>',
        ],
        [
          'a frame in the footer',
          '</footer>',
          '<iframe src="https://example.com/"></iframe></footer>',
        ],
        [
          'a side list left out',
          '</body>',
          '<aside>9 more deals</aside></body>',
        ],
        [
          'text about the list',
          '</body>',
          '<p>12 deals were left out</p></body>',
        ],
        ['a line cut out', '</body>', '<p>See www.example.com</p></body>'],
      ])('may have more with %s', (_name, from, to) => {
        expect(framed(html)).toContain(from)
        expect(end(framed(html).replace(from, to))).toMatch(
          /^partial 1[45] maybe more$/,
        )
      })

      test('is partial when a repeat fills a group', () => {
        const group = (name: string, ...stores: string[]) =>
          `<div><h2>${name} (${String(stores.length)})</h2><div>${stores.map((s) => card(s, NO)).join('')}</div></div>`
        const load = (...last: string[]) =>
          status(
            page(
              `<button><span aria-label="All deals is selected">All deals</span></button><section>${group('Travel', 'Shop A', 'Shop B')}${group('Shopping', ...last)}</section>`,
            ),
          )
        expect(load('Shop C', 'Shop D')).toBe('full')
        expect(load('Shop C', 'Shop A')).toBe('partial')
        expect(
          end(
            framed(html)
              .replaceAll('Northside Pets', 'Harbor Drug')
              .replaceAll('$12.50', '10%'),
          ),
        ).toMatch(/^partial \d+ maybe more$/)
      })

      test('is no proof on Chase', () => {
        const body = (tag: string) =>
          grid(
            `<h2>Travel (2)</h2>${boxes(2)}`,
            `<button><span ${tag}>All offers</span></button>`,
          )
        for (const tag of [
          'aria-label="All offers is selected"',
          'aria-selected="true"',
        ]) {
          expect(deals(body(tag)).status).toBe('partial')
          expect(end(body(tag), CHASE)).toBe('partial 2 maybe more')
        }
      })
    })

    test('a switch that is off beside an article in its list item counts', () => {
      const off = '<div role="switch" aria-checked="false"></div>'
      const li = (i: number, extra: string) =>
        `<li><article><h3>${shop(i)}</h3><p>5% cash back</p><p>Activated</p></article>${extra}</li>`
      expect(
        deals(
          page(`<main><ul>${li(0, off)}${li(1, '')}</ul></main>`),
          USBANK,
        ).deals.map((d) => d.added),
      ).toEqual([null, true])
    })

    test('nine deals beside thousands of labels take no time', () => {
      const html = grid(
        boxes(9) + '<i aria-label="Some words"></i>'.repeat(15_000),
      )
      const { json } = readPage(html, CHASE)
      const start = performance.now()
      expect(JSON.parse(parse(json))).toMatchObject({ page: 'offers' })
      expect(performance.now() - start).toBeLessThan(4000)
    })

    test('a signed-out page is refused, whatever it advertises', () => {
      const out = refused(fixture('signed-out.html'))
      expect(out).toMatchObject({ refused: 'signed_out', bank: 'chase' })
      const ad = `<a href="/in">Sign in</a>${boxes(3)}`
      expect(refused(grid(ad)).refused).toBe('signed_out')
    })

    test('other sites and unreadable input are refused', () => {
      const amex = 'https://global.americanexpress.com/offers/eligible'
      const other = 'https://chase.com.example.com/offers'
      for (const address of [amex, other])
        expect(refused(fixture('chase.html'), address)).toMatchObject({
          refused: 'unsupported',
          bank: null,
        })
      for (const json of ['', '{', '[]', '{"v":1,"failed":true}'])
        expect(JSON.parse(parse(json))).toMatchObject({ refused: 'nothing' })
      expect(refused(page('<p>Loading</p>')).refused).toBe('nothing')
    })

    test('a name too long to be a store is refused', () => {
      const long = `<div><p>${'Very long shop name '.repeat(12)}</p><p>5% cash back</p></div>`
      expect(refused(grid(long)).refused).toBe('nothing')
    })
  },
)

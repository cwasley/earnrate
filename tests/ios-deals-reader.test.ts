import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'
import {
  CHASE,
  USBANK,
  fixture,
  readPage,
  readerSource,
} from './fixtures/deals/page.ts'

const SHARED = path.join(import.meta.dirname, '../ios/earnrate/DealsShared')
const PAGES = readdirSync(path.join(import.meta.dirname, 'fixtures/deals'))
  .filter((f) => f.endsWith('.html'))
  .sort()
// DealsInbox.swift isn't a reader: tests/ios-deals-share.test.ts has it.
const swiftFiles = readdirSync(SHARED).filter(
  (f) => f.endsWith('.swift') && f !== 'DealsInbox.swift',
)

// Made up, and planted in the pages: none may come out the other end.
const PLANTED = /918273645546|4821|4000|5678|9010|hunter|jordan\.sample/i
const PLANTED_WORDS = /Jordan|Sample|4,212|balance|accountId|https?:|\.com/i

const addressOf = (file: string) => (file.startsWith('usbank') ? USBANK : CHASE)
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
    expect(readerSource.replaceAll(/^\s*\/\/.*$/gm, '')).not.toMatch(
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
let output = try JSONEncoder().encode(DealsReader.read(input, rules: loose))
FileHandle.standardOutput.write(output)
`

describe.skipIf(process.platform !== 'darwin')(
  'the Swift readers (skipped without macOS: run by the Mac job in CI)',
  () => {
    let program = ''

    beforeAll(() => {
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
        'Harbor Lane Hardware': null,
        'Tandem Fox Luggage': 'Spend $100 or more, get $20 back',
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
        expect(line(card)).toEqual([null, null])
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
      ['a number beside the All tab', `${tab('All', true)}<p>5 offers</p>`],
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
        ['<h1>All deals (18)</h1>', 'full'],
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
            expect(one(html)).toMatchObject([{ store: 'Shop A', terms: null }])
      })

      test('an extra line that may be a limit is not dropped', () => {
        for (const limit of [
          'Not for gift cards',
          'Cap of $50',
          'One per home',
        ])
          expect(
            none(`${logo('Shop A')}<p>Shop A</p><p>${limit}</p>${amount}`)
              .refused,
          ).toBe('nothing')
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

      test('one line over different amounts is not a store', () => {
        const html = ['5%', '10%', '15%']
          .map((n) => tile(`${slogan}<p>${n} cash back</p>`))
          .join('')
        expect(refused(grid(html)).refused).toBe('nothing')
      })

      test('a tile header is not read, so its tile is not either', () => {
        const html = `<article class="commerce-tile"><header><h3>Shop A</h3></header>${slogan}${amount}</article>`
        expect(refused(grid(html)).refused).toBe('nothing')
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
    ])('a deal whose limit may name the person is unreadable: %s', (line) => {
      expect(
        none(`<p>Shop A</p><p>5% cash back</p><p>${line}</p>`).refused,
      ).toBe('nothing')
    })

    test('a personal line with no limit is dropped, and the rest kept', () => {
      const terms = (line: string) =>
        one(`<p>Shop A</p><p>5% cash back</p><p>${line}</p>`)[0]?.terms
      expect(terms('On your card ending in 482')).toBeNull()
      expect(terms('On your card, Jordan Sample')).toBeNull()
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
      ).toEqual([true])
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
      ['icon-check', true],
      ['activate-button', false],
      ['not-activated', false],
      ['not-added', false],
      ['is-added-false', false],
      ['unactivated', null],
      ['recently-added', null],
      ['show-when-activated', null],
      ['added-value-club activate', null],
    ])('U.S. Bank: a part named %s means %s', (name, added) => {
      const html = `<p>Shop A</p><p>5% cash back</p><i class="${name}"></i>`
      expect(one(html, USBANK).map((d) => d.added)).toEqual([added])
    })

    describe('the added page', () => {
      const tabs = (on: string) =>
        ['Offers', 'Added (1)'].map((t) => tab(t, t.startsWith(on))).join('')
      const kind = (html: string, address = CHASE) => {
        const out = deals(html, address)
        return [out.page, out.status, ...out.deals.map((d) => d.added)]
      }
      const at = (path: string) => `https://secure.chase.com/x${path}`

      test('is known by its address or its selected tab', () => {
        expect(kind(grid(box(0), tabs('Added')))).toEqual([
          'added',
          'full',
          true,
        ])
        expect(kind(grid(box(0), tabs('Offers')))).toEqual([
          'offers',
          'partial',
          null,
        ])
        expect(kind(grid(box(0)), at('#/added?id=9'))).toEqual([
          'added',
          'partial',
          true,
        ])
        for (const path of ['#/all?s=added', '#/not-added', '#/recentlyAdded'])
          expect(kind(grid(box(0)), at(path))).toEqual([
            'offers',
            'partial',
            null,
          ])
        expect(
          kind(grid(box(0), tab('All offers', true)), at('#/added')),
        ).toEqual(['offers', 'partial', null])
        const pressed =
          '<button aria-pressed="true" aria-current="true">Added</button>'
        expect(kind(grid(box(0, pressed) + box(1)))[0]).toBe('offers')
      })

      test.each([
        '<h2>You may also like</h2>',
        '<p>You may also like</p>',
        '<h3>More offers for you</h3>',
        '<h2>Ending soon</h2>',
      ])('says nothing of the deals after %s', (head) => {
        const html = `${box(0)}</div>${head}<div>${box(1)}${box(2)}`
        for (const address of [CHASE, USBANK])
          expect(kind(grid(html, tabs('Added')), address)).toEqual([
            'offers',
            'partial',
            true,
            null,
            null,
          ])
      })

      test("a tile's own mark beats the tab", () => {
        const second = (extra: string, address = CHASE) =>
          kind(grid(box(0) + box(1, extra), tabs('Added')), address)
        const mark = '<b class="commerce-tile-button"></b>'
        expect(second(mark)).toEqual(['offers', 'partial', true, false])
        expect(second('<button>Add offer</button>')).toEqual([
          'offers',
          'partial',
          true,
          null,
        ])
        expect(second('<i class="not-activated"></i>', USBANK)).toEqual([
          'offers',
          'partial',
          true,
          false,
        ])
      })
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

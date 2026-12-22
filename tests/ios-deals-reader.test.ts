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
const swiftFiles = readdirSync(SHARED).filter((f) => f.endsWith('.swift'))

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
      /finalize|\.click|scroll|dispatchEvent|\.focus|\.submit|fetch|XMLHttp|sendBeacon|WebSocket|localStorage|sessionStorage|indexedDB|cookie|innerHTML|setAttribute|appendChild|insert|\.remove|\.style|location\s*=|\.href|\.search\b|\.value\b|setTimeout|MutationObserver|eval|import/,
    )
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
let output = try JSONEncoder().encode(DealsReader.read(input))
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

    const parse = (json: string) =>
      execFileSync(program, { input: json, encoding: 'utf8' })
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
      `<div><p>${shop(i)}</p><p>${amount}</p>${extra}</div>`
    const boxes = (n: number) =>
      Array.from({ length: n }, (_, i) => box(i)).join('')
    const nameless = (n: number) =>
      '<div><img src="x.png" /><p>5% cash back</p></div>'.repeat(n)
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
        'Harbor Lane Hardware': 'On your card',
        'Tandem Fox Luggage': 'Spend $100 or more, get $20 back. Member',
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
        status: 'full',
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
        status: 'full',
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
      const tree = (line: string) =>
        JSON.stringify({
          v: 1,
          bank: 'chase',
          tree: ['body', 0, [['div', 0, ['Shop A', '5% back', line]]]],
        })
      const line = (s: string) => {
        const [deal] = (JSON.parse(parse(tree(s))) as Page).deals
        return [deal?.terms, deal?.ends]
      }
      expect(line('On your card ending in 4821')).toEqual([
        'On your card',
        null,
      ])
      expect(line('On your card ...4821')).toEqual(['On your card', null])
      expect(line('On your card 4000 1234 5678 9010')).toEqual([
        'On your card',
        null,
      ])
      expect(line('On your card 123-45-6789')).toEqual(['On your card', null])
      expect(line('Min. purchase $1,250')).toEqual([
        'Min. purchase $1,250',
        null,
      ])
      for (const ends of [
        'Ends 12-31-2026',
        'Ends 2026-12-31',
        'Ends Dec 2026',
      ])
        expect(line(ends)).toEqual([null, ends])
    })

    test('a frame of the same site and an open shadow root are read', () => {
      expect(deals(fixture('chase-frame.html')).deals).toHaveLength(12)
      const shadow = `<x-tile><template shadowrootmode="open"><p>Shop A</p><p>5% cash back</p></template></x-tile>`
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

    test("the page's own count: 90% is full, half is partial, less is refused", () => {
      const of = (n: number) => read(grid(boxes(n), '<h2>All offers (10)</h2>'))
      expect(of(9)).toMatchObject({ status: 'full', pageSays: 10 })
      expect(of(8)).toMatchObject({ status: 'partial', pageSays: 10 })
      expect(of(5)).toMatchObject({ status: 'partial' })
      expect(of(4)).toMatchObject({ refused: 'too_little', read: 4 })
    })

    test('unreadable boxes: over a tenth is partial, over half is refused', () => {
      const mix = (good: number, bad: number) =>
        read(grid(boxes(good) + nameless(bad)))
      expect(mix(9, 1)).toMatchObject({ status: 'full' })
      expect(mix(8, 2)).toMatchObject({ status: 'partial' })
      expect(mix(5, 5)).toMatchObject({ status: 'partial' })
      expect(mix(4, 5)).toMatchObject({ refused: 'too_little', unreadable: 5 })
    })

    test('a count in the labels, "1 of 10", is the page\'s own count too', () => {
      const of = (n: number) =>
        read(
          grid(
            Array.from(
              { length: n },
              (_, i) =>
                `<button aria-label="${String(i + 1)} of 10 ${shop(i)} 5% cash back"></button>`,
            ).join(''),
          ),
        )
      expect(of(9)).toMatchObject({ status: 'full', pageSays: 10 })
      expect(of(6)).toMatchObject({ status: 'partial', pageSays: 10 })
      expect(of(4)).toMatchObject({ refused: 'too_little', read: 4 })
    })

    test('a complete page of repeated deals is full, half loaded it is partial', () => {
      const section = (name: string, count: number, shown: number[]) =>
        `<section><h2>${name} (${String(count)})</h2>${shown.map((i) => box(i)).join('')}</section>`
      const all = Array.from({ length: 10 }, (_, i) => i)
      const load = (last: number[], head = '') =>
        read(
          page(
            `<main>${head}${section('Ending soon', 4, [0, 1, 2, 3])}${section('Picked for you', 4, [2, 3, 4, 5])}${section('More to explore', 10, last)}</main>`,
          ),
          USBANK,
        )
      for (const head of [
        '',
        '<h1>Cash back deals (18)</h1>',
        '<p>Showing 18 of 18</p>',
      ]) {
        const full = load(all, head)
        expect(full).toMatchObject({ status: 'full', pageSays: null })
        expect('deals' in full && full.deals).toHaveLength(10)
        expect(load(all.slice(0, 5), head)).toMatchObject({
          status: 'partial',
          pageSays: null,
        })
      }
    })

    test('a repeat never stands in for a deal that did not load', () => {
      const label = (at: number, i: number) =>
        `<button aria-label="${String(at)} of 10 ${shop(i)} 5% cash back"></button>`
      const seven = Array.from({ length: 7 }, (_, i) => label(i + 1, i)).join(
        '',
      )
      const again = `<div>${label(1, 0)}${label(2, 1)}${label(3, 2)}</div>`
      expect(read(grid(seven + again))).toMatchObject({
        status: 'partial',
        pageSays: null,
      })
    })

    test('filters with counts are not sections of deals', () => {
      const chips = ['Dining (40)', 'Travel (30)', 'Home (20)']
        .map((c) => `<button>${c}</button>`)
        .join('')
      const out = deals(grid(boxes(10), `${chips}<h2>All offers (10)</h2>`))
      expect([out.status, out.pageSays]).toEqual(['full', 10])
    })

    test('a redesign with renamed parts leaves the status unknown', () => {
      const out = deals(fixture('chase-redesign.html'))
      expect(out.deals).toHaveLength(11)
      expect(new Set(out.deals.map((d) => d.added))).toEqual(new Set([null]))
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
    ])('makes no deal of %s', (_name, html) => {
      expect(refused(grid(html)).refused).toBe('nothing')
    })

    test('a label naming store and amount settles which line is the store', () => {
      const out = deals(
        grid(
          '<div aria-label="1 of 1 Shop B 5% cash back"><p>Pretend tagline</p><p>Shop B</p><p>5% cash back</p></div>',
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

    test('the added page is known by its address or its selected tab', () => {
      const tabs = (on: string) =>
        ['Offers', 'Added (1)']
          .map(
            (t) =>
              `<button role="tab" aria-selected="${String(t.startsWith(on))}">${t}</button>`,
          )
          .join('')
      const kind = (html: string, address = CHASE) => {
        const out = deals(html, address)
        return [out.page, out.deals[0]?.added]
      }
      expect(kind(grid(box(0), tabs('Added')))).toEqual(['added', true])
      expect(kind(grid(box(0), tabs('Offers')))).toEqual(['offers', null])
      expect(
        kind(grid(box(0)), 'https://secure.chase.com/x#/added?id=9'),
      ).toEqual(['added', true])
      expect(
        kind(grid(box(0)), 'https://secure.chase.com/x#/all?s=added'),
      ).toEqual(['offers', null])
      const pressed =
        '<button aria-pressed="true" aria-current="true">Added</button>'
      expect(kind(grid(box(0, pressed) + box(1)))[0]).toBe('offers')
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

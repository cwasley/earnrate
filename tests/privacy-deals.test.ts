import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'
import {
  dealsAtStore,
  dealsScreen,
  keepDeals,
  useCatalog,
  walletCopy,
  watch,
  widgets,
} from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import { NO_DEALS } from '../src/engine/deals.ts'
import { CHASE as CHASE_PAGE, readPage } from './fixtures/deals/page.ts'
import {
  CHASE,
  deal,
  merged,
  saved,
  share,
  TODAY,
  USBANK,
  WALLET,
} from './golden/deals-fixtures.ts'
import { ROOT } from './helpers.ts'

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, (tag) =>
      tag.startsWith('<p id=') || tag === '</section>' ? tag : '',
    )
    .replace(/\s+/g, ' ')
const page = text(readFileSync(path.join(ROOT, 'site/privacy.html'), 'utf8'))
const paragraph = (id: string) =>
  page.split(`<p id="${id}">`)[1]?.split(/<p id=|<\/section>/)[0] ?? ''

const IOS = path.join(ROOT, 'ios/earnrate')
const source = (file: string) => readFileSync(path.join(IOS, file), 'utf8')
const sources = (folder: string) =>
  readdirSync(path.join(IOS, folder))
    .filter((f) => /\.(swift|js)$/.test(f))
    .map((f) => path.join(folder, f))
const store = source('earnrate/DealsStore.swift')
const inbox = source('DealsShared/DealsInbox.swift')
const model = source('earnrate/AppModel.swift')
// The stored properties of a Swift struct.
const fields = (swift: string, struct: string) =>
  [
    ...(swift
      .split(`struct ${struct}:`)[1]
      ?.split(/\n\s*\n|\n\s*}/)[0]
      ?.matchAll(/^\s+(?:let|var) (\w+)/gm) ?? []),
  ].map((m) => m[1])

beforeAll(async () => {
  useCatalog(await loadCatalog())
})

describe('reading a page', () => {
  const says = paragraph('deals-read')
  const html = `<html><body><main>
    <input type="text" value="Harbor Drug" /><input type="password" value="hunter2" />
    <textarea>a note</textarea>
    <p>Fern Bakery</p><p>5% cash back</p>
    <p>https://example.com/offer?id=77</p><p>jordan@example.com</p><p>Visa ending in 4821</p>
  </main></body></html>`

  test('once, only when shared, and never what is typed', () => {
    expect(says).toContain(
      'When you tap earnrate in the Share menu, it reads the page once, on your iPhone',
    )
    expect(says).toContain(
      'It never reads what you type there, such as a password, only whether a search box is empty',
    )
    const { json, calls, forbidden } = readPage(html, CHASE_PAGE)
    expect(calls).toBe(1)
    expect(forbidden).toEqual([])
    expect(json).toContain('Fern Bakery')
    expect(json).not.toMatch(/Harbor Drug|hunter2|a note/)
  })

  test('nothing from other sites', () => {
    expect(says).toContain('takes nothing from other sites')
    expect(readPage(html, 'https://example.com/offers').json).toBe(
      '{"v":1,"bank":null}',
    )
  })

  test('sent nowhere', () => {
    expect(says).toContain('The app never sends your deals anywhere')
    for (const file of [
      ...sources('earnrateDeals'),
      ...sources('DealsShared'),
      'earnrate/DealsStore.swift',
    ])
      expect(source(file), file).not.toMatch(
        /URLSession|URLRequest|XMLHttp|fetch\(|sendBeacon|WKWebView|import (?:WebKit|Network)\b/,
      )
  })

  test('without its address, card digits, or web and email addresses', () => {
    expect(paragraph('deals-kept')).toContain(
      "Terms stay in the bank's words, minus card digits, web and email addresses, and lines that seem to hold a name. That check can miss something personal. The rest of the page and its address aren't kept",
    )
    const { json } = readPage(html, CHASE_PAGE)
    expect(json).not.toMatch(/example\.com|jordan|4821|accountId|secure\.chase/)
    expect(source('DealsShared/DealParser.swift')).toMatch(
      /mutating func add\(_ line: String, store: String\)[\s\S]*?Words\.isPersonal\(line, store: store\)[\s\S]*?isShort = true\s*\} else \{ kept\.append\(line\)/,
    )
  })
})

describe('what is kept', () => {
  test('every field of a deal, a read and a page that failed is named', () => {
    const says = paragraph('deals-kept')
    expect(says).toContain(
      "For each deal, the app keeps the store, amount, terms, end date, whether it's online or in store, which card it's on, the day you shared it, and whether it's added or hidden",
    )
    expect(says).toContain(
      "It also keeps when each page was read, or couldn't be, with counts",
    )
    const file = saved({ [CHASE]: [deal('Harbor Drug', '10% back')] })
    expect(Object.keys(file.deals[0] ?? {}).sort()).toEqual([
      'amount',
      'bank',
      'cap',
      'cardId',
      'channel',
      'ends',
      'endsText',
      'hidden',
      'key',
      'minimum',
      'page',
      'pageAdded',
      'personAdded',
      'reward',
      'seen',
      'store',
      'terms',
      'unclear',
    ])
    expect(Object.keys(file.reads[0] ?? {}).sort()).toEqual([
      'bank',
      'cardId',
      'day',
      'full',
      'page',
      'pageSays',
      'saved',
    ])
    expect(fields(store, 'DealsUnread')).toEqual([
      'bank',
      'cardId',
      'day',
      'reason',
      'read',
      'pageSays',
    ])
    expect(store).toContain(
      '["format": Self.format, "deals": deals, "unread": rows]',
    )
  })

  test('the list of cards for the Share menu', () => {
    expect(paragraph('deals-files')).toContain(
      "a list of your cards at those banks, by product, with the day each one's page was last read and whether any of its deals still show, so it can ask which card a page is for",
    )
    expect(fields(inbox, 'Card')).toEqual([
      'id',
      'bank',
      'name',
      'colors',
      'read',
      'kept',
    ])
    const labeled = {
      ...WALLET,
      cards: [{ id: CHASE, checkout_label: 'Blue one' }],
    }
    const listed = dealsScreen({ wallet: labeled, today: TODAY })?.banks
    expect(listed?.[0]?.cards[0]?.card.id).toBe(CHASE)
    expect(JSON.stringify(listed)).not.toContain('Blue one')
  })
})

describe('where it is and how it goes', () => {
  const says = paragraph('deals-files')

  test('unreadable while locked and out of backups', () => {
    expect(says).toContain(
      "in files that can't be read while it's locked and are left out of backups",
    )
    for (const file of [store, inbox]) {
      expect(file).toContain('[.protectionKey: FileProtectionType.complete]')
      expect(file).toContain('changes.isExcludedFromBackup = true')
      expect(file).not.toMatch(
        /completeUnless|completeUntil|FileProtectionType\.none/,
      )
    }
    for (const name of ['cardsName', 'timeOrdered'])
      expect(inbox).toMatch(new RegExp(`try write\\(.*${name}`))
  })

  test('not in the wallet, its iCloud copy, widgets or the Watch', () => {
    expect(says).toContain(
      "They're never in your wallet, its iCloud copy, widgets or the Apple Watch app",
    )
    const deals = saved({ [CHASE]: [deal('Harbor Drug', '10% back')] })
    for (const make of [walletCopy, watch, widgets])
      expect(
        JSON.stringify(make({ wallet: WALLET, today: TODAY, deals } as never)),
      ).not.toContain('Harbor Drug')
    expect(store).toContain('.applicationSupportDirectory')
  })

  test('a waiting page goes once its deals are saved', () => {
    expect(says).toContain(
      'A page you share waits in a file of its own until you next use the app',
    )
    const take = store.split('func take(')[1]?.split('func keep(')[0] ?? ''
    expect(take.indexOf('try write(deals')).toBeGreaterThan(0)
    expect(take.indexOf('try inbox.remove(next.url)')).toBeGreaterThan(
      take.indexOf('try write(deals'),
    )
  })

  test('Delete all deals, and an emptied or replaced wallet, take it all', () => {
    expect(says).toContain(
      'deletes every deal, waiting ones too, as does emptying or replacing your wallet',
    )
    expect(store).toMatch(
      /func reset\(\) throws \{[^}]*try inbox\.clear\(\)[^}]*\}\s*try file\.remove\(\)/,
    )
    expect(store).toMatch(/private func empty\(\) throws \{[^}]*\}\s*try reset/)
    expect(store).toMatch(/if cards\.isEmpty \{\s*try empty\(\)/)
    expect(model).toMatch(
      /func deleteDeals\(\) async -> Bool \{\s*do \{ try deals\.reset\(\)/,
    )
    expect(model).toMatch(/replaced: \{[^}]*try deals\.reset\(\)/)
  })

  test("a removed card's deals", () => {
    expect(says).toContain('Removing a card deletes its deals')
    const left = keepDeals({
      deals: saved({
        [CHASE]: [deal('Harbor Drug', '10% back')],
        [USBANK]: [deal('Fern Bakery', '5% back')],
      }),
      wallet: { ...WALLET, cards: [{ id: USBANK }] },
    })
    expect(left.ok && left.deals.deals.map((d) => d.store)).toEqual([
      'Fern Bakery',
    ])
    expect(left.ok && left.deals.reads).toHaveLength(1)
  })

  test('an ended deal, or one with no end date after 60 days', () => {
    expect(says).toContain(
      'A deal stops showing once it ends, or after 60 days if the page gave no end date, and is deleted the next time a page is saved',
    )
    const file = merged(
      NO_DEALS,
      share('chase', [
        deal('Harbor Drug', '10% back'),
        deal('Little Fox Books', '5% back', { ends: 'Expires 12/25/26' }),
      ]),
      CHASE,
    )
    const shown = (today: string) =>
      dealsScreen({ deals: file, wallet: WALLET, today })?.rows.map(
        (r) => r.store,
      )
    expect(shown('2026-12-25')).toContain('Little Fox Books')
    expect(shown('2026-12-26')).toEqual(['Harbor Drug'])
    expect(shown('2027-02-19')).toEqual(['Harbor Drug'])
    expect(shown('2027-02-20')).toEqual([])
    const next = merged(
      file,
      share('usbank', [deal('Fern Bakery', '5% back')]),
      USBANK,
      '2027-02-20',
    )
    expect(next.deals.map((d) => d.store)).toEqual(['Fern Bakery'])
  })
})

describe('asked by Siri, or reminded', () => {
  const says = paragraph('deals-asked')

  test("the answer is the store's deals, their cards and whether they're added", () => {
    expect(says).toContain(
      "once it's unlocked, with the deals, their cards and whether they're added",
    )
    const said = dealsAtStore({
      query: 'Harbor Drug',
      deals: saved({
        [CHASE]: [
          deal('Harbor Drug', '10% back', { added: true }),
          deal('Fern Bakery', '5% back'),
        ],
      }),
      wallet: WALLET,
      today: TODAY,
    })
    expect(said?.say).toMatch(/10% back.*It's added\./)
    expect(said?.say).toContain(said?.rows[0]?.card.name)
    expect(JSON.stringify(said)).not.toContain('Fern Bakery')
    expect(model).toMatch(
      /func dealsAtStore\([^{]*\{[\s\S]*?guard UIApplication\.shared\.isProtectedDataAvailable else \{ throw DealsFailure\.locked \}/,
    )
  })

  test('the reminder is off until Remind me', () => {
    expect(says).toContain(
      'The monthly reminder is off until you tap Remind me',
    )
    expect(model).toContain('bool(forKey: AppModel.dealsRemindKey) ?? false')
  })
})

test('the page names no bank beside Deals, and dates the change', () => {
  for (const id of ['deals-read', 'deals-kept', 'deals-files', 'deals-asked']) {
    expect(paragraph(id)).not.toBe('')
    expect(paragraph(id)).not.toMatch(/Chase|U\.S\. Bank|Amex|American Express/)
  }
  expect(paragraph('deals-read')).toContain('From version 1.9')
  expect(page).toContain(
    "Also December 21: from version 1.9, the iPhone app's Deals, read from a bank's offers page you share, kept only on that iPhone, out of backups and the iCloud copy, and never sent to earnrate.",
  )
})

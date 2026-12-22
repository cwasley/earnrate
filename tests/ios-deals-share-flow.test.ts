import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { beforeAll, describe, expect, test } from 'vitest'
import { saveDeals, useCatalog } from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'
import { ROOT } from './helpers.ts'

const APP = path.join(ROOT, 'ios/earnrate')
const TODAY = '2026-12-21'

const MAIN = `import Foundation
import SwiftUI

extension Color { static let inkSecondary = Color.gray }

struct Asked: Decodable {
    struct Page: Decodable { let bank: DealsBank; let count: Int; let full: Bool; let pageSays: Int?; let end: Bool? }
    struct Refusal: Decodable { let reason: String; let bank: DealsBank? }
    let page: Page?
    let refusal: Refusal?
    let pick: [String]?
    let close: String?
}

let inbox = DealsInbox(directory: URL(filePath: CommandLine.arguments[1]))
let command = CommandLine.arguments[2]
func said(_ failure: Error) -> String { "\\(failure)" }

switch command {
case "share":
    let asked = try JSONDecoder().decode(Asked.self, from: Data(CommandLine.arguments[3].utf8))
    let read: DealsRead
    if let page = asked.page {
        read = .page(DealsPage(bank: page.bank, page: .offers, status: page.full ? .full : .partial, pageSays: page.pageSays,
                               deals: (0..<page.count).map { PageDeal(store: "Fern Bakery \\($0)", amount: "5% cash back", added: false) },
                               reachedEnd: page.end ?? false))
    } else {
        read = .refused(DealsRefusal(reason: .init(rawValue: asked.refusal!.reason)!, bank: asked.refusal!.bank))
    }
    var run = ShareRun(flow: ShareFlow(inbox: inbox, today: "${TODAY}"))
    if asked.close == "reading" { run.close() }
    guard run.start(read) else { print("closed"); break }
    if case .pick(let cards, _) = run.step {
        print("pick", cards.map(\\.id).joined(separator: ","))
        if asked.close == "pick" { run.close() }
        for id in asked.pick ?? [] {
            if !run.pick(cards.first { $0.id == id }!) { print("ignored", id) }
        }
    }
    guard let words = ShareResult(run.step) else { break }
    print(([words.title, words.line] + words.tips.flatMap { [$0.title, $0.line] }).compactMap(\\.self).joined(separator: " / "))
case "cards":
    do {
        guard let cards = try inbox.cards() else { print("none"); break }
        try inbox.writeCards(cards)
        print("wrote")
    } catch { print(said(error)) }
case "waiting":
    do {
        for file in try inbox.waiting() {
            switch file.contents {
            case .share(let cardId, let readOn, let share): print(cardId ?? "null", readOn, String(decoding: share, as: UTF8.self))
            case .damaged: print("damaged", file.url.lastPathComponent)
            }
        }
    } catch { print(said(error)) }
case "order":
    let ids = [0.0, 0.002, 1.0, 60.0, 31_536_000.0].map { DealsInbox.timeOrdered(Date(timeIntervalSince1970: 1_797_000_000 + $0)).uuidString }
    print(ids == ids.sorted())
case "bad":
    for share in [
        DealsInbox.Share(cardId: nil, readOn: "${TODAY}", share: .page(DealsPage(bank: .chase, page: .offers, status: .full, pageSays: nil, deals: []))),
        DealsInbox.Share(cardId: "a", readOn: "${TODAY}", share: .refused(DealsRefusal(reason: .unsupported))),
    ] {
        do { try inbox.leave(share); print("left") } catch { print(said(error)) }
    }
case "remove":
    for file in try inbox.waiting() { try inbox.remove(file.url); try inbox.remove(file.url) }
case "clear": try inbox.clear(); try inbox.clear()
default: fatalError(command)
}
`

const art = { color: '#1d3f7a', chip: '#d9c08a', light: false }
const card = (id: string, bank: string, read: string | null = null) => ({
  id,
  bank,
  name: id,
  colors: art,
  read,
})
const UNLIMITED = card('chase-freedom-unlimited', 'chase')
const FLEX = card('chase-freedom-flex', 'chase')
const CASH = card('usbank-cash-plus', 'usbank')
const CARDS = [UNLIMITED, CASH]

describe.skipIf(process.platform !== 'darwin')(
  'sharing a page (skipped without macOS: run by the Mac job in CI)',
  () => {
    let program = ''

    beforeAll(() => {
      const dir = mkdtempSync(path.join(tmpdir(), 'deals-share-'))
      const main = path.join(dir, 'main.swift')
      writeFileSync(main, MAIN)
      program = path.join(dir, 'share')
      execFileSync('xcrun', [
        'swiftc',
        '-swift-version',
        '5',
        ...readdirSync(path.join(APP, 'DealsShared'))
          .filter((f) => f.endsWith('.swift'))
          .map((f) => path.join(APP, 'DealsShared', f)),
        path.join(APP, 'Shared/CardDrawing.swift'),
        path.join(APP, 'Shared/LedgerParts.swift'),
        path.join(APP, 'earnrateDeals/ShareFlow.swift'),
        path.join(APP, 'earnrateDeals/ShareResult.swift'),
        main,
        '-o',
        program,
      ])
    }, 240_000)

    const run = (dir: string, ...args: string[]) =>
      execFileSync(program, [dir, ...args], { encoding: 'utf8' })
        .replaceAll('\u00a0', ' ')
        .trim()

    const inbox = (cards: unknown = CARDS, banks = ['chase', 'usbank']) => {
      const dir = path.join(
        mkdtempSync(path.join(tmpdir(), 'deals-inbox-')),
        'deals-inbox',
      )
      if (cards !== null) {
        mkdirSync(dir)
        writeFileSync(
          path.join(dir, 'cards.json'),
          JSON.stringify({ format: 1, banks, cards }),
        )
      }
      return dir
    }
    const left = (dir: string) =>
      existsSync(dir) ? readdirSync(dir).filter((f) => f !== 'cards.json') : []
    const only = (dir: string) => {
      const [name = '', ...more] = left(dir)
      expect(more).toEqual([])
      expect(name).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f-]{21}\.json$/)
      return JSON.parse(readFileSync(path.join(dir, name), 'utf8')) as {
        cardId: string | null
        readOn: string
        share: Record<string, unknown>
      }
    }
    const share = (dir: string, asked: object) =>
      run(dir, 'share', JSON.stringify(asked))
    const page = (bank = 'chase', count = 112, more: object = {}) => ({
      page: { bank, count, full: true, pageSays: count, ...more },
    })
    const refusal = (reason: string, bank: string | null = 'chase') => ({
      refusal: { reason, bank },
    })

    test('one card: saved, and the next bank named', () => {
      const dir = inbox()
      expect(share(dir, page())).toBe(
        '112 deals saved / chase-freedom-unlimited / U.S. Bank is next / Go back to earnrate to open it.',
      )
      const file = only(dir)
      expect(file).toMatchObject({
        format: 1,
        cardId: 'chase-freedom-unlimited',
        readOn: TODAY,
        share: { format: 1, bank: 'chase', status: 'full', pageSays: 112 },
      })
      expect(Object.keys(file).sort()).toEqual([
        'cardId',
        'format',
        'readOn',
        'share',
      ])
    })

    test('the engine takes what the inbox hands back', async () => {
      useCatalog(await loadCatalog())
      const dir = inbox()
      share(dir, page('chase', 3))
      const [cardId = '', readOn = '', ...rest] = run(dir, 'waiting').split(' ')
      expect(
        saveDeals({
          share: JSON.parse(rest.join(' ')),
          cardId,
          readOn,
          wallet: { cards: [{ id: cardId }] },
          today: TODAY,
        }),
      ).toMatchObject({ ok: true, saved: 3 })
    })

    test('two cards: nothing is saved until one is picked', () => {
      const dir = inbox([UNLIMITED, FLEX])
      expect(share(dir, page())).toBe(
        'pick chase-freedom-unlimited,chase-freedom-flex',
      )
      expect(left(dir)).toEqual([])
      share(dir, { ...page(), pick: ['chase-freedom-flex'] })
      expect(only(dir).cardId).toBe('chase-freedom-flex')
    })

    test('two cards tapped at once save to the first only', () => {
      const dir = inbox([UNLIMITED, FLEX])
      const pick = ['chase-freedom-flex', 'chase-freedom-unlimited']
      expect(share(dir, { ...page(), pick })).toContain(
        'ignored chase-freedom-unlimited',
      )
      expect(only(dir).cardId).toBe('chase-freedom-flex')
    })

    test('nothing is saved once the sheet is closed', () => {
      const one = inbox()
      expect(share(one, { ...page(), close: 'reading' })).toBe('closed')
      expect(left(one)).toEqual([])
      share(one, { ...refusal('nothing'), close: 'reading' })
      expect(left(one)).toEqual([])
      const two = inbox([UNLIMITED, FLEX])
      share(two, { ...page(), pick: ['chase-freedom-flex'], close: 'pick' })
      expect(left(two)).toEqual([])
    })

    test('the next bank is one still to do in this round', () => {
      const done = '112 deals saved / chase-freedom-unlimited'
      const old = { ...UNLIMITED, read: '2026-11-21' }
      const next = (cards: unknown) =>
        share(inbox(cards), page()).includes('U.S. Bank is next')
      expect(share(inbox([UNLIMITED]), page())).toBe(done)
      expect(next([old, { ...CASH, read: '2026-11-21' }])).toBe(true)
      expect(next([old, { ...CASH, read: '2026-12-20' }])).toBe(false)
      expect(next([UNLIMITED, { ...CASH, read: '2026-12-20' }])).toBe(false)
      const dir = inbox()
      share(dir, page('usbank'))
      expect(share(dir, page())).toBe(done)
      const refused = inbox()
      share(refused, refusal('signed_out', 'usbank'))
      expect(share(refused, page())).toContain('U.S. Bank is next')
    })

    test('a page read today is done, also once none of its deals show', () => {
      const old = { ...UNLIMITED, read: '2026-11-21', kept: true }
      const next = (more: object) =>
        share(inbox([old, { ...CASH, ...more }]), page()).includes(
          'U.S. Bank is next',
        )
      expect(next({ read: TODAY, kept: false })).toBe(false)
      expect(next({ read: '2026-11-21', kept: false })).toBe(true)
      expect(next({ read: null, kept: false })).toBe(true)
    })

    test('a page that can’t be read names the last one only while its deals show', () => {
      const said = (more: object) =>
        share(
          inbox([{ ...UNLIMITED, read: '2026-12-14', ...more }]),
          refusal('too_little'),
        )
      const still = 'Nothing changed. Your Dec 14 deals are still saved.'
      expect(said({ kept: true })).toContain(still)
      expect(said({ kept: false })).toContain('/ Nothing changed. /')
      // Written by an app from before `kept`.
      expect(said({})).toContain(still)
    })

    const REST =
      'Get the rest / Tap Done, scroll to the end of the page, then share it again.'
    const END = "Didn't reach the end? / Scroll down, then share it again."
    const NEXT = 'U.S. Bank is next / Go back to earnrate to open it.'
    test.each([
      [112, CARDS, `This page has 112. / ${REST}`],
      [null, CARDS, `chase-freedom-unlimited / ${END} / ${NEXT}`],
      [40, CARDS, `chase-freedom-unlimited / ${END} / ${NEXT}`],
      [null, [UNLIMITED], `chase-freedom-unlimited / ${END}`],
    ])('partly loaded, the page says %s', (pageSays, cards, words) => {
      const dir = inbox(cards)
      expect(share(dir, page('chase', 40, { full: false, pageSays }))).toBe(
        `40 deals saved / ${words}`,
      )
      expect(only(dir).share).toMatchObject({ status: 'partial' })
    })

    test('partly read but all there: saved as any other, and partial to the app', () => {
      const dir = inbox([CASH])
      const asked = { full: false, pageSays: null, end: true }
      expect(share(dir, page('usbank', 90, asked))).toBe(
        '90 deals saved / usbank-cash-plus',
      )
      const left = only(dir).share
      expect(left).toMatchObject({ status: 'partial', pageSays: null })
      expect(Object.keys(left).sort()).toEqual([
        'bank',
        'deals',
        'format',
        'page',
        'pageSays',
        'status',
      ])
    })

    test('one deal and thousands read right', () => {
      expect(share(inbox(), page('chase', 1))).toMatch(/^1 deal saved \//)
      expect(share(inbox(), page('chase', 1200))).toMatch(/^1,200 deals saved/)
    })

    test.each(['nothing', 'too_little'])('a page refused as %s', (reason) => {
      const dir = inbox()
      const again =
        'Try once more / Let the page finish loading, then share it again.'
      expect(share(dir, refusal(reason))).toBe(
        `Couldn't read this page / Nothing changed. / ${again}`,
      )
      expect(only(dir)).toMatchObject({
        cardId: 'chase-freedom-unlimited',
        share: { refused: reason, bank: 'chase' },
      })
      const two = inbox([
        { ...UNLIMITED, read: '2026-10-02' },
        { ...FLEX, read: '2026-11-21' },
        { ...CASH, read: '2026-12-01' },
      ])
      expect(share(two, refusal(reason))).toBe(
        `Couldn't read this page / Nothing changed. Your Nov 21 deals are still saved. / ${again}`,
      )
      expect(only(two).cardId).toBeNull()
      expect(run(two, 'waiting')).toMatch(/^null 2026-12-21 \{/)
    })

    test('signed out', () => {
      const dir = inbox()
      expect(share(dir, refusal('signed_out'))).toBe(
        "You're signed out / Sign in, then share your offers page.",
      )
      expect(only(dir).share).toMatchObject({ refused: 'signed_out' })
    })

    test.each([
      [
        'another site',
        CARDS,
        ['chase', 'usbank'],
        refusal('unsupported', null),
        'No deals on this page / Open your offers at Chase or U.S. Bank, then share that page.',
      ],
      [
        'another site with one bank on',
        CARDS,
        ['usbank'],
        refusal('unsupported', null),
        'No deals on this page / Open your offers at U.S. Bank, then share that page.',
      ],
      [
        'a page that names no bank',
        CARDS,
        ['chase', 'usbank'],
        refusal('nothing', null),
        "Couldn't read this page / Nothing changed. / Try once more / Let the page finish loading, then share it again.",
      ],
      [
        'a bank that is off',
        CARDS,
        ['usbank'],
        page(),
        'Chase deals are off for now / Nothing was saved.',
      ],
      [
        'every bank off',
        [],
        [],
        page(),
        'Deals are off for now / Nothing was saved.',
      ],
      [
        'a bank with no card',
        [UNLIMITED],
        ['chase', 'usbank'],
        page('usbank'),
        'No U.S. Bank card in My wallet / Add it in earnrate, then share again.',
      ],
      [
        'no list of cards yet',
        null,
        [],
        page(),
        'Nothing saved yet / Open earnrate once, then share again.',
      ],
    ])('%s saves nothing', (_, cards, banks, asked, words) => {
      const dir = inbox(cards, banks)
      expect(share(dir, asked)).toBe(words)
      expect(left(dir)).toEqual([])
    })

    test('a failed write is never shown as saved', () => {
      const dir = inbox()
      chmodSync(dir, 0o500)
      try {
        expect(share(dir, page())).toBe(
          "Couldn't save these deals / Nothing was saved. Try sharing the page again.",
        )
        expect(left(dir)).toEqual([])
      } finally {
        chmodSync(dir, 0o700)
      }
    })

    test('a damaged file is reported, never read as empty', () => {
      const dir = inbox()
      share(dir, page())
      const good = left(dir)[0] ?? ''
      const text = readFileSync(path.join(dir, good), 'utf8')
      const whole = JSON.parse(text) as Record<string, unknown>
      const bad = [
        text.slice(0, 40),
        '',
        ...[{ format: 2 }, { readOn: 'yesterday' }, { cardId: null }].map((c) =>
          JSON.stringify({ ...whole, ...c }),
        ),
      ]
      bad.forEach((bytes, i) => {
        writeFileSync(
          path.join(
            dir,
            `0000000${String(i)}-0000-7000-8000-000000000000.json`,
          ),
          bytes,
        )
      })
      const lines = run(dir, 'waiting').split('\n')
      expect(lines.map((l) => l.split(' ')[0])).toEqual([
        ...bad.map(() => 'damaged'),
        'chase-freedom-unlimited',
      ])
    })

    test('a half-written share is never handed over, and the next one clears it', () => {
      const dir = inbox()
      writeFileSync(path.join(dir, '.writing-stopped'), '{"format":1,')
      expect(run(dir, 'waiting')).toBe('')
      share(dir, page())
      only(dir)
    })

    test('a locked phone is neither empty nor damaged', () => {
      const dir = inbox()
      share(dir, page())
      const file = path.join(dir, left(dir)[0] ?? '')
      chmodSync(file, 0)
      expect(run(dir, 'waiting')).toBe('locked')
      chmodSync(path.join(dir, 'cards.json'), 0)
      expect(run(dir, 'cards')).toBe('locked')
    })

    test('names sort by when they were left', () => {
      expect(run(inbox(), 'order')).toBe('true')
    })

    test('a page with no card and another site never go in', () => {
      const dir = inbox()
      expect(run(dir, 'bad')).toBe('failed\nfailed')
      expect(left(dir)).toEqual([])
    })

    test('the list of cards keeps its shape', () => {
      const cards = [{ ...UNLIMITED, read: '2026-11-21', kept: false }, CASH]
      const dir = inbox(cards)
      expect(run(dir, 'cards')).toBe('wrote')
      expect(
        JSON.parse(readFileSync(path.join(dir, 'cards.json'), 'utf8')),
      ).toEqual({ format: 1, banks: ['chase', 'usbank'], cards })
      writeFileSync(path.join(dir, 'cards.json'), '{')
      expect(run(dir, 'cards')).toBe('damaged')
      expect(run(inbox(null), 'cards')).toBe('none')
    })

    test('taking and clearing', () => {
      const dir = inbox()
      share(dir, page())
      run(dir, 'remove')
      expect(readdirSync(dir)).toEqual(['cards.json'])
      share(dir, page())
      run(dir, 'clear')
      expect(existsSync(dir)).toBe(false)
      expect(run(dir, 'waiting')).toBe('')
    })
  },
)

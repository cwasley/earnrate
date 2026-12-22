import { readFile } from 'node:fs/promises'
import { EVERYDAY_PURCHASES } from '../src/engine/cheat-sheet.ts'
import { beforeAll, describe, expect, test } from 'vitest'
import { loadApplePoi, loadCatalog, loadPlaceWords } from '../src/data/load.ts'
import { recommend } from '../src/engine/recommend.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { bonusRules } from '../src/engine/bonus-rules.ts'
import { compareOffers, OFFERS_MAY_DIFFER } from '../src/engine/offers.ts'
import { simulateCatalog, typicalSpendLines } from '../src/engine/simulate.ts'
import { ALL_PERSONAL_CARDS } from '../src/engine/explore.ts'
import { cardText } from '../src/format/card-text.ts'
import { catalogFile } from '../src/data/load.ts'
import { reportStart } from '../src/engine/wallet-report.ts'
import { wholeDollars } from '../src/engine/text.ts'
import { walletReportInput } from '../site/rate/own-report.ts'
import {
  about,
  addCard,
  answer,
  arrival,
  arrivals,
  bestSetups,
  bills,
  bonusRulesScreen,
  brief,
  cardFeeCheck,
  feeCheckView,
  cardIndex,
  cardPage,
  applePayText,
  cards,
  catalogInfo,
  compareCards,
  comparePicker,
  checkCatalog,
  cardSettings,
  editCard,
  editPastCards,
  editSettings,
  home,
  moveOffer,
  nearby,
  nextCard,
  notice,
  noticeMornings,
  NOTICES_A_DAY,
  nudgeStop,
  protection,
  nudgeStores,
  nudgeTargets,
  nudgeWatch,
  pastCards,
  places,
  ratingMoment,
  recordPurchase,
  reminders,
  REMINDER_TITLE_ROOM,
  removal,
  removeCard,
  setup,
  shortNames,
  SIRI_STORE_IDS,
  suggest,
  travel,
  useApplePoi,
  useCatalog,
  usePlaceWords,
  walletCards,
  walletHome,
  walletWorth,
  walletPass,
  walletSettings,
  widgets,
  type Arrival,
  type Change,
  type NudgeLog,
  type NoticeLog,
} from '../ios/engine/entry.ts'
import { ratingDue } from '../ios/engine/rating.ts'
import { passForm } from '../site/app/pass-request.ts'
import { ABROAD } from '../src/engine/recommend.ts'
import { billsAudit } from '../src/engine/bills.ts'

const today = '2026-11-19'
const held = {
  cards: [
    { id: 'amex-gold' },
    { id: 'chase-sapphire-preferred' },
    { id: 'citi-double-cash' },
  ],
}

let catalog: Catalog

beforeAll(async () => {
  catalog = await loadCatalog()
  useCatalog(catalog)
  useApplePoi(await loadApplePoi(undefined, catalog))
  usePlaceWords(await loadPlaceWords(undefined, catalog))
})

describe('the iPhone app bridge', () => {
  test('the store tab starts with the everyday purchases', () => {
    expect(home().quick).toContain('Groceries')
    expect(home().quick).toContain('Costco')
    expect(home().searchPrompt).toBe('Store or category')
    expect(home().noCards).toBe('No cards yet')
  })

  test('Siri learns about 40 known stores by name, with the short names people say', () => {
    const stores = home().siriStores
    expect(stores).toHaveLength(SIRI_STORE_IDS.length)
    expect(stores.length).toBeLessThanOrEqual(45)
    expect(stores).toContainEqual({ name: 'Target', also: [] })
    expect(stores).toContainEqual({
      name: 'The Home Depot',
      also: ['Home Depot'],
    })
    expect(stores).toContainEqual({ name: 'CVS Pharmacy', also: ['CVS'] })
    const said = stores.flatMap((s) => [s.name, ...s.also])
    expect(said.filter((s) => /apple/i.test(s))).toEqual([])
  })

  test("a widget set to a renamed cheat sheet row finds the row's new label", async () => {
    const swift = await readFile(
      'ios/earnrate/Shared/SharedSheet.swift',
      'utf8',
    )
    const table = /renamedRows: \[String: String\] = \[([^\]]*)\]/.exec(swift)
    const renames = [
      ...(table?.[1] ?? '').matchAll(/"([^"]+)":\s*"([^"]+)"/g),
    ].map(([, from, to]) => ({ from, to }))
    const labels = EVERYDAY_PURCHASES.map((p) => p.label)
    expect(renames).toContainEqual({ from: 'Travel', to: 'Flights & travel' })
    for (const { from, to } of renames) {
      expect(labels).toContain(to)
      expect(labels).not.toContain(from)
    }
  })

  test('a screen the engine could not answer says what failed and offers a retry', () => {
    const { failed } = home()
    expect(failed.retry).toBe('Try again')
    expect(failed.pastCards).toBe("Couldn't load your past cards")
    expect(failed.change).toBe("Couldn't change My wallet")
    expect(failed.link).toBe(moveOffer({ fragment: 'nonsense' }).title)
    for (const text of Object.values(failed)) expect(text).not.toBe('')
    const wallet = walletWith(['amex-gold'])
    const mine = walletHome({ wallet, today })
    expect(mine.cardPage).toBe('Card page')
    expect(mine.sheet?.pass.failed).toBe(walletPass({ wallet, today })?.failed)
  })

  test('suggestions name stores and kinds of places, names first', () => {
    const found = suggest({ query: 'whole' }).suggestions
    expect(found[0]).toEqual({
      text: 'Whole Foods Market',
      kind: 'store',
      query: 'Whole Foods Market',
      label: 'Whole Foods Market',
    })
    expect(suggest({ query: 'gas' }).suggestions).toContainEqual(
      expect.objectContaining({ text: 'Gas stations', kind: 'place' }),
    )
    expect(suggest({ query: '  ' }).suggestions).toEqual([])
    expect(suggest({ query: 'e', limit: 3 }).suggestions).toHaveLength(3)
  })

  test('suggestions match the start of a word, never inside one', () => {
    const texts = (query: string) =>
      suggest({ query }).suggestions.map((s) => s.text)
    expect(texts('IRS')).toEqual(['Taxes'])
    expect(texts('star')).toContain('Starbucks')
    expect(texts('whole')[0]).toBe('Whole Foods Market')
    expect(texts('mc')).toContain("McDonald's")
    expect(texts('7-ele')).toContain('7-Eleven')
    expect(texts('eleven')).toContain('7-Eleven')
    expect(texts('foods mar')).toContain('Whole Foods Market')
  })

  test('an exact store alias ranks above other stores with that prefix', () => {
    const texts = (query: string) =>
      suggest({ query }).suggestions.map((s) => s.text)
    expect(texts('Delta')[0]).toBe('Delta Air Lines')
    expect(texts('Delta Stays')[0]).toBe('Delta Stays')
    expect(texts('Delta Hotels')[0]).toBe('Delta Hotels')
  })

  test('text that matches nothing still gets a row, which asks it as typed', () => {
    expect(suggest({ query: ' zzyzx hardware ' }).suggestions).toEqual([
      {
        text: 'zzyzx hardware',
        kind: 'search',
        query: 'zzyzx hardware',
        label: 'Search for “zzyzx hardware”',
      },
    ])
    const asked = answer({ query: 'zzyzx hardware', today })
    expect(asked.kinds).not.toBeNull()
  })

  test('a typed amount keeps the suggestions coming, and rides along on a tap', () => {
    const [hertz] = suggest({ query: 'Hertz 200' }).suggestions
    expect(hertz).toEqual({
      text: 'Hertz',
      kind: 'store',
      query: 'Hertz $200',
      label: 'Hertz\u00a0·\u00a0$200',
    })
    expect(suggest({ query: '$45 at whole' }).suggestions[0]?.query).toBe(
      'Whole Foods Market $45',
    )
    const asked = answer({ query: hertz?.query ?? '', today })
    expect([asked.title, asked.amount]).toEqual(['Hertz', '$200'])
  })

  test("This purchase's amount takes the place of one typed, and 0 clears it", () => {
    const chip = (query: string, amount?: number) =>
      answer({
        query,
        today,
        wallet: held,
        ...(amount === undefined ? {} : { amount }),
      })
    expect(chip('Hertz').amount).toBeNull()
    expect(chip('Hertz').amountAsk.label).toBe('Amount')
    expect(chip('Hertz', 80).amount).toBe('$80')
    expect(chip('Hertz 200', 80.5).amount).toBe('$80.50')
    expect(chip('Hertz 200', 0).amount).toBeNull()
    expect(chip('Hertz', 80).record?.amount).toBe(80)
  })

  test('with no cards saved, an answer ranks every card and says so', () => {
    const a = answer({ query: 'Whole Foods', today })
    expect(a.scope).toBe('every')
    expect(a.canChooseScope).toBe(false)
    expect(a.scopeNote).toMatch(/every personal card/)
    expect(a.scopeAdd).toBe('Add yours in My wallet')
    expect(a.scopeNote).toContain(a.scopeAdd)
    expect(a.title).toBe('Whole Foods Market')
    expect(a.subtitle).toBeNull()
    expect(
      a.footer.some((l) =>
        l.startsWith('Assumes Whole Foods Market counts as a supermarket'),
      ),
    ).toBe(true)
    expect(a.pick?.label).toBe('Best card')
    expect(a.rows).toHaveLength(7)
    expect(a.rows.map((r) => r.card.id)).not.toContain(a.pick?.cardId)
    expect(a.rows[0]?.rank).toBe(2)
    expect(a.more).toBeGreaterThan(0)
    expect(a.moreLabel).toMatch(/^Show all \d+ cards$/)
    expect(a.footer.some((l) => l.startsWith('Category code:'))).toBe(false)
    const all = answer({ query: 'Whole Foods', today, all: true })
    expect(all.more).toBe(0)
    expect(all.rows.length).toBeGreaterThan(8)
  })

  test('a bare travel site assumes a hotel booking, and a brand booked through one is that booking', () => {
    const site = answer({ query: 'Capital One Travel', today })
    expect([site.title, site.pick?.cardId]).toEqual([
      'Hotel through Capital One Travel',
      'capital-one-venture-x',
    ])
    expect(site.footer).toContain('Assumes a hotel booking.')
    const hilton = answer({ query: 'Hilton through Chase Travel', today })
    expect([hilton.title, hilton.pick?.cardId]).toEqual([
      'Hilton through Chase Travel',
      'chase-sapphire-reserve',
    ])
    expect(hilton.footer).toContain(
      'Booked through Chase Travel, not with Hilton, so a card that earns more at Hilton may earn only its everyday rate here.',
    )
  })

  test("with cards saved, the pick is the engine's own recommendation", () => {
    const a = answer({ query: 'Whole Foods $80', wallet: held, today })
    const rec = recommend(
      catalog,
      WalletSchema.parse(held),
      {
        merchant: 'Whole Foods',
        amount: 80,
        channel: null,
        date: today,
        country: 'US',
      },
      undefined,
      { today },
    )
    expect(a.scope).toBe('yours')
    expect(a.canChooseScope).toBe(true)
    expect(a.pick?.cardId).toBe(rec.decision?.cardId)
    expect(a.pick).toMatchObject({
      label: 'Use',
      name: 'Amex Gold',
      detail: '4% back, about $3.20',
      reason: '4x Amex Membership Rewards at supermarkets',
    })
    expect(a.subtitle).toBe('$80')
    expect(a.rows.map((r) => r.card.id)).toEqual(
      rec.ranked.slice(1).map((r) => r.cardId),
    )
    expect(a.rows[0]?.reason).toBe('2% cash back on everything else')
    const plain = answer({ query: 'Walgreens', wallet: held, today })
    expect(
      plain.rows.find((r) => r.card.id === 'amex-gold')?.reason ??
        plain.pick?.reason,
    ).toBe('1x Amex Membership Rewards on everything else')
    expect(a.rows[0]?.why).toEqual(rec.ranked[1]?.reasoning)
  })

  test('a pick says when it beats the everyday card', () => {
    const wallet = { cards: [{ id: 'amex-gold' }, { id: 'citi-double-cash' }] }
    const beats = (query: string, extra: { scope?: 'every' } = {}) =>
      answer({ query, wallet, today, ...extra }).pick?.beatsEveryday
    expect(beats('Whole Foods')).toBe(true)
    expect(beats('Target')).toBe(false)
    expect(beats('Whole Foods', { scope: 'every' })).toBe(false)
    expect(answer({ query: 'Whole Foods', today }).pick?.beatsEveryday).toBe(
      false,
    )
    expect(
      answer({
        query: 'Whole Foods',
        wallet: { cards: [{ id: 'amex-gold' }] },
        today,
      }).pick?.beatsEveryday,
    ).toBe(false)
  })

  test('someone with cards can still ask every card, with theirs marked', () => {
    const a = answer({
      query: 'Whole Foods',
      wallet: held,
      scope: 'every',
      today,
    })
    expect(a.scope).toBe('every')
    expect(a.canChooseScope).toBe(true)
    expect(a.scopeAdd).toBeNull()
    expect(
      answer({
        query: 'Whole Foods',
        wallet: held,
        scope: 'every',
        today,
        all: true,
      })
        .rows.filter((r) => r.card.held)
        .map((r) => r.card.id)
        .sort(),
    ).toEqual(held.cards.map((c) => c.id).sort())
  })

  test('a store earnrate does not know asks what kind of place it is', () => {
    const unknown = answer({ query: 'Corner Bodega Xyz', today })
    expect(unknown.kinds?.prompt).toBe(
      'What kind of place is “Corner Bodega Xyz”?',
    )
    expect(unknown.kinds?.lead).toMatch(/Tap the kind of place it is/)
    expect(unknown.callouts.join(' ')).not.toMatch(/doesn't know/)
    expect(unknown.kinds?.quick.map((k) => k.label)).toContain('Supermarket')
    const asGrocery = answer({
      query: 'Corner Bodega Xyz',
      kind: 'grocery.supermarket',
      today,
    })
    expect(asGrocery.kind).toBe('grocery.supermarket')
    expect(asGrocery.pick?.cardId).toBe(
      answer({ query: 'Supermarkets', today }).pick?.cardId,
    )
    expect(answer({ query: 'Whole Foods', today }).kinds).toBeNull()
  })

  test('an everyday word titles its answer, with the category it ranks under it', () => {
    const groceries =
      "Ranks purchases at supermarkets; superstores and warehouse clubs don't count."
    for (const wallet of [undefined, held]) {
      const tapped = answer({ query: 'Groceries', wallet, today })
      expect(tapped.title).toBe('Groceries')
      expect(tapped.subtitle).toBe(groceries)
      expect(tapped.footer).not.toContain(groceries)
      expect(answer({ query: 'groceries', wallet, today }).title).toBe(
        'Groceries',
      )
    }
    expect(answer({ query: 'groceries $80', today }).subtitle).toBe(
      `$80 · ${groceries}`,
    )
    expect(
      home().quick.map((q) => {
        const a = answer({ query: q, today })
        return [a.title, a.subtitle]
      }),
    ).toEqual([
      ['Groceries', groceries],
      ['Dining', 'Ranks purchases at restaurants.'],
      ['Gas', 'Ranks purchases at gas stations.'],
      ['Amazon', null],
      ['Costco', null],
      ['Flights', null],
      ['Hotels', null],
      ['Netflix', null],
      ['Drugstores', 'Ranks purchases at drugstores and pharmacies.'],
      ['Everything else', null],
    ])
    const own = answer({ query: 'Supermarkets', today })
    expect(own.title).toBe('Supermarkets')
    expect(own.subtitle).toBeNull()
    expect(own.footer).toContain(groceries)
    const store = answer({ query: 'Whole Foods', today })
    expect(store.title).toBe('Whole Foods Market')
    expect(store.subtitle).toBeNull()
    expect(answer({ query: 'Costco', today }).footer).toContain(
      'Assumes Costco counts as a warehouse club.',
    )
  })

  test('cards come common first, then by issuer with business cards apart', () => {
    const all = cards({ wallet: held })
    expect(all.quick.map((c) => c.id)).toContain('chase-sapphire-preferred')
    expect(all.quick.find((c) => c.id === 'amex-gold')?.held).toBe(true)
    const personal = all.groups.filter((g) => g.id.startsWith('personal:'))
    const business = all.groups.filter((g) => g.id.startsWith('business:'))
    expect(all.groups).toEqual([...personal, ...business])
    expect(business.length).toBeGreaterThan(0)
    const titles = personal.map((g) => g.title)
    expect(titles).toEqual([...titles].sort((a, b) => a.localeCompare(b)))
    expect(
      business
        .flatMap((g) => g.cards)
        .every((c) => catalog.cards.find((k) => k.id === c.id)?.business),
    ).toBe(true)
    const letters = all.groups.map((g) => g.index).filter((i) => i !== '')
    expect(new Set(letters).size).toBe(letters.length)
    const amex = all.groups.find((g) => g.title === 'American Express')
    expect(amex?.cards.find((c) => c.id === 'amex-gold')?.held).toBe(true)
    expect(amex?.cards.find((c) => c.id === 'amex-platinum')?.held).toBe(false)
    const found = cards({ query: 'sapphire' }).groups
    expect(found).toHaveLength(1)
    expect(found[0]?.cards.map((c) => c.id)).toContain(
      'chase-sapphire-preferred',
    )
    expect(cards({ query: 'zzzz nothing' }).groups).toEqual([])
    expect(
      cards({ query: 'chase' })
        .groups[0]?.cards.slice(0, 4)
        .map((c) => c.id),
    ).toEqual([
      'chase-sapphire-preferred',
      'chase-freedom-unlimited',
      'chase-freedom-flex',
      'chase-prime-visa',
    ])
  })

  test("a card's drawing uses its color and says when it's light", () => {
    const gold = cards({}).quick.find((c) => c.id === 'amex-gold')
    expect(gold?.art.color).toMatch(/^#[0-9a-f]{6}$/i)
    expect(gold?.art.light).toBe(true)
  })

  test('adding and removing go through the wallet rules', () => {
    const added = addCard({ wallet: null, id: 'amex-gold', today })
    expect(added.ok).toBe(true)
    if (!added.ok) return
    expect(added.wallet?.cards.map((c) => c.id)).toEqual(['amex-gold'])
    expect(
      walletCards({ wallet: added.wallet }).cards.map((c) => c.id),
    ).toEqual(['amex-gold'])
    const twice = addCard({ wallet: added.wallet, id: 'amex-gold', today })
    expect(twice).toEqual({
      ok: false,
      error: 'amex-gold is already in the wallet. Update it instead.',
    })
    expect(addCard({ wallet: null, id: 'no-such-card', today }).ok).toBe(false)
    const removed = removeCard({ wallet: added.wallet, id: 'amex-gold' })
    expect(removed).toEqual({ ok: true, wallet: null, notes: [] })
    expect(walletCards({ wallet: null })).toEqual({
      cards: [],
      problems: [],
      kind: 'any',
    })
  })

  test("a card's page has its rates, offer, credits and fees", () => {
    const page = cardPage({ id: 'amex-gold', today })
    expect(page.name).toBe('American Express Gold Card')
    expect(page.shortName).toBe('Amex Gold')
    expect(page.fee).toBe('$325 a year')
    expect(page.earning).toContain(
      '1x Amex Membership Rewards on everything else',
    )
    expect(page.offer?.asOf).toMatch(/^Per the bank's page as of /)
    expect(page.credits.length).toBeGreaterThan(0)
    expect(page.foreignFee).toBe('No foreign transaction fee')
    expect(page.sources.length).toBeGreaterThan(0)
    expect(page.held).toBe(false)
    expect(cardPage({ id: 'amex-gold', wallet: held, today }).held).toBe(true)
    expect(() => cardPage({ id: 'no-such-card', today })).toThrow(
      "Unknown card 'no-such-card'.",
    )
  })

  test("a card's page has a narrow name for a title its short name can't fill", () => {
    const page = cardPage({ id: 'amex-marriott-bonvoy-business', today })
    expect(page.shortName).toBe('Marriott Bonvoy Business American Express')
    expect(page.narrowName).toBe('Marriott Bonvoy Business')
    expect(cardPage({ id: 'amex-gold', today }).narrowName).toBe('Amex Gold')
  })

  test('every card row, compare title and pick carries the narrow name too', () => {
    const marriott = 'amex-marriott-bonvoy-business'
    const pair = compareCards({
      a: marriott,
      b: 'citi-aadvantage-platinum-select',
      today,
    })
    expect(pair.a.narrowName).toBe('Marriott Bonvoy Business')
    expect(pair.b.shortName).toBe(
      'Citi / AAdvantage Platinum Select World Elite Mastercard',
    )
    expect(pair.b.narrowName).toBe('AAdvantage Platinum')
    expect(pair.narrowTitle).toBe(
      'Marriott Bonvoy Business vs AAdvantage Platinum',
    )
    expect(pair.narrowTitleSwapped).toBe(
      'AAdvantage Platinum vs Marriott Bonvoy Business',
    )
    const picker = comparePicker({ id: marriott })
    expect(picker.title).toBe(
      'Compare Marriott Bonvoy Business American Express with',
    )
    expect(picker.narrowTitle).toBe('Compare Marriott Bonvoy Business with')
    expect(comparePicker({}).narrowTitle).toBe(comparePicker({}).title)
    const pick = answer({
      query: 'Dining',
      wallet: walletWith([marriott]),
      today,
    }).pick
    expect(pick?.narrowName).toBe('Marriott Bonvoy Business')
  })
  test('after adding cards, setup asks only for picks, memberships and activations', () => {
    const ids = [
      'chase-freedom-flex',
      'chase-prime-visa',
      'bank-of-america-customized-cash-rewards',
      'citi-double-cash',
    ]
    const wallet = walletWith(ids)
    const s = setup({ wallet, ids, today })
    expect(s.cards.map((c) => c.card.id)).toEqual([
      'chase-freedom-flex',
      'bank-of-america-customized-cash-rewards',
    ])
    const flex = s.cards[0]
    expect(flex?.activations[0]?.label).toMatch(/^Grocery stores/)
    const bofa = s.cards[1]
    expect(bofa?.picks[0]).toMatchObject({
      single: true,
      count: '0 of 1 picked',
    })
    expect(s.memberships?.toggles.map((t) => t.id)).toEqual(['amazon-prime'])
    expect(s.memberships?.menus.map((m) => m.label)).toEqual([
      'BofA Rewards tier',
    ])
    const picked = ok(
      editCard({
        wallet,
        id: 'bank-of-america-customized-cash-rewards',
        edit: { pick: { choice: 'three-percent', option: 'dining' } },
        today,
      }),
    )
    const again = setup({ wallet: picked, ids, asked: s.asked, today })
    expect(again.cards.map((c) => c.card.id)).toEqual(
      s.cards.map((c) => c.card.id),
    )
    expect(again.cards[1]?.picks[0]?.count).toBe('1 of 1 picked')
    expect(setup({ wallet, ids: ['citi-double-cash'], today })).toMatchObject({
      cards: [],
      memberships: null,
    })
  })

  test('a card added with an annual fee is asked its fee date, and it can be skipped', () => {
    const ids = ['amex-gold', 'citi-double-cash']
    const wallet = walletWith(ids)
    const s = setup({ wallet, ids, today })
    const gold = s.cards.find((c) => c.card.id === 'amex-gold')
    expect(gold?.renewal).toMatchObject({
      label: 'Renewal date',
      month: 0,
      day: 0,
    })
    expect(gold?.renewal?.why).toMatch(/^When its annual fee posts/)
    expect(s.cards.some((c) => c.card.id === 'citi-double-cash')).toBe(false)
    expect(s.skip).toBe('Skip')
    expect(s.lead, 'a fee date alone changes no pick').toBeNull()
    expect(
      setup({
        wallet: walletWith(['chase-freedom-flex']),
        ids: ['chase-freedom-flex'],
        today,
      }).lead,
    ).toMatch(/^These change which card earns the most/)
    const dated = ok(
      editCard({
        wallet,
        id: 'amex-gold',
        edit: { anniversary: { month: 3, day: 14 } },
        today,
      }),
    )
    const again = setup({ wallet: dated, ids, asked: s.asked, today })
    expect(
      again.cards.find((c) => c.card.id === 'amex-gold')?.renewal,
    ).toMatchObject({ month: 3, day: 14, clearable: true })
    expect(
      setup({ wallet: dated, ids, today }).cards.find(
        (c) => c.card.id === 'amex-gold',
      )?.renewal ?? null,
    ).toBeNull()
  })

  test("My wallet's cheat sheet with the REI card beside a card that charges a foreign fee: its Abroad row says what it earns and where, and one line below says so", () => {
    const w = walletHome({
      wallet: walletWith([
        'capital-one-rei-co-op-mastercard',
        'amex-blue-cash-everyday',
      ]),
      today,
    })
    const rows =
      w.sheet?.rows.filter(
        (r) => r.cardId === 'capital-one-rei-co-op-mastercard',
      ) ?? []
    expect(rows.length).toBeGreaterThan(0)
    for (const r of rows) {
      expect(r.rate).toBe('1.5% · REI only')
      expect(r.note ?? '').not.toMatch(/spent only/)
    }
    expect(w.sheet?.previewBrandOnly).toEqual([])
    expect(w.sheet?.brandOnly).toEqual([
      'REI Co-op Mastercard rewards can be spent only at REI.',
    ])
  })

  test('The collapsed cheat sheet explains brand-only rewards once for the visible rows', () => {
    const { sheet } = walletHome({
      wallet: walletWith(['td-bank-nordstrom-visa']),
      today,
    })
    expect(sheet?.fewer).toBe('Show less')
    expect(sheet?.rows.slice(0, sheet.shown).map((r) => r.cardId)).toEqual([
      null,
      null,
      null,
    ])
    expect(sheet?.previewBrandOnly).toEqual([
      'Nordy Club points can be spent only at Nordstrom or Nordstrom Rack.',
    ])
  })

  test('My wallet has the to-do, the cheat sheet and each card', () => {
    const wallet = walletWith([
      'amex-gold',
      'chase-freedom-flex',
      'chase-sapphire-preferred',
      'citi-double-cash',
    ])
    const w = walletHome({ wallet, today })
    expect(w.todo.find((t) => t.cardId === 'chase-freedom-flex')).toMatchObject(
      { button: 'Activate', focus: 'activations' },
    )
    expect(w.sheet?.rows.find((r) => r.label === 'Groceries')).toMatchObject({
      cardId: 'amex-gold',
      rate: '4%',
    })
    expect(
      w.sheet?.rows.find((r) => r.label === 'Streaming (Netflix)')?.query,
    ).toBe('Netflix')
    expect(w.todoShown).toBe(2)
    expect(w.cards).toHaveLength(4)
    expect(w.cards.find((c) => c.card.id === 'amex-gold')?.renewal).toBe(
      'Add renewal date',
    )
    expect(w.score).toEqual({ open: 'See your earnrate score' })
    expect(walletHome({ wallet: null, today })).toMatchObject({
      todo: [],
      sheet: null,
      cards: [],
      score: null,
    })
  })

  test("My wallet's worth tile is /rate's figure at typical spending", () => {
    const ids = ['amex-gold', 'chase-sapphire-preferred', 'citi-double-cash']
    const wallet = walletWith(ids)
    const worth = walletWorth({ wallet, today })
    const site = reportStart(
      catalog,
      walletReportInput(catalog, WalletSchema.parse(wallet)),
      today,
      {
        lines: typicalSpendLines(catalog).filter(
          (l) => l.merchant.source !== 'none',
        ),
        typical: true,
      },
    )
    expect(site.range).not.toBeNull()
    expect(worth?.value).toBe(wholeDollars(site.net))
    expect(worth?.assumes[0]).toMatch(/^On typical U\.S\. spending/)
    expect(worth?.assumes[1]).toMatch(
      /^\$[\d,]+ in rewards, less \$420 in fees\.$/,
    )
    expect(worth?.assumes[2]).toBe(
      `Up to ${wholeDollars(site.range?.high ?? 0)} if you use every credit.`,
    )
    expect(worth?.assumes.some((a) => a.startsWith('Points count at'))).toBe(
      true,
    )
    expect(walletWorth({ wallet: walletWith([]), today })).toBeNull()
    expect(walletWorth({ wallet: null, today })).toBeNull()
  })

  test("the worth tile's (i) names this quarter's to-dos it counts as done", () => {
    const flex = walletWorth({
      wallet: walletWith(['chase-freedom-flex']),
      today,
    })
    expect(flex?.assumes).toContain(
      'Counts activating Chase Freedom Flex this quarter as done.',
    )
    const both = walletWorth({
      wallet: walletWith(['chase-freedom-flex', 'usbank-cash-plus']),
      today,
    })
    expect(both?.assumes).toContain(
      'Counts activating Chase Freedom Flex this quarter and picking your U.S. Bank Cash+ categories as done.',
    )
    expect(
      walletWorth({
        wallet: walletWith(['citi-double-cash']),
        today,
      })?.assumes.some((a) => a.startsWith('Counts ')),
    ).toBe(false)
  })

  test('once a credit is answered, the tile speaks of the rest of the credits', () => {
    const gold = catalog.cards.find((k) => k.id === 'amex-gold')
    const [used] = (gold?.credits ?? []).map((x) => x.id)
    const wallet = walletWith(['amex-gold', 'citi-double-cash']) as {
      cards: { id: string }[]
    }
    const one = {
      ...wallet,
      cards: wallet.cards.map((h) =>
        h.id === 'amex-gold' ? { ...h, enrolled: [used] } : h,
      ),
    }
    const worth = walletWorth({ wallet: one, today })
    expect(
      worth?.assumes.some((a) =>
        /^Up to \$[\d,]+ if you use the rest of your credits\.$/.test(a),
      ),
    ).toBe(true)
    expect(worth?.assumes.join(' ')).not.toContain('every credit')
  })

  test('the worth tile counts only credits marked as used, with no “up to” once every one is answered', () => {
    const gold = catalog.cards.find((k) => k.id === 'amex-gold')
    const ids = [
      ...(gold?.credits ?? []).map((x) => x.id),
      ...(gold?.free_nights ?? []).map((x) => x.id),
    ]
    const [used, ...rest] = ids
    const wallet = walletWith(['amex-gold', 'citi-double-cash']) as {
      cards: { id: string }[]
    }
    const marked = {
      ...wallet,
      cards: wallet.cards.map((h) =>
        h.id === 'amex-gold'
          ? { ...h, enrolled: [used], skipped_credits: rest }
          : h,
      ),
    }
    const unmarked = walletWorth({ wallet, today })
    const worth = walletWorth({ wallet: marked, today })
    expect(worth?.value).not.toBe(unmarked?.value)
    expect(worth?.value).toMatch(/^\$[\d,]+$/)
    expect(worth?.assumes[1]).toMatch(
      / in credits you use, less \$325 in fees\.$/,
    )
    expect(worth?.assumes.some((a) => a.startsWith('Up to'))).toBe(false)
  })

  test('a worth tile whose cards cost more than they earn leads with the figure with credits used, and its (i) adds up to it', () => {
    const dollars = (text: string) =>
      [...text.matchAll(/\$([\d,]+)/g)].map((m) =>
        Number((m[1] ?? '').replaceAll(',', '')),
      )
    const platinum = catalog.cards.find((k) => k.id === 'amex-platinum')
    const plain = walletWith(['amex-platinum', 'citi-double-cash']) as {
      cards: { id: string }[]
    }
    const marked = {
      ...plain,
      cards: plain.cards.map((h) =>
        h.id === 'amex-platinum'
          ? { ...h, enrolled: [platinum?.credits[0]?.id ?? ''] }
          : h,
      ),
    }
    const wallets = [
      walletWith([
        'amex-platinum',
        'amex-gold',
        'chase-sapphire-preferred',
        'citi-double-cash',
        'chase-freedom-unlimited',
      ]),
      walletWith(['amex-platinum']),
      marked,
    ]
    for (const wallet of wallets) {
      const worth = walletWorth({ wallet, today })
      const answered = wallet === marked
      expect(worth?.value).toMatch(/^Up to \$[\d,]+$/)
      expect(worth?.label).toBe(
        answered
          ? 'A year if you use the rest of your credits'
          : "A year if you use your cards' credits",
      )
      expect(worth?.assumes[1]).toMatch(
        /^\$[\d,]+ in rewards(?: and \$[\d,]+ in credits you use)?, less \$[\d,]+ in fees\.$/,
      )
      expect(worth?.assumes[2]).toMatch(
        answered
          ? /^Plus \$[\d,]+ if you use the rest of your credits: \$[\d,]+\.$/
          : /^Plus \$[\d,]+ in credits if you use every one: \$[\d,]+\.$/,
      )
      expect(worth?.assumes.join(' ')).not.toContain('−')
      const [headline] = dollars(worth?.value ?? '')
      const before = dollars(worth?.assumes[1] ?? '')
      const fees = before.pop() ?? 0
      const [plus = 0, total] = dollars(worth?.assumes[2] ?? '')
      expect(total).toBe(headline)
      expect(before.reduce((a, b) => a + b, 0) - fees + plus).toBe(headline)
      expect(worth?.assumes[3]).toBe(
        'Mark the credits you use on each card to see your own number.',
      )
    }
  })

  test('a worth tile with fees above rewards and no credits left to count shows the rewards, with the fees named', () => {
    const platinum = catalog.cards.find((k) => k.id === 'amex-platinum')
    const wallet = walletWith(['amex-platinum']) as { cards: { id: string }[] }
    const skipped = {
      ...wallet,
      cards: wallet.cards.map((h) => ({
        ...h,
        skipped_credits: [
          ...(platinum?.credits ?? []).map((x) => x.id),
          ...(platinum?.free_nights ?? []).map((x) => x.id),
        ],
      })),
    }
    const worth = walletWorth({ wallet: skipped, today })
    expect(worth?.value).toMatch(/^\$[\d,]+$/)
    expect(worth?.label).toMatch(/^A year in rewards, before \$[\d,]+ in fees$/)
    expect(worth?.assumes.some((a) => a.startsWith('Up to'))).toBe(false)
    expect(worth?.assumes.some((a) => a.startsWith('Mark the credits'))).toBe(
      false,
    )
  })

  test("a BofA tier's pick legend says the tier's rate", () => {
    const id = 'bank-of-america-customized-cash-rewards'
    const wallet = walletWith([id]) as object
    const legend = (memberships: string[]) =>
      cardSettings({ wallet: { ...wallet, memberships }, id, today }).picks[0]
        ?.legend
    expect(legend([])).toBe('3% category')
    expect(legend(['bofa-rewards-preferred-plus'])).toBe('3.75% category')
    expect(legend(['bofa-rewards-preferred-honors'])).toBe('4.5% category')
  })

  test("a card's settings change through the wallet's update rules", () => {
    let wallet = walletWith([
      'amex-gold',
      'chase-freedom-flex',
      'citi-custom-cash',
    ])
    const flex = cardSettings({ wallet, id: 'chase-freedom-flex', today })
    const rule = flex.activations.find((a) => a.opens === null)?.rule ?? ''
    wallet = ok(
      editCard({
        wallet,
        id: 'chase-freedom-flex',
        edit: { activate: { rule, on: true } },
        today,
      }),
    )
    expect(
      cardSettings({
        wallet,
        id: 'chase-freedom-flex',
        today,
      }).activations.find((a) => a.rule === rule)?.on,
    ).toBe(true)

    const custom = cardSettings({ wallet, id: 'citi-custom-cash', today })
    expect(custom.picks[0]?.legend).toBe(
      'Top category: the one you expect to spend the most in',
    )
    wallet = ok(
      editCard({
        wallet,
        id: 'citi-custom-cash',
        edit: { pick: { choice: 'top-category', option: 'gas-stations' } },
        today,
      }),
    )
    expect(
      cardSettings({ wallet, id: 'citi-custom-cash', today }).picks[0]?.count,
    ).toBe('1 of 1 picked')

    const gold = cardSettings({ wallet, id: 'amex-gold', today })
    const uber = gold.credits?.tiles[0]
    expect(uber?.answer).toBeNull()
    wallet = ok(
      editCard({
        wallet,
        id: 'amex-gold',
        edit: { credit: { tap: uber?.id ?? '', before: null } },
        today,
      }),
    )
    wallet = ok(
      editCard({ wallet, id: 'amex-gold', edit: { credits: 'none' }, today }),
    )
    const tiles = cardSettings({ wallet, id: 'amex-gold', today }).credits
      ?.tiles
    expect(tiles?.[0]?.answer).toBe('used')
    expect(tiles?.slice(1).every((t) => t.answer === 'skipped')).toBe(true)

    wallet = ok(
      editCard({
        wallet,
        id: 'amex-gold',
        edit: { anniversary: { month: 3, day: 14 } },
        today,
      }),
    )
    expect(
      cardSettings({ wallet, id: 'amex-gold', today }).anniversary,
    ).toMatchObject({ month: 3, day: 14 })
    wallet = ok(
      editCard({
        wallet,
        id: 'amex-gold',
        edit: { tracking: { on: true, opened: '2026-10-01' } },
        today,
      }),
    )
    wallet = ok(
      editCard({
        wallet,
        id: 'amex-gold',
        edit: { spent: { dollars: 1200, opened: '2026-10-01' } },
        today,
      }),
    )
    expect(cardSettings({ wallet, id: 'amex-gold', today }).note).toMatch(
      /^Welcome bonus: \$1,200 of \$8,000/,
    )
  })

  test('a fee date saved on the 1st reads as around that day, and can be taken away', () => {
    const id = 'amex-gold'
    const day = '2026-12-05'
    const wallet = walletWith([id, 'citi-double-cash'])
    const dated = ok(
      editCard({
        wallet,
        id,
        edit: { anniversary: { month: 1, day: 1 } },
        today: day,
      }),
    )
    expect(
      cardSettings({ wallet: dated, id, today: day }).anniversary,
    ).toMatchObject({
      label: 'Renewal date',
      month: 1,
      day: 1,
      clearable: true,
    })
    expect(
      reminders({ wallet: dated, today: day }).reminders.find(
        (r) => r.cardId === id && r.opens === 'keep',
      ),
    ).toMatchObject({
      body: 'Amex Gold renews around Jan 1 with a $325 fee.',
      due: '2027-01-01',
    })
    expect(
      walletHome({ wallet: dated, today: day }).todo.find(
        (t) => t.cardId === id && t.opens === 'keep',
      ),
    ).toMatchObject({ when: 'around Jan 1, 2027' })
    const renewing = cardFeeCheck({ id, wallet: dated, today: day }).basis
    expect(
      renewing === null
        ? []
        : feeCheckView({ basis: renewing, against: 'cards' }).counted,
    ).toContain('The year counted starts at its renewal, Jan 1, 2027.')

    const cleared = ok(
      editCard({
        wallet: dated,
        id,
        edit: { anniversary: { month: 0, day: 0 } },
        today: day,
      }),
    )
    expect(
      cardSettings({ wallet: cleared, id, today: day }).anniversary,
    ).toMatchObject({ month: 0, day: 0, clearable: false })
    expect(
      reminders({ wallet: cleared, today: day }).reminders.some(
        (r) => r.cardId === id && r.opens === 'keep',
      ),
    ).toBe(false)
    expect(cleared).toEqual(wallet)
  })

  test('a refused amount names the credit or spend bonus as card settings show it, never its id', () => {
    const wallet = {
      version: 1,
      memberships: [],
      valuations: {},
      cards: [
        { id: 'amex-gold', enrolled: ['dunkin'] },
        { id: 'bank-of-america-atmos-rewards-summit' },
      ],
    }
    const name = cardSettings({
      wallet,
      id: 'amex-gold',
      today,
    }).credits?.details.find((d) => d.id === 'dunkin')?.name
    expect(
      editCard({
        wallet,
        id: 'amex-gold',
        edit: { creditUsed: { id: 'dunkin', dollars: 1234.5 } },
        today,
      }),
    ).toEqual({
      ok: false,
      error: `The ${name ?? ''} credit is $7 each month, so what's used must be $0 to $7.`,
    })
    const summit = editCard({
      wallet,
      id: 'bank-of-america-atmos-rewards-summit',
      edit: { milestoneSpent: 500 },
      today,
    })
    expect(summit.ok ? '' : summit.error).toMatch(/^The spend bonus resets/)
    expect(JSON.stringify(summit)).not.toMatch(/'[a-z0-9-]+'/)
  })

  test('activating a credit as if it were a rule names the credit and card, never their ids', () => {
    const wallet = {
      version: 1,
      memberships: [],
      valuations: {},
      cards: [{ id: 'chase-sapphire-reserve' }],
    }
    const refused = editCard({
      wallet,
      id: 'chase-sapphire-reserve',
      edit: { activate: { rule: 'stubhub', on: true } },
      today,
    })
    expect(refused.ok).toBe(false)
    const error = refused.ok ? '' : refused.error
    expect(error).toMatch(/^The .*StubHub.* credit on .*Sapphire Reserve/)
    expect(error).not.toMatch(/'[a-z0-9-]+'|chase-sapphire-reserve/)
  })

  test('a month with no day saves nothing', () => {
    const wallet = walletWith(['amex-gold'])
    expect(
      ok(
        editCard({
          wallet,
          id: 'amex-gold',
          edit: { anniversary: { month: 3, day: 0 } },
          today,
        }),
      ),
    ).toEqual(wallet)
  })

  test('tracking a welcome bonus waits for the account date', () => {
    const wallet = walletWith(['chase-sapphire-preferred'])
    const id = 'chase-sapphire-preferred'
    const waiting = ok(
      editCard({
        wallet,
        id,
        edit: { tracking: { on: true, opened: null } },
        today,
      }),
    )
    expect(cardSettings({ wallet: waiting, id, today }).bonus).toMatchObject({
      tracking: false,
      opened: null,
      needsDate:
        'The bonus deadline counts from the day you opened the account. Nothing is tracked until you save that day.',
    })
    const turnedOn = ok(
      editCard({
        wallet,
        id,
        edit: { opened: { date: '2026-09-15', tracking: true } },
        today,
      }),
    )
    expect(cardSettings({ wallet: turnedOn, id, today }).bonus).toMatchObject({
      tracking: true,
      opened: '2026-09-15',
      spent: 0,
    })
    const dated = ok(
      editCard({
        wallet: waiting,
        id,
        edit: { opened: { date: '2026-09-15', tracking: true } },
        today,
      }),
    )
    expect(cardSettings({ wallet: dated, id, today }).bonus).toMatchObject({
      tracking: true,
      opened: '2026-09-15',
      spent: 0,
    })
  })

  test('memberships and point values are set in Settings', () => {
    let wallet = walletWith(['chase-sapphire-preferred'])
    const s = walletSettings({ wallet })
    expect(s.toggles).toEqual([])
    expect(s.othersTitle).toBe('All memberships')
    expect(s.otherToggles.map((t) => t.id)).toContain('amazon-prime')
    expect(s.points?.values.map((v) => v.id)).toEqual(['UR'])
    wallet = ok(
      editSettings({
        wallet,
        edit: { membership: { id: 'amazon-prime', on: true } },
      }),
    )
    wallet = ok(
      editSettings({
        wallet,
        edit: {
          tier: { group: 'bofa-preferred-rewards', id: 'bofa-rewards-premier' },
        },
      }),
    )
    wallet = ok(editSettings({ wallet, edit: { transfer: true } }))
    const after = walletSettings({ wallet })
    expect(after.toggles.find((t) => t.id === 'amazon-prime')?.on).toBe(true)
    expect(after.othersTitle).toBe('Other memberships')
    expect(after.menus[0]?.selected).toBe('bofa-rewards-premier')
    expect(after.points?.transfer?.on).toBe(true)
    expect(after.points?.values[0]?.own).toBe(true)
    wallet = ok(
      editSettings({ wallet, edit: { pointValue: { id: 'UR', cents: null } } }),
    )
    expect(walletSettings({ wallet }).points?.values[0]?.own).toBe(false)
    const before = editSettings({
      wallet: null,
      edit: { membership: { id: 'amazon-prime', on: true } },
    })
    expect(before.ok && before.wallet?.memberships).toEqual(['amazon-prime'])
  })

  test("cards you've had take months, and removing can keep one there", () => {
    let wallet = walletWith(['chase-sapphire-preferred'])
    expect(removal({ id: 'chase-sapphire-preferred' }).keep).toMatch(
      /Cards you've had/,
    )
    wallet = ok(
      removeCard({ wallet, id: 'chase-sapphire-preferred', keep: true, today }),
    )
    const past = pastCards({ wallet, today })
    expect(past.rows.map((r) => r.card.id)).toEqual([
      'chase-sapphire-preferred',
    ])
    expect(past.rows[0]?.text).not.toBeNull()
    expect(past.add.flatMap((g) => g.cards).map((c) => c.id)).not.toContain(
      'chase-sapphire-preferred',
    )
    wallet = ok(
      editPastCards({ wallet, edit: { add: 'capital-one-savor' }, today }),
    )
    wallet = ok(
      editPastCards({
        wallet,
        edit: {
          month: { index: 1, field: 'bonus_received', month: '2024-02' },
        },
        today,
      }),
    )
    expect(
      pastCards({ wallet, today }).rows[1]?.months.find(
        (m) => m.field === 'bonus_received',
      )?.month,
    ).toBe('2024-02')
    expect(
      editPastCards({
        wallet,
        edit: {
          month: { index: 1, field: 'bonus_received', month: '2030-01' },
        },
        today,
      }).ok,
    ).toBe(false)
    wallet = ok(editPastCards({ wallet, edit: { remove: 0 }, today }))
    expect(pastCards({ wallet, today }).rows.map((r) => r.card.id)).toEqual([
      'capital-one-savor',
    ])
  })
})

describe('Next card and Cards in the app', () => {
  test('next cards rank as compare_welcome_offers does, two years together', () => {
    const wallet = walletWith(['amex-gold', 'citi-double-cash'])
    const n = nextCard({ wallet, today })
    const parsed = WalletSchema.parse(wallet)
    const offers = compareOffers(
      catalog,
      parsed,
      { kind: 'any', business: false, noAnnualFee: false, includeHeld: false },
      today,
    ).offers.filter((o) => (o.plan?.twoYears ?? 0) > 0)
    expect(n.rows.map((r) => r.card.id)).toEqual(offers.map((o) => o.cardId))
    expect(n.rows.map((r) => r.card.id)).not.toContain('amex-gold')
    expect(n.lead).toMatch(/add to yours/)
    expect(n.basis).toMatch(
      /^On typical U\.S\. spending, about \$[\d,]+ a month\./,
    )
    const first = n.rows[0]
    expect(first?.total).toMatch(/^\+\$/)
    expect(first?.per).toBe('/2 yrs')
    expect(first?.years).toHaveLength(2)
    expect(first?.offer).toMatch(/Public offer as of \w{3} \d+, \d{4}\.$/)
    for (const r of n.rows)
      expect(r.offer, r.card.id).not.toMatch(/ after \$| with no spending/)
    expect(nextCard({ today }).lead).toMatch(/would earn/)
    expect(n.mayDiffer).toBe(
      `${OFFERS_MAY_DIFFER} Applying can affect your credit score, and approval is up to the bank.`,
    )
    const fees = new Map(
      nextCard({ today }).rows.map((r) => [r.card.id, r.fee]),
    )
    expect(fees.get('chase-sapphire-preferred')).toBe('$95/yr')
    expect(fees.get('citi-double-cash')).toBe('No annual fee')
    expect(fees.get('amex-blue-cash-preferred')).toBe('$0, then $95/yr')
  })

  test('next cards follow the filters and ask for a month when a rule needs one', () => {
    const cash = nextCard({
      today,
      filters: { kind: 'cash', noAnnualFee: true, business: false },
    })
    expect(cash.filters.active).toBe(2)
    for (const row of cash.rows) {
      const card = catalog.cards.find((c) => c.id === row.card.id)
      expect(card?.annual_fee ?? 0).toBe(0)
      expect(card?.currency).toBe('cash')
    }
    const business = nextCard({
      today,
      filters: { kind: 'any', noAnnualFee: false, business: true },
    })
    expect(
      business.rows.every(
        (r) => catalog.cards.find((c) => c.id === r.card.id)?.business,
      ),
    ).toBe(true)
    let had = ok(
      editPastCards({
        wallet: walletWith(['amex-gold']),
        edit: { add: 'chase-freedom-unlimited' },
        today,
      }),
    )
    had = ok(
      editPastCards({
        wallet: had,
        edit: { add: 'chase-sapphire-preferred' },
        today,
      }),
    )
    const all = nextCard({ wallet: had, today })
    const cfu = all.rows.find((r) => r.card.id === 'chase-freedom-unlimited')
    expect(cfu?.eligibility).toMatch(/Tell earnrate when yours posted/)
    expect(cfu?.ask?.label).toBe('Chase Freedom Unlimited: bonus posted')
    expect(
      all.rows.find((r) => r.card.id === 'chase-sapphire-preferred')
        ?.ineligible,
    ).toMatch(/you've had this card before/)
  })

  test('issuers left out of next cards save with the wallet, as on the site', () => {
    const wallet = ok(
      editSettings({
        wallet: walletWith(['amex-gold']),
        edit: { skippedIssuers: ['chase', 'citi'] },
      }),
    )
    expect((wallet as { skipped_issuers?: string[] }).skipped_issuers).toEqual([
      'chase',
      'citi',
    ])
    const next = nextCard({ wallet, today })
    const issuers = next.rows.map(
      (r) => catalog.cards.find((c) => c.id === r.card.id)?.issuer,
    )
    expect(issuers).not.toContain('chase')
    expect(issuers).not.toContain('citi')
    expect(next.how.join(' ')).toMatch(/Leaves out cards from .*Chase/)
    const rows = next.filters.issuers?.rows ?? []
    expect(rows.filter((r) => r.on).map((r) => r.id)).toEqual(['chase', 'citi'])
    expect(rows.find((r) => r.id === 'chase')?.label).toBe('Chase')
    expect(next.filters.issuers?.title).toBe('Banks to leave out')
    expect(next.filters.active).toBe(2)
    expect(bestSetups({ wallet, today }).filters.issuers).toBeNull()
    const cleared = ok(editSettings({ wallet, edit: { skippedIssuers: [] } }))
    expect(cleared).not.toHaveProperty('skipped_issuers')
    expect(
      editSettings({ wallet, edit: { skippedIssuers: ['nobody'] } }).ok,
    ).toBe(false)
  })

  test('filters that leave no card say so, with a way to clear them', () => {
    const everyIssuer = nextCard({ today }).filters.issuers?.rows ?? []
    const wallet = ok(
      editSettings({
        wallet: null,
        edit: { skippedIssuers: everyIssuer.map((r) => r.id) },
      }),
    )
    const none = nextCard({ wallet, today })
    expect(none.rows).toEqual([])
    expect(none.noMatch).toEqual({
      title: 'No cards match these filters',
      clear: 'Clear filters',
    })
    expect(none.empty).toBeNull()
    const unfiltered = nextCard({ today })
    expect(unfiltered.noMatch).toBeNull()
    expect(unfiltered.filters.active).toBe(0)
  })

  test("best setups are the site's single cards and pairs on typical spending", () => {
    const b = bestSetups({ today })
    const result = simulateCatalog(
      catalog,
      typicalSpendLines(catalog).filter((l) => l.merchant.source !== 'none'),
      {
        filters: ALL_PERSONAL_CARDS,
        memberships: [],
        valuations: {},
        start: today,
      },
    )
    expect(b.singles.map((s) => s.key)).toEqual(
      result.singles.slice(0, 5).map((s) => s.cards[0]?.cardId),
    )
    expect(b.singles[0]?.per).toBe('/yr')
    expect(b.singles[0]?.lines[0]).toMatch(/back a year before the fee\.$/)
    if (b.pairs.length > 0) {
      expect(b.pairs[0]?.cards).toHaveLength(2)
      expect(b.pairs[0]?.split).toMatch(/ for /)
    } else expect(b.pairsNote).toMatch(/^No pair beats the /)
    expect(b.how[0]).toMatch(/^Rewards minus annual fees/)
    const held = bestSetups({ wallet: walletWith(['amex-gold']), today })
    expect(
      held.singles.flatMap((s) => s.cards).find((c) => c.id === 'amex-gold')
        ?.held ?? true,
    ).toBe(true)
  })

  test("Next card's top offers name each card with its bank", async () => {
    const { rows } = nextCard({
      today,
      filters: { kind: 'cash', noAnnualFee: false, business: false },
    })
    const names = new Map(rows.map((r) => [r.card.id, r.card.shortName]))
    expect(names.get('bank-of-america-unlimited-cash-rewards')).toMatch(
      /^Bank of America /,
    )
    expect(names.get('pnc-cash-rewards-visa')).toMatch(/^PNC /)
    const tab = await readFile(
      new URL('../ios/earnrate/earnrate/NextCardTab.swift', import.meta.url),
      'utf8',
    )
    expect(tab).not.toMatch(/(Text\(|name: )row\.card\.narrowName/)
  })

  test('a pair in Best setups is Yours only when both its cards are held', async () => {
    const one = bestSetups({ today }).pairs[0]?.cards.map((c) => c.id) ?? []
    expect(one).toHaveLength(2)
    const heldIn = (ids: string[]) =>
      bestSetups({ wallet: walletWith(ids), today })
        .pairs.find((p) => p.cards.every((c) => one.includes(c.id)))
        ?.cards.map((c) => c.held)
        .sort()
    expect(heldIn(one.slice(0, 1))).toEqual([false, true])
    expect(heldIn(one)).toEqual([true, true])
    const view = await readFile(
      new URL('../ios/earnrate/earnrate/BestSetupsView.swift', import.meta.url),
      'utf8',
    )
    expect(view).toMatch(
      /if row\.cards\.allSatisfy\(\\\.held\) \{\s*Text\(held\)/,
    )
  })

  test('the card list searches as Add cards does, common cards first, with the same names', () => {
    const all = cardIndex({})
    expect(all.groups.flatMap((g) => g.cards)).toHaveLength(
      catalog.cards.length,
    )
    expect(all.groups[0]?.title).toBe('Alliant Credit Union')
    for (const query of ['chase', 'amex plat', 'bofa', 'amex gold']) {
      const shown = cardIndex({ query, today }).groups.flatMap((g) => g.cards)
      const added = cards({ query, today }).groups.flatMap((g) => g.cards)
      expect(shown, query).toEqual(added)
    }
    const chase = cardIndex({ query: 'chase', today }).groups[0]?.cards ?? []
    expect(chase[0]?.id).toBe('chase-sapphire-preferred')
    expect(chase.map((c) => c.shortName)).toContain('Chase Air Canada Aeroplan')
    const named = new Map(
      cards({}).groups.flatMap((g) => g.cards.map((c) => [c.id, c.shortName])),
    )
    for (const card of all.groups.flatMap((g) => g.cards))
      expect(card.shortName).toBe(named.get(card.id))
    expect(cardIndex({ query: 'zzzz' }).groups).toEqual([])
  })

  test("an issuer's name typed in full lists only its cards and those named with it, on every card list", () => {
    const issuerOf = (id: string) =>
      catalog.cards.find((c) => c.id === id)?.issuer
    for (const query of ['credit one', 'Credit One Wander']) {
      const lists = [
        cards({ query, today }).groups.flatMap((g) => g.cards),
        cardIndex({ query, today }).groups.flatMap((g) => g.cards),
        comparePicker({ query }).groups.flatMap((g) => g.cards),
      ]
      for (const list of lists) {
        expect(list.length, query).toBeGreaterThan(0)
        expect(
          list.map((c) => issuerOf(c.id)),
          query,
        ).toEqual(list.map(() => 'credit-one'))
      }
    }
    const rules = bonusRulesScreen({ query: 'capital one', today })
      .groups.flatMap((g) => g.rows)
      .map((r) => issuerOf(r.card.id))
    expect(rules.length).toBeGreaterThan(0)
    expect(new Set(rules)).toEqual(new Set(['capital-one']))
  })

  test('the card list puts business cards apart, by name, closest first', () => {
    const all = cardIndex({})
    const business = all.groups.filter((g) => g.id.startsWith('business:'))
    expect(business.length).toBeGreaterThan(0)
    expect(all.groups.slice(-business.length)).toEqual(business)
    expect(business.map((g) => g.index)).toEqual([
      'Biz',
      ...business.slice(1).map(() => ''),
    ])
    for (const g of business)
      for (const card of g.cards)
        expect(catalog.cards.find((k) => k.id === card.id)?.business).toBe(true)
    for (const g of all.groups) {
      const shown = g.cards.map((card) => card.shortName)
      expect(shown).toEqual([...shown].sort((a, b) => a.localeCompare(b)))
    }
    const gold = cardIndex({ query: 'amex gold' })
    expect(gold.groups[0]?.cards[0]?.id).toBe('amex-gold')
    expect(gold.groups[0]?.cards.map((c) => c.id)).toContain(
      'amex-business-gold',
    )
  })

  test('bonus rules match the site, with what they mean for cards held or had', () => {
    const { shortName, issuerName } = cardText(catalog)
    const rules = bonusRules(catalog, issuerName, shortName)
    const screen = bonusRulesScreen({ today })
    expect(screen.groups.map((g) => g.id)).toEqual(
      rules.groups.map((g) => g.issuer),
    )
    expect(screen.lead[0]).toMatch(
      new RegExp(`Of the ${String(rules.offered)} cards here`),
    )
    const had = ok(
      editPastCards({
        wallet: null,
        edit: { add: 'chase-freedom-unlimited' },
        today,
      }),
    )
    const chase = bonusRulesScreen({ wallet: had, today }).groups.find(
      (g) => g.id === 'chase',
    )
    const cfu = chase?.rows.find((r) => r.card.id === 'chase-freedom-unlimited')
    expect(cfu?.yours).toMatch(/^Chase counts 24 months/)
    expect(cfu?.ask?.ask.field).toBe('bonus_received')
    expect(
      bonusRulesScreen({ query: 'sapphire', today }).groups.flatMap((g) =>
        g.rows.map((r) => r.card.id),
      ),
    ).toContain('chase-sapphire-preferred')
  })
})

describe('phase 1d: lighter next cards, card pages, card data updates', () => {
  test('a next card is one line of offer with its date; the rest is a tap away', () => {
    const n = nextCard({ today })
    const first = n.rows[0]
    expect(first?.offerShort).toMatch(/ after \$[\d,]+ in \d+ months?$/)
    expect(first?.offer).toMatch(/^(Offer ends [^.]+\. )?Public offer as of /)
    expect(first?.asOf).toMatch(/^Offer as of \w{3} \d+, \d{4}/)
    expect(first?.flag).toBeNull()
    const had = ok(
      editPastCards({
        wallet: walletWith(['amex-gold']),
        edit: { add: 'chase-sapphire-preferred' },
        today,
      }),
    )
    const csp = nextCard({ wallet: had, today }).rows.find(
      (r) => r.card.id === 'chase-sapphire-preferred',
    )
    expect(csp?.flag).toBe('Bonus unlikely')
    expect(csp?.ineligible).toMatch(/you've had this card before/)
  })

  test('cards an issuer counts together share one repeat-bonus note', () => {
    const had = ok(
      editPastCards({
        wallet: walletWith(['amex-gold']),
        edit: { add: 'chase-southwest-plus' },
        today,
      }),
    )
    const rows = nextCard({ wallet: had, today }).rows.filter((r) =>
      r.card.id.startsWith('chase-southwest-'),
    )
    expect(rows).toHaveLength(3)
    const [lead, ...rest] = rows
    expect(lead?.eligibility).toMatch(/^Chase counts 24 months/)
    for (const name of ['Plus', 'Premier', 'Priority'])
      expect(lead?.eligibility).toContain(`Southwest Rapid Rewards ${name}`)
    expect(lead?.ask?.label).toBe('Southwest Rapid Rewards Plus: bonus posted')
    expect(lead?.flag).toBe('Bonus may not apply')
    for (const row of rest) {
      expect(row.eligibility).toBe(
        `Same bonus rule as the ${lead?.card.shortName ?? ''}, above.`,
      )
      expect(row.ask).toBeNull()
      expect(row.flag).toBe('Bonus may not apply')
    }
  })

  test("a card's page comes first; whether its fee is worth it comes after", () => {
    const quick = cardPage({ id: 'amex-gold', today, feeWorth: false })
    expect(quick.feeWorth).toBeNull()
    expect(quick.feeWorthLater).toBe(true)
    expect(quick.earning).toEqual(cardPage({ id: 'amex-gold', today }).earning)
    expect(cardFeeCheck({ id: 'amex-gold', today }).view).not.toBeNull()
    expect(
      cardPage({ id: 'citi-double-cash', today, feeWorth: false })
        .feeWorthLater,
    ).toBe(false)
    expect(cardPage({ id: 'amex-gold', today }).feeWorthLater).toBe(false)
  })

  test("a card's rates name its points once, over the lines", () => {
    const page = cardPage({ id: 'amex-gold', today, feeWorth: false })
    expect(page.earningCurrency).toBe('Amex Membership Rewards')
    expect(page.earningShort).toContain('1x on everything else')
    expect(page.earningShort).toHaveLength(page.earning.length)
    const cash = cardPage({ id: 'citi-double-cash', today, feeWorth: false })
    expect(cash.earningCurrency).toBe('cash back')
    expect(cash.earningShort).toContain('2% on everything else')
  })

  test("what's counted in the fee section of a card not held is the site's", () => {
    const worth = cardFeeCheck({ id: 'amex-gold', today })
    expect(worth.countedTitle).toBe("What's counted")
    expect(worth.notCountedTitle).toBe('Not counted')
    expect(worth.view?.counted[0]).toMatch(
      /^Compared with a no-fee card that earns 2%/,
    )
  })

  test('a downloaded catalog is used only when it reads and is newer, and keeps the bundled perks, protections, travel sites and tax processors', async () => {
    const file = await catalogFile()
    try {
      useCatalog(catalog, '2026.01.01')
      expect(catalogInfo()).toEqual({ version: '2026.01.01', format: 1 })
      expect(() =>
        checkCatalog(JSON.stringify({ ...file, format: 9 })),
      ).toThrow()
      expect(catalogInfo().version).toBe('2026.01.01')
      const stored = JSON.parse(checkCatalog(JSON.stringify(file))) as {
        version: string
        catalog: Catalog
      }
      expect(stored.version).toBe(file.version)
      expect(catalog.taxPayments?.processors.length).toBeGreaterThan(0)
      expect(stored.catalog).toEqual(catalog)
      expect(catalogInfo().version).toBe(file.version)
      expect(() => checkCatalog(JSON.stringify(file))).toThrow(/not newer/)
      const a = about({ appVersion: '1.0 (1)', downloaded: true })
      expect(a.data.label).toBe(`Card data ${file.version}`)
      expect(a.data.detail).toMatch(
        /^\w{3} \d+, \d{4} · Updated from earnrate\.dev$/,
      )
      expect(a.links.map((l) => l.url)).toEqual([
        'https://earnrate.dev/support#wrong-rate',
        'https://earnrate.dev/support',
        'https://earnrate.dev/privacy',
        'https://earnrate.dev/terms',
        'https://apps.apple.com/app/id6837844691?action=write-review',
        'https://github.com/cwasley/earnrate',
      ])
      expect(a.privacy).toMatch(/sends earnrate nothing else/)
      expect(a.lead).toMatch(/ It's information, not financial advice\.$/)
      expect(a.data.refused).toBeNull()
      expect(
        about({ appVersion: '1.0 (1)', downloaded: true, refused: '2099.1.1' })
          .data.refused,
      ).toBe('Newer card data needs the latest app.')
      expect(
        about({ appVersion: '1.0 (1)', downloaded: true, refused: '2020.1.1' })
          .data.refused,
      ).toBeNull()
    } finally {
      useCatalog(catalog)
    }
  })
})

describe('phase 2: widgets, Siri, Spotlight and reminders', () => {
  test("the widget's cheat sheet covers this quarter and the next", () => {
    const wallet = walletWith(['amex-gold', 'citi-double-cash'])
    const { sheets } = widgets({ wallet, today })
    expect(sheets.map((s) => [s.from, s.until, s.quarter, s.scope])).toEqual([
      ['2026-11-19', '2026-12-31', 'Q4 2026', 'Your cards'],
      ['2027-01-01', '2027-03-31', 'Q1 2027', 'Your cards'],
    ])
    const groceries = sheets[0]?.rows.find((r) => r.label === 'Groceries')
    expect(groceries).toMatchObject({
      query: 'Groceries',
      name: 'Amex Gold',
      rate: '4%',
      line: 'Groceries · Amex Gold 4%',
    })
    expect(sheets[0]?.rows.find((r) => r.label === 'Abroad')?.query).toBeNull()
  })

  test('cheat sheet rows carry the narrow name a long card name falls back to', () => {
    const rows =
      walletHome({
        wallet: walletWith(['amex-marriott-bonvoy-business']),
        today,
      }).sheet?.rows ?? []
    expect(rows[0]).toMatchObject({
      name: 'Marriott Bonvoy Business American Express',
      narrowName: 'Marriott Bonvoy Business',
    })
  })

  test('a wallet with a problem falls back to every card, counting the memberships its cards imply, as its taps do', () => {
    const wallet = {
      version: 1,
      memberships: [],
      valuations: {},
      cards: [{ id: 'citi-costco-anywhere-visa' }, { id: 'no-such-card' }],
    }
    const [sheet] = widgets({ wallet, today }).sheets
    expect(sheet?.scope).toBe('Every card')
    for (const row of sheet?.rows ?? []) {
      if (row.query === null) continue
      const opened = answer({ query: row.query, wallet, today })
      expect(opened.scope).toBe('every')
      expect(opened.pick?.name, row.label).toBe(row.name)
    }
    // Without Credit One's cards, whose 5% on gas would take the row from
    // the Costco card the membership counts for.
    useCatalog({
      ...catalog,
      cards: catalog.cards.filter((c) => c.issuer !== 'credit-one'),
    })
    try {
      const [gas] = widgets({ wallet, today }).sheets
      expect(gas?.rows.find((r) => r.label === 'Gas')?.name).toBe(
        'Costco Anywhere Visa by Citi',
      )
    } finally {
      useCatalog(catalog)
    }
  })

  test('with no cards saved, the widget asks for them instead of a sheet', () => {
    const emptied = ok(
      removeCard({ wallet: walletWith(['amex-gold']), id: 'amex-gold' }),
    )
    for (const wallet of [null, emptied]) {
      const shown = widgets({ wallet, today })
      expect(shown.sheets).toEqual([])
      expect(shown.empty?.text).toMatch(/^Add your cards in earnrate/)
      expect(shown.empty?.short).toBe('Add your cards in earnrate')
      expect(shown.purchases[0]).toBe('Groceries')
    }
    const saved = widgets({ wallet: walletWith(['amex-gold']), today })
    expect(saved.empty).toBeNull()
    expect(saved.purchases).toEqual(saved.sheets[0]?.rows.map((r) => r.label))
  })

  test("Siri's answer is the pick, its rate and the rule behind it", () => {
    const wallet = walletWith(['amex-gold', 'citi-double-cash'])
    const yours = brief({ query: 'Whole Foods', wallet, today })
    expect(yours).toMatchObject({
      title: 'Whole Foods Market',
      name: 'Amex Gold',
      detail: '4% back',
      note: null,
    })
    expect(yours.spoken).toBe(
      'Use Amex Gold at Whole Foods Market. It earns 4% back, 4x Amex Membership Rewards at supermarkets.',
    )
    const every = brief({ query: 'groceries', today })
    expect(every.spoken).toMatch(
      /^The best card for groceries is .+\. It earns \d+% back, /,
    )
    expect(every.note).toMatch(/every personal card/)
    const unknown = brief({ query: 'Joes Bait Shop', today })
    expect(unknown.spoken).toMatch(/these are everyday rates/)
    expect(unknown.note).toMatch(/Tap the kind of place/)
  })

  test('Siri names a bare travel site and says it assumed a hotel booking', () => {
    for (const site of ['Capital One Travel', 'Citi Travel', 'Bilt Travel']) {
      const said = brief({ query: site, today }).spoken
      expect(said).toMatch(new RegExp(`^The best card at ${site} is `))
      expect(said).toContain(' Assumes a hotel booking.')
      expect(said).not.toContain('Hotel through')
    }
    const wallet = walletWith(['chase-freedom-flex'])
    const brand = brief({ query: 'Hilton through Chase Travel', wallet, today })
    expect(brand.spoken).toMatch(
      /^Use Chase Freedom Flex at Hilton through Chase Travel\. It earns 5% back, /,
    )
    expect(brand.spoken).not.toContain('Assumes')
  })

  test('a search for the IRS is titled the way the engine writes it, on screen and in Siri', () => {
    const wallet = walletWith(['chase-sapphire-preferred', 'citi-double-cash'])
    for (const query of ['irs 5000', 'IRS 5000', 'Irs'])
      expect(answer({ query, wallet, today }).title, query).toBe('IRS')
    expect(brief({ query: 'irs 5000', today }).spoken).toMatch(
      /^The best card for IRS is /,
    )
    expect(brief({ query: 'Taxes', today }).spoken).toMatch(
      /^The best card for taxes is /,
    )
  })

  test("Siri's tax answer carries the in-app fee sentence in place of the category's scope", () => {
    for (const ids of [
      ['citi-double-cash', 'amex-gold'],
      ['chase-freedom-unlimited', 'capital-one-savor'],
    ]) {
      const wallet = walletWith(ids)
      const shown = answer({ query: 'irs 5000', wallet, today })
      const said = brief({ query: 'irs 5000', wallet, today })
      expect(shown.taxFee, ids[0]).toMatch(/^After the lowest IRS card fee, /)
      expect(shown.callouts).toContain(shown.taxFee)
      expect(said.subtitle).toBe(`$5,000 · ${shown.taxFee ?? ''}`)
      expect(said.spoken).toContain(shown.taxFee)
      expect(`${said.subtitle ?? ''} ${said.spoken}`).not.toMatch(
        /Ranks purchases|[-−]\$?\d/,
      )
    }
    const ahead = brief({
      query: 'irs 5000',
      wallet: walletWith(['citi-double-cash']),
      today,
    })
    expect(ahead.detail).toBe('Nets about $12.50 after the IRS fee')
    expect(ahead.spoken).toBe(
      'Use Citi Double Cash for IRS. It nets about $12.50 after the IRS fee, earning 2% cash back on everything else. After the lowest IRS card fee, 1.75% ($87.50), Citi Double Cash comes out ahead.',
    )
    const behind = brief({
      query: 'irs 5000',
      wallet: walletWith(['chase-freedom-unlimited']),
      today,
    })
    expect(behind.detail).toBe('Costs about $12.50 after the IRS fee')
    expect(behind.spoken).toMatch(/ costs more than it earns\./)
    expect(
      answer({ query: 'irs', wallet: walletWith(['citi-double-cash']), today })
        .pick?.detail,
    ).toBe('Nets about 0.25% after the IRS fee')
    expect(answer({ query: 'irs 5000', today }).pick?.detail).toMatch(
      /^(Nets|Costs) about \$[\d,]+\.\d\d after the IRS fee$/,
    )
    expect(brief({ query: 'irs', today }).subtitle).toMatch(
      /^After the lowest IRS card fee, [\d.]+%, /,
    )
    expect(brief({ query: 'groceries', today }).subtitle).toMatch(
      /^Ranks purchases at supermarkets/,
    )
  })

  test('a tax payment in abroad mode picks as at home, with no foreign fee', () => {
    const wallet = walletWith(['chase-freedom-unlimited', 'capital-one-savor'])
    const home = answer({ query: 'irs 5000', wallet, today })
    const away = answer({ query: 'irs 5000', wallet, today, abroad: true })
    expect(away.pick?.cardId).toBe(home.pick?.cardId)
    expect(away.taxFee).toBe(home.taxFee)
    expect(JSON.stringify(away)).not.toMatch(/foreign transaction fee/)
    expect(brief({ query: 'irs 5000', wallet, today }).spoken).toContain(
      away.pick?.name ?? '-',
    )
    expect(
      answer({ query: 'irs 5000', today, abroad: true }).pick?.cardId,
    ).toBe(answer({ query: 'irs 5000', today }).pick?.cardId)
  })

  test('Siri says the Uber Cash rule, card and rate, without its fine print', () => {
    const wallet = walletWith(['amex-platinum', 'amex-gold'])
    const said = (query: string) =>
      brief({ query, wallet, today: '2026-12-05' }).spoken
    expect(said('Uber')).toBe(
      'Your Uber Cash covers up to $45 this month. Pay with Amex Gold for 1% on anything over.',
    )
    expect(said('Uber Eats')).toBe(
      'Your Uber Cash covers up to $45 this month. Pay with Amex Gold for 4% on anything over.',
    )
    expect(said('Uber Eats $60')).toBe(
      'Use Amex Gold. $45 of your Uber Cash pays first, so Amex Gold is charged the other $15 and earns 4% on it.',
    )
    const shown = answer({ query: 'Uber', wallet, scope: 'yours', today })
    expect(shown.lead).toMatch(/not for a card added through Apple Pay/)
  })

  test('with no amount a held credit leads: the pick shows what is left, and Siri says why', () => {
    const wallet = walletWith([
      'amex-platinum',
      'amex-gold',
      'amex-blue-cash-preferred',
    ])
    const a = answer({ query: 'Uber', wallet, scope: 'yours', today })
    expect(a.pick).toMatchObject({
      cardId: 'amex-blue-cash-preferred',
      label: 'Use',
      detail: '$25 Uber Cash left',
      reason:
        'Uber Cash: $25 left this month ($15 from Amex Platinum and $10 from Amex Gold)',
      because:
        'Your Uber Cash covers up to $25 this month ($15 from Amex Platinum and $10 from Amex Gold). Pay with Amex Blue Cash Preferred, also an Amex, for 3% on anything over. Only on U.S. rides and orders paid with an Amex card; not for a card added through Apple Pay or PayPal.',
    })
    expect(a.rows[0]).toMatchObject({ rank: 2, rate: '1%' })
    expect(a.rows[1]).toMatchObject({ rank: 3, rate: '1%' })
    expect(brief({ query: 'Uber', wallet, today }).spoken).toBe(
      'Your Uber Cash covers up to $25 this month. Pay with Amex Blue Cash Preferred, also an Amex, for 3% on anything over.',
    )
    const december = answer({
      query: 'Uber',
      wallet,
      scope: 'yours',
      today: '2026-12-05',
    })
    expect(december.pick?.detail).toBe('$45 Uber Cash left')
    const priced = answer({
      query: 'Uber $60',
      wallet,
      scope: 'yours',
      today: '2026-12-05',
    })
    expect(priced.pick).toMatchObject({
      cardId: 'amex-blue-cash-preferred',
      detail: '3% back, about $0.45, plus $45 of your Uber Cash',
      because:
        '$45 of your Uber Cash pays first ($35 from Amex Platinum and $10 from Amex Gold this month), so Amex Blue Cash Preferred is charged the other $15 and earns 3% on it. Only on U.S. rides and orders paid with an Amex card; not for a card added through Apple Pay or PayPal.',
    })
    expect(priced.callouts).not.toContain(priced.pick?.because)
    expect(
      brief({ query: 'Uber $60', wallet, today: '2026-12-05' }).spoken,
    ).toBe(
      'Use Amex Blue Cash Preferred. $45 of your Uber Cash pays first, so Amex Blue Cash Preferred is charged the other $15 and earns 3% on it.',
    )
    const covered = answer({
      query: 'Uber $25',
      wallet,
      scope: 'yours',
      today: '2026-12-05',
    })
    expect(covered.pick?.detail).toBe('$25 of your Uber Cash covers all of it')
    const dash = answer({
      query: 'DoorDash $40',
      wallet: walletWith(['amex-gold', 'chase-sapphire-preferred']),
      scope: 'yours',
      today,
    })
    expect(dash.pick?.cardId).toBe('amex-gold')
    expect(dash.callouts[0]).toMatch(
      /^Amex Gold earns \$0\.\d\d more on this \$40 order\. Chase Sapphire Preferred's DashPass/,
    )
    expect(
      brief({
        query: 'DoorDash $40',
        wallet: walletWith(['amex-gold', 'chase-sapphire-preferred']),
        today,
      }).spoken,
    ).toContain("Chase Sapphire Preferred's DashPass")
    const every = answer({ query: 'Uber', scope: 'every', today })
    expect(every.creditsTitle).toBe('With a credit')
    expect(every.credits.find((c) => c.card.id === 'amex-gold')).toMatchObject({
      amount: '$10 Uber Cash',
      text: 'Each month, spent with any Amex card.',
    })
    const page = cardPage({
      id: 'chase-sapphire-preferred',
      today,
      feeWorth: false,
    })
    expect(page.perks[0]).toMatch(
      /^DashPass at DoorDash and Caviar .* activate by Dec 31, 2029\.$/,
    )
    const lulu = answer({
      query: 'Lululemon',
      wallet: walletWith(['amex-platinum', 'citi-double-cash']),
      scope: 'yours',
      today,
    })
    expect(lulu.pick?.cardId).toBe('citi-double-cash')
    expect(lulu.lead).toBeNull()
    expect(lulu.enroll[0]?.text).toBe(
      "Or Amex Platinum, if you've enrolled its Lululemon credit: $75 left this quarter.",
    )
    expect(lulu.rows[0]?.card.id).toBe('amex-platinum')
  })

  test('Spotlight gets every store and kind of place, everyday ones first', () => {
    const { places: found } = places()
    expect(found.slice(0, 3).map((p) => p.text)).toEqual([
      'Groceries',
      'Dining',
      'Gas',
    ])
    expect(found.find((p) => p.text === 'Whole Foods Market')).toMatchObject({
      kind: 'store',
      detail: 'Counts as a supermarket',
    })
    expect(found.some((p) => p.text === 'Everything else')).toBe(false)
    expect(found.find((p) => p.text === 'Costco')?.detail).toBe(
      'Counts as a warehouse club',
    )
    expect(found.find((p) => p.text === 'Groceries')?.detail).toBe(
      "Ranks purchases at supermarkets; superstores and warehouse clubs don't count.",
    )
    expect(found.filter((p) => p.detail === null)).toEqual([])
    expect(new Set(found.map((p) => p.text.toLowerCase())).size).toBe(
      found.length,
    )
  })

  test('reminders come from dated to-do items, before each deadline', () => {
    const wallet = {
      version: 1,
      valuations: {},
      memberships: [],
      cards: [
        { id: 'amex-gold', bonus: { opened: '2026-10-01', spent: 1200 } },
        { id: 'chase-freedom-flex' },
        {
          id: 'amex-platinum',
          enrolled: ['uber-cash'],
          credit_usage: { 'uber-cash': { period: '2026-11', used: 5 } },
        },
      ],
    }
    const day = '2026-11-20'
    const { reminders: list } = reminders({ wallet, today: day })
    const uber = list.filter((r) => r.id.startsWith('credit-amex-platinum'))
    expect(uber.map((r) => [r.due, r.remindOn])).toEqual([
      ['2026-11-30', '2026-11-27'],
      ['2026-12-31', '2026-12-28'],
      ['2027-01-31', '2027-01-28'],
    ])
    expect(uber[0]).toMatchObject({
      title: 'Use Uber Cash',
      card: 'Amex Platinum',
      focus: 'credits',
    })
    expect(uber[0]?.body).toMatch(/\$10 left/)
    const bonus = list.find((r) => r.cardId === 'amex-gold')
    expect(bonus).toMatchObject({ due: '2027-04-01', remindOn: '2027-03-18' })
    expect(list.some((r) => r.cardId === 'chase-freedom-flex')).toBe(true)
    expect(list.every((r) => r.remindOn >= day && r.remindOn <= r.due)).toBe(
      true,
    )
    expect(list.map((r) => r.remindOn)).toEqual(
      [...list.map((r) => r.remindOn)].sort(),
    )
    expect(new Set(list.map((r) => r.id)).size).toBe(list.length)
    expect(reminders({ wallet: null, today: day }).reminders).toEqual([])
  })

  test('reminders due the same morning arrive as one, opening the to-do', () => {
    const wallet = {
      version: 1,
      cards: [
        {
          id: 'amex-gold',
          enrolled: ['dunkin', 'dining', 'uber-cash'],
          bonus: { opened: '2026-10-11', spent: 1200 },
        },
        { id: 'amex-platinum', enrolled: ['uber-cash', 'resy'] },
        { id: 'chase-freedom-flex' },
        { id: 'discover-it-cash-back' },
      ],
    }
    const { reminders: list, mornings } = reminders({
      wallet,
      today: '2026-11-20',
    })
    expect(new Set(mornings.map((m) => m.on)).size).toBe(mornings.length)
    expect(mornings.flatMap((m) => m.items).sort()).toEqual(
      list.map((r) => r.id).sort(),
    )
    expect(mornings[0]).toMatchObject({
      id: 'day-2026-11-27',
      title: '3 credits run out Monday',
      body: "Grubhub, Dunkin' and Uber Cash",
      card: null,
      opens: 'todo',
    })
    expect(mornings[0]?.items).toHaveLength(4)
    const mixed = mornings.find((m) => m.on === '2027-03-28')
    expect(mixed).toMatchObject({
      title: '2 things due by Apr 11',
      body: 'Amex Gold welcome bonus and Resy credit',
    })
    const lone = mornings.find((m) => m.items.length === 1)
    const item = list.find((r) => r.id === lone?.items[0])
    expect(lone).toMatchObject({
      title: item?.title,
      card: item?.card,
      body: item?.body,
      cardId: item?.cardId,
      opens: item?.opens,
    })
  })

  test("a digest's list names as many credits as its title counts", () => {
    const enrolled = (id: string) =>
      catalog.cards.find((k) => k.id === id)?.credits.map((x) => x.id) ?? []
    const wallet = {
      version: 1,
      cards: ['amex-gold', 'amex-platinum'].map((id) => ({
        id,
        enrolled: enrolled(id),
      })),
    }
    const [morning] = reminders({ wallet, today: '2026-12-28' }).mornings
    expect(morning).toMatchObject({
      on: '2026-12-28',
      title: '9 credits run out Thursday',
      body: "Grubhub, Dunkin', Resy on two cards, Uber Cash, airline fee, hotel, Lululemon and Oura",
    })
    expect(morning?.body).not.toMatch(/\d|more/)
    expect(morning?.body.length).toBeLessThanOrEqual(90)
  })

  test('a reminder that already arrived is left out of later mornings', () => {
    const wallet = {
      version: 1,
      cards: [{ id: 'amex-gold', enrolled: ['dunkin', 'uber-cash'] }],
    }
    const first = reminders({ wallet, today: '2026-11-28' })
    const sent = first.mornings[0]?.items ?? []
    expect(first.mornings[0]?.on).toBe('2026-11-28')
    const again = reminders({ wallet, today: '2026-11-29', sent })
    expect(again.reminders.some((r) => sent.includes(r.id))).toBe(false)
    expect(again.mornings[0]?.on).not.toBe('2026-11-29')
  })

  test("an activation reminder's title says what to do, the to-do keeps the categories", () => {
    const wallet = { version: 1, cards: [{ id: 'chase-freedom-flex' }] }
    const today = '2026-12-08'
    const [morning] = reminders({ wallet, today }).mornings
    expect(morning).toMatchObject({
      title: 'Activate your bonus',
      card: 'Chase Freedom Flex',
      body: "Activate Chase Freedom Flex's bonus at grocery stores, restaurants and American Red Cross by Dec 14, 2026.",
    })
    expect(
      walletHome({ wallet, today }).todo.map((row) => row.title),
    ).toContain(
      'Activate bonus: grocery stores, restaurants and American Red Cross',
    )
  })

  test('a credit reminder named for several stores is titled without them', () => {
    const wallet = {
      version: 1,
      cards: [{ id: 'amex-delta-skymiles-gold', enrolled: ['rideshare'] }],
    }
    const list = reminders({ wallet, today: '2026-12-08' }).reminders.filter(
      (r) => r.id.startsWith('credit-'),
    )
    expect(list.length).toBeGreaterThan(0)
    expect(list.map((r) => r.title)).toEqual(list.map(() => 'Use your credit'))
    expect(list[0]?.body).toMatch(/Uber, Lyft, Curb and Alto/)
  })

  test("every card's lone reminder title fits the smallest phone, with no list in it", () => {
    const days = ['2026-12-08', '2027-02-20', '2027-03-25', '2027-06-25']
    const titles = new Set<string>()
    for (const card of catalog.cards) {
      const wallet = {
        version: 1,
        cards: [
          {
            id: card.id,
            enrolled: card.credits.map((x) => x.id),
            bonus: { opened: '2026-11-01', spent: 100 },
            opened: '2025-01-20',
            anniversary: '01-20',
          },
        ],
      }
      for (const today of days)
        for (const m of reminders({ wallet, today }).mornings)
          if (m.items.length === 1) titles.add(m.title)
    }
    expect(titles.size).toBeGreaterThan(20)
    expect(
      [...titles].filter(
        (t) => t.length > REMINDER_TITLE_ROOM || /,| \d+ more\b|: /.test(t),
      ),
    ).toEqual([])
  }, 60_000)

  test('a fee card is reminded a month before it renews, fee and date only', () => {
    const wallet = {
      version: 1,
      cards: [
        { id: 'amex-gold', anniversary: '01-14', opened: '2024-01-14' },
        { id: 'amex-blue-cash-preferred', opened: '2026-02-20' },
        { id: 'chase-sapphire-reserve' },
        { id: 'citi-double-cash', opened: '2024-01-10' },
      ],
    }
    const list = reminders({ wallet, today: '2026-12-04' }).reminders
    const renewals = list.filter((r) => r.id.startsWith('renewal-'))
    expect(renewals.map((r) => [r.cardId, r.remindOn])).toEqual([
      ['amex-gold', '2026-12-15'],
      ['amex-blue-cash-preferred', '2027-01-21'],
    ])
    expect(renewals.slice(0, 1)).toEqual([
      {
        id: 'renewal-amex-gold-Renews with a $325 fee-2027-01-14',
        cardId: 'amex-gold',
        focus: 'anniversary',
        title: 'Renews with a $325 fee',
        card: 'Amex Gold',
        body: 'Amex Gold renews around Jan 14 with a $325 fee.',
        due: '2027-01-14',
        remindOn: '2026-12-15',
        opens: 'keep',
      },
    ])
    expect(
      list.filter((r) => r.id.startsWith('renewal-')).map((r) => r.cardId),
    ).not.toContain('chase-sapphire-reserve')
    expect(list.filter((r) => r.opens === 'keep')).toEqual(renewals)

    const later = reminders({ wallet, today: '2027-01-25' }).reminders.find(
      (r) => r.cardId === 'amex-blue-cash-preferred',
    )
    expect(later).toMatchObject({
      body: 'Amex Blue Cash Preferred renews around Feb 20 with a $95 fee, up from $0 the first year.',
      remindOn: '2027-01-25',
      opens: 'keep',
    })
    expect(
      reminders({ wallet, today: '2027-01-15' }).reminders.some(
        (r) => r.cardId === 'amex-gold',
      ),
    ).toBe(false)
    expect(
      walletHome({ wallet: walletWith(['amex-gold']), today }).todo.some(
        (row) => row.reminderEligible,
      ),
    ).toBe(false)
    expect(
      walletHome({ wallet, today: '2026-12-20' }).todo.some(
        (row) => row.reminderEligible,
      ),
    ).toBe(true)
  })

  test('the same thing to do on several cards is one row, with the cards to pick', () => {
    const wallet = walletWith([
      'chase-freedom-flex',
      'chase-freedom-unlimited',
      'chase-sapphire-preferred',
    ])
    const todo = walletHome({ wallet, today: '2026-12-05' }).todo
    const doordash = todo.filter((r) => r.title.includes('DoorDash'))
    expect(doordash).toHaveLength(1)
    expect(doordash[0]).toMatchObject({
      detail: '3 cards',
      cardId: 'chase-freedom-flex',
    })
    expect(doordash[0]?.cards.map((c) => [c.cardId, c.name])).toEqual([
      ['chase-freedom-flex', 'Chase Freedom Flex'],
      ['chase-freedom-unlimited', 'Chase Freedom Unlimited'],
      ['chase-sapphire-preferred', 'Chase Sapphire Preferred'],
    ])
    expect(new Set(todo.map((r) => r.id)).size).toBe(todo.length)
    expect(
      todo.filter((r) => r !== doordash[0]).every((r) => r.cards.length === 0),
    ).toBe(true)
  })

  test('the deck stacks four cards, the rest behind "N more cards"', () => {
    const ten = walletWith([
      'chase-freedom-unlimited',
      'amex-blue-cash-everyday',
      'citi-double-cash',
      'chase-sapphire-preferred',
      'chase-freedom-flex',
      'chase-prime-visa',
      'amex-gold',
      'amex-platinum',
      'capital-one-venture-x',
      'citi-costco-anywhere-visa',
    ])
    const home = walletHome({ wallet: ten, today })
    expect([home.deckShown, home.deckMore]).toEqual([4, '6 more cards'])
    expect(walletHome({ wallet: held, today }).deckMore).toBeNull()
  })

  test("the to-do's renewal row opens Keep or replace", () => {
    const wallet = {
      version: 1,
      cards: [
        { id: 'amex-gold', anniversary: '01-14', opened: '2024-01-14' },
        { id: 'chase-freedom-flex' },
      ],
    }
    const todo = walletHome({ wallet, today: '2026-12-20' }).todo
    const renewal = todo.find((r) => r.id.startsWith('renewal-'))
    expect(renewal).toMatchObject({
      cardId: 'amex-gold',
      button: 'Review',
      url: null,
      opens: 'keep',
    })
    expect(
      todo.filter((r) => r !== renewal).every((r) => r.opens === 'settings'),
    ).toBe(true)
  })

  test('an activation not open yet joins the to-do the day it opens', () => {
    const wallet = walletWith(['chase-freedom-flex'])
    const rows = (day: string) =>
      walletHome({ wallet, today: day })
        .todo.filter((t) => t.focus === 'activations')
        .map((t) => [t.title, t.when])
    expect(rows('2026-11-19')).toEqual([
      [
        'Activate bonus: grocery stores, restaurants and American Red Cross',
        'by Dec 14',
      ],
    ])
    expect(rows('2026-12-14')).toEqual([
      [
        'Activate bonus: grocery stores, restaurants and American Red Cross',
        'by Dec 14',
      ],
    ])
    expect(rows('2026-12-15')).toEqual([
      [
        'Activate Q1 2027 bonus: grocery stores and select streaming services',
        'by Mar 14, 2027',
      ],
    ])
    const opens = reminders({ wallet, today: '2026-11-19' }).reminders.find(
      (r) => r.title === 'Activate your Q1 2027 bonus',
    )
    expect(opens).toMatchObject({ due: '2026-12-15', remindOn: '2026-12-15' })
    expect(
      cardSettings({ wallet, id: 'chase-freedom-flex', today }).activations,
    ).toContainEqual(expect.objectContaining({ opens: 'Opens Dec 15' }))
  })

  test("Cards you've had waits for a card or a past card", () => {
    const empty = { version: 1, cards: [] }
    expect(walletHome({ wallet: empty, today }).past.shown).toBe(false)
    expect(walletHome({ wallet: null, today }).past.shown).toBe(false)
    expect(
      walletHome({
        wallet: { ...empty, past_cards: [{ id: 'amex-gold' }] },
        today,
      }).past,
    ).toMatchObject({ shown: true, count: '1 card' })
    expect(
      walletHome({ wallet: walletWith(['amex-gold']), today }).past.shown,
    ).toBe(true)
  })

  test('the offer to remind shows only with a deadline in the to-do', () => {
    const dated = walletWith(['chase-freedom-flex'])
    expect(
      walletHome({ wallet: dated, today }).todo.some(
        (row) => row.reminderEligible,
      ),
    ).toBe(true)
    const none = walletWith(['citi-double-cash'])
    expect(
      walletHome({ wallet: none, today }).todo.some(
        (row) => row.reminderEligible,
      ),
    ).toBe(false)
    expect(walletSettings({ wallet: none }).reminders.label).toBe(
      'Deadlines and credit setup',
    )
  })
})

describe('reminders for picks at the bank and activations that count late', () => {
  const morningsOf = (wallet: unknown, today: string, sent?: string[]) =>
    reminders({
      wallet,
      today,
      ...(sent === undefined ? {} : { sent }),
    }).mornings.map((m) => [m.on, m.title, m.items.length])
  const quarterOf = (day: string) =>
    `${day.slice(0, 4)}-Q${String(Math.floor((Number(day.slice(5, 7)) - 1) / 3) + 1)}`
  const cashPlus = (day: string, picked: boolean) => ({
    version: 1,
    cards: [
      {
        id: 'usbank-cash-plus',
        ...(picked
          ? {
              chosen: {
                period: quarterOf(day),
                picks: {
                  'five-percent': ['department-stores', 'movie-theaters'],
                  'two-percent': ['gas-ev-charging'],
                },
              },
            }
          : {}),
      },
    ],
  })
  const DISCOVER_GROUPS = [
    'q4-2026-restaurants',
    'q4-2026-entertainment',
    'q4-2026-utilities',
    'q1-2027-grocery',
    'q1-2027-home-improvement',
    'q1-2027-department-stores',
  ]
  const discover = (activated: boolean) => ({
    version: 1,
    cards: [
      {
        id: 'discover-it-cash-back',
        ...(activated ? { activated: DISCOVER_GROUPS } : {}),
      },
    ],
  })
  const flex = { version: 1, cards: [{ id: 'chase-freedom-flex' }] }

  test("Cash+ is reminded three days before the bank's last day to choose next quarter's", () => {
    for (const picked of [false, true]) {
      const at = (day: string) => morningsOf(cashPlus(day, picked), day)
      const choose = [['2026-12-23', 'Choose your categories', 1]]
      expect(at('2026-12-11')).toEqual(choose)
      expect(at('2026-12-20')).toEqual(choose)
      expect(at('2026-12-23')).toEqual(choose)
      expect(at('2026-12-27')).toEqual([])
      expect(at('2027-01-02')).toEqual([
        ['2027-03-23', 'Choose your categories', 1],
      ])
      const [first] = reminders({
        wallet: cashPlus('2026-12-20', picked),
        today: '2026-12-20',
      }).reminders
      expect(first).toMatchObject({
        cardId: 'usbank-cash-plus',
        due: '2026-12-26',
        remindOn: '2026-12-23',
        card: 'U.S. Bank Cash+',
      })
      expect(first?.body).toMatch(/by Dec 26/)
      // Opened after the morning without it having arrived, it comes that
      // day; once it has, it doesn't come again.
      expect(at('2026-12-24')).toEqual([
        ['2026-12-24', 'Choose your categories', 1],
      ])
      const sent = reminders({
        wallet: cashPlus('2026-12-23', picked),
        today: '2026-12-23',
      }).mornings.flatMap((m) => m.items)
      expect(
        morningsOf(cashPlus('2026-12-24', picked), '2026-12-24', sent),
      ).toEqual([])
    }
    expect(
      walletSettings({ wallet: cashPlus('2026-12-20', false) }).reminders
        .footer,
    ).toMatch(/choose categories at your bank/)
  })

  test("Discover's 5% is reminded before the quarter starts, not as it ends", () => {
    const at = (day: string, activated = false) =>
      morningsOf(discover(activated), day)
    const before = [['2026-12-29', 'Activate your Q1 2027 bonus', 1]]
    expect(at('2026-12-11')).toEqual(before)
    expect(at('2026-12-29')).toEqual(before)
    expect(at('2027-01-05')).toEqual([])
    expect(at('2027-03-28')).toEqual([])
    for (const day of ['2026-12-11', '2026-12-29', '2027-01-05', '2027-03-28'])
      expect(at(day, true)).toEqual([])
    const [only] = reminders({
      wallet: discover(false),
      today: '2026-12-11',
    }).reminders
    expect(only).toMatchObject({ due: '2027-01-01', remindOn: '2026-12-29' })
    expect(only?.body).toMatch(/before it starts Jan 1/)
  })

  test("Freedom Flex's activation reminders keep their mornings", () => {
    expect(morningsOf(flex, '2026-12-11')).toEqual([
      ['2026-12-11', 'Activate your bonus', 1],
      ['2026-12-15', 'Activate your Q1 2027 bonus', 1],
      ['2027-03-11', 'Activate your bonus', 1],
      ['2027-03-15', 'Activate your Q2 2027 bonus', 1],
    ])
    expect(morningsOf(flex, '2026-12-15')).toEqual([
      ['2026-12-15', 'Activate your Q1 2027 bonus', 1],
      ['2027-03-11', 'Activate your Q1 2027 bonus', 1],
      ['2027-03-15', 'Activate your Q2 2027 bonus', 1],
    ])
    expect(morningsOf(flex, '2026-12-20')).toEqual([
      ['2027-03-11', 'Activate your Q1 2027 bonus', 1],
      ['2027-03-15', 'Activate your Q2 2027 bonus', 1],
    ])
    expect(morningsOf(flex, '2027-03-11')).toEqual([
      ['2027-03-11', 'Activate your bonus', 1],
      ['2027-03-15', 'Activate your Q2 2027 bonus', 1],
      ['2027-06-11', 'Activate your bonus', 1],
    ])
  })

  test("an activation's deadline reminder keeps its id while its title names the quarter and after, apart from the opening morning's", () => {
    const before = reminders({ wallet: flex, today: '2026-12-15' }).reminders
    const after = reminders({ wallet: flex, today: '2027-03-11' }).reminders
    expect(before.map((r) => r.due)).toEqual([
      '2026-12-15',
      '2027-03-14',
      '2027-03-15',
    ])
    expect(new Set(before.map((r) => r.id)).size).toBe(3)
    expect(before.slice(1).map((r) => r.id)).toEqual(
      after.slice(0, 2).map((r) => r.id),
    )
    // An id an earlier build saved as arrived still counts as arrived.
    expect(
      reminders({
        wallet: flex,
        today: '2026-12-12',
        sent: [
          'activate-chase-freedom-flex-Activate bonus: grocery stores, restaurants and 1 more-2026-12-14',
        ],
      }).mornings.map((m) => m.on),
    ).toEqual(['2026-12-15', '2027-03-11', '2027-03-15'])
    expect(
      reminders({
        wallet: flex,
        today: '2027-03-11',
        sent: [
          'activate-chase-freedom-flex-Activate Q1 2027 bonus: grocery stores and 1 more-2027-03-14',
        ],
      }).mornings.map((m) => m.on),
    ).toEqual(['2027-03-15', '2027-06-11'])
    expect(
      reminders({
        wallet: flex,
        today: '2027-03-11',
        sent: [
          'activate-chase-freedom-flex-grocery stores and 1 more-2027-03-14',
        ],
      }).mornings.map((m) => m.on),
    ).toEqual(['2027-03-15', '2027-06-11'])
  })

  test('an activation reminder an earlier build sent stays sent when a place\'s name has "and" in it', () => {
    const renamed = structuredClone(catalog)
    for (const k of renamed.categories)
      if (k.id === 'dining') k.name = 'Bars and nightclubs'
    for (const m of renamed.merchants.seed)
      if (m.id === 'american-red-cross') m.name = 'Red Cross'
    useCatalog(renamed)
    try {
      expect(
        walletHome({ wallet: flex, today: '2026-12-12' })
          .todo.filter((t) => t.focus === 'activations')
          .map((t) => t.title),
      ).toEqual([
        'Activate bonus: grocery stores, Red Cross, bars and nightclubs',
      ])
      expect(
        reminders({
          wallet: flex,
          today: '2026-12-12',
          sent: [
            'activate-chase-freedom-flex-Activate bonus: grocery stores, Red Cross and 1 more-2026-12-14',
          ],
        }).mornings.map((m) => m.on),
      ).toEqual(['2026-12-15', '2027-03-11', '2027-03-15'])
    } finally {
      useCatalog(catalog)
    }
  })

  test('a morning with one thing to tell reads as that thing, never "1 things due"', () => {
    const wallet = {
      version: 1,
      cards: [
        { id: 'amex-gold', enrolled: ['uber-cash'] },
        { id: 'amex-platinum', enrolled: ['uber-cash'] },
      ],
    }
    const { reminders: list, mornings } = reminders({
      wallet,
      today: '2026-11-20',
    })
    const [first] = mornings
    expect(first?.items).toHaveLength(2)
    expect(first?.items.every((id) => list.some((r) => r.id === id))).toBe(true)
    expect(first).toMatchObject({ title: 'Use Uber Cash', card: null })
    const all = [
      'usbank-cash-plus',
      'discover-it-cash-back',
      'chase-freedom-flex',
      'amex-gold',
      'amex-platinum',
    ]
    for (const today of [
      '2026-11-20',
      '2026-12-11',
      '2026-12-15',
      '2026-12-20',
    ])
      for (const m of reminders({
        wallet: { version: 1, cards: all.map((id) => ({ id })) },
        today,
      }).mornings)
        expect(m.title).not.toMatch(/^1 /)
  })

  test('the new reminders keep to one morning a day, within four a day', () => {
    const wallet = {
      version: 1,
      cards: [
        { id: 'usbank-cash-plus' },
        { id: 'discover-it-cash-back' },
        { id: 'chase-freedom-flex' },
        { id: 'amex-gold', enrolled: ['uber-cash', 'dunkin'] },
      ],
    }
    const today = '2026-12-20'
    const { mornings } = reminders({ wallet, today })
    expect(mornings.map((m) => m.on)).toContain('2026-12-23')
    expect(mornings.map((m) => m.on)).toContain('2026-12-29')
    expect(new Set(mornings.map((m) => m.on)).size).toBe(mornings.length)
    let log = noticeMornings({
      log: undefined,
      today,
      mornings: mornings.map((m) => ({ id: `reminder.${m.id}`, day: m.on })),
    }).log
    for (const day of ['2026-12-23', '2026-12-29']) {
      expect(log.booked.filter((b) => b.day === day)).toHaveLength(1)
      for (let i = 0; i < NOTICES_A_DAY - 1; i++) {
        const sent = notice({ log, today: day, kind: 'nudge' })
        expect(sent.send).toBe('now')
        log = sent.log
      }
      expect(notice({ log, today: day, kind: 'nudge' }).send).toBe('drop')
    }
  })
})

describe('reminders day by day, as the phone keeps them', () => {
  const nextDay = (day: string) =>
    new Date(Date.parse(`${day}T00:00:00Z`) + 864e5).toISOString().slice(0, 10)
  const everyDay = () => true
  const onDays =
    (...days: string[]) =>
    (day: string) =>
      days.includes(day)
  // The app opens before 9 am on `opened` days and books the mornings
  // again; a booked morning arrives at 9 am and its items count as arrived.
  const arrivals = (
    walletOn: unknown,
    from: string,
    to: string,
    opened: (day: string) => boolean,
    arrived: string[] = [],
  ) => {
    let booked: ReturnType<typeof reminders>['mornings'] = []
    let sent: string[] = [...arrived]
    let log: NoticeLog | undefined
    const seen = new Set<string>()
    const out: [string, string, string | null, string][] = []
    for (let day = from; day <= to; day = nextDay(day)) {
      if (opened(day)) {
        sent = sent.filter((id) => id.slice(-10) >= day)
        const wallet =
          typeof walletOn === 'function'
            ? (walletOn as (day: string) => unknown)(day)
            : walletOn
        booked = reminders({ wallet, today: day, sent }).mornings
        log = noticeMornings({
          log,
          today: day,
          mornings: booked.map((m) => ({
            id: `reminder.${m.id}`,
            day: m.on,
          })),
        }).log
        for (const b of log.booked) {
          const that = log.booked.filter((x) => x.day === b.day)
          expect(that.filter((x) => x.reminder === true)).toHaveLength(1)
          expect(that.length).toBeLessThanOrEqual(NOTICES_A_DAY)
        }
      }
      const now = booked.filter((m) => m.on === day)
      expect(now.length).toBeLessThanOrEqual(1)
      for (const m of now) {
        expect(m.title).not.toMatch(/^1 /)
        for (const id of m.items) {
          expect(seen.has(id)).toBe(false)
          seen.add(id)
        }
        out.push([day, m.title, m.card, m.body])
        sent.push(...m.items)
      }
      booked = booked.filter((m) => m.on > day)
    }
    return out
  }
  const cashPlusText = (by: string, start: string) =>
    `Choose U.S. Bank Cash+'s categories for next quarter at U.S. Bank by ${by}, its last day to choose them. Then pick them here on ${start}.`
  const decCashPlus = [
    '2026-12-23',
    'Choose your categories',
    'U.S. Bank Cash+',
    cashPlusText('Dec 26, 2026', 'Jan 1, 2027'),
  ]
  const marCashPlus = [
    '2027-03-23',
    'Choose your categories',
    'U.S. Bank Cash+',
    cashPlusText('Mar 26, 2027', 'Apr 1, 2027'),
  ]
  const four = {
    version: 1,
    cards: [
      { id: 'usbank-cash-plus' },
      { id: 'discover-it-cash-back' },
      { id: 'chase-freedom-flex' },
      { id: 'amex-gold', enrolled: ['uber-cash', 'dunkin'] },
    ],
  }
  const flexDec11 = [
    '2026-12-11',
    'Activate your bonus',
    'Chase Freedom Flex',
    "Activate Chase Freedom Flex's bonus at grocery stores, restaurants and American Red Cross by Dec 14, 2026.",
  ]
  const flexDec15 = [
    '2026-12-15',
    'Activate your Q1 2027 bonus',
    'Chase Freedom Flex',
    "Chase Freedom Flex's Q1 2027 bonus at grocery stores and on select streaming services opens for activation Dec 15, 2026; activate it by Mar 14, 2027.",
  ]
  const discoverDec29 = [
    '2026-12-29',
    'Activate your Q1 2027 bonus',
    'Discover it Cash Back',
    "Activate Discover it Cash Back's bonus at grocery stores, bakeries, home improvement, furniture stores and department stores before it starts Jan 1, 2027: the 5% counts only from the day you activate (activation is open through Mar 31, 2027).",
  ]
  const credits = (day: string, when: string) => [
    day,
    `2 credits run out ${when}`,
    null,
    "Dunkin' and Uber Cash",
  ]

  test('a phone opened every day from Dec 10 to Jan 6', () => {
    expect(arrivals(four, '2026-12-10', '2027-01-06', everyDay)).toEqual([
      flexDec11,
      flexDec15,
      decCashPlus,
      credits('2026-12-28', 'Thursday'),
      discoverDec29,
    ])
  })

  const flexMar11 = [
    '2027-03-11',
    'Activate your bonus',
    'Chase Freedom Flex',
    "Activate Chase Freedom Flex's bonus at grocery stores and on select streaming services by Mar 14, 2027.",
  ]
  const Q1 = ['q1-2027-grocery', 'q1-2027-streaming']
  const sure = <T>(x: T | undefined): T => {
    if (x === undefined) throw new Error('missing')
    return x
  }
  const flexQ1 = (body: string) => body.includes('select streaming services')
  const q1Arrivals = (
    walletOn: unknown,
    opened: (day: string) => boolean,
    arrived: string[] = [],
  ) =>
    arrivals(walletOn, '2026-12-01', '2027-04-15', opened, arrived)
      .filter(([, , , body]) => flexQ1(body))
      .map(([day]) => day)
  const flexOnly = { version: 1, cards: [{ id: 'chase-freedom-flex' }] }
  const activatedFrom = (from: string) => (day: string) => ({
    version: 1,
    cards: [
      { id: 'chase-freedom-flex', ...(day >= from ? { activated: Q1 } : {}) },
    ],
  })

  test("Freedom Flex's Q1 activation: the morning it opens, then three days before its deadline while it's not activated, each once", () => {
    expect(
      arrivals(flexOnly, '2026-12-01', '2027-04-15', everyDay).filter(
        ([, , , body]) => flexQ1(body),
      ),
    ).toEqual([flexDec15, flexMar11])
    const cases: [string, unknown, (day: string) => boolean, string[]][] = [
      ['opened every day', flexOnly, everyDay, ['2026-12-15', '2027-03-11']],
      [
        'opened only Dec 10',
        flexOnly,
        onDays('2026-12-10'),
        ['2026-12-15', '2027-03-11'],
      ],
      [
        'opened Dec 14 and Dec 16',
        flexOnly,
        onDays('2026-12-14', '2026-12-16'),
        ['2026-12-15', '2027-03-11'],
      ],
      [
        'opened only Dec 15 before 9',
        flexOnly,
        onDays('2026-12-15'),
        ['2026-12-15', '2027-03-11'],
      ],
      ['opened only Dec 20', flexOnly, onDays('2026-12-20'), ['2027-03-11']],
      ['first opened Mar 10', flexOnly, onDays('2027-03-10'), ['2027-03-11']],
      [
        'opened Dec 1 and Mar 10',
        flexOnly,
        onDays('2026-12-01', '2027-03-10'),
        ['2026-12-15', '2027-03-11'],
      ],
      [
        'opened every day, activated Dec 20',
        activatedFrom('2026-12-20'),
        everyDay,
        ['2026-12-15'],
      ],
      [
        'opened every day, activated Dec 15 before 9',
        activatedFrom('2026-12-15'),
        everyDay,
        [],
      ],
    ]
    for (const [name, wallet, opened, expected] of cases)
      expect(q1Arrivals(wallet, opened), name).toEqual(expected)
  })

  test("a phone that got Freedom Flex's Dec 15 reminder on 1.5.2 never gets it or Mar 11 twice after updating", () => {
    const dec10 = reminders({ wallet: flexOnly, today: '2026-12-10' })
    const opening = dec10.reminders.find(
      (r) => r.cardId === 'chase-freedom-flex' && r.due === '2026-12-15',
    )
    expect(opening?.id.slice(-10)).toBe('2026-12-15')
    const arrived = [sure(opening).id]
    for (const opened of [everyDay, onDays('2026-12-16'), onDays('2027-03-10')])
      expect(
        arrivals(flexOnly, '2026-12-16', '2027-04-15', opened, arrived)
          .filter(([, , , body]) => flexQ1(body))
          .map(([day]) => day),
      ).toEqual(['2027-03-11'])
    const deadline = reminders({
      wallet: flexOnly,
      today: '2027-03-10',
    }).reminders.find((r) => r.cardId === 'chase-freedom-flex')
    expect(
      arrivals(flexOnly, '2027-03-12', '2027-04-15', everyDay, [
        sure(deadline).id,
      ]).filter(([, , , body]) => flexQ1(body)),
    ).toEqual([])
  })

  test("a next quarter that opens before the last one's deadline keeps both quarters' reminders apart", () => {
    const overlapping = structuredClone(catalog)
    const flex = sure(
      overlapping.cards.find((k) => k.id === 'chase-freedom-flex'),
    )
    for (const rule of flex.rules)
      if (rule.id.startsWith('q2-2027-')) rule.activate_from = '2027-03-01'
    useCatalog(overlapping)
    try {
      const days = arrivals(flexOnly, '2026-12-01', '2027-06-30', everyDay)
        .filter(([, , , body]) => flexQ1(body) || body.includes('EV charging'))
        .map(([day, title]) => `${day} ${title}`)
      expect(days.filter((d) => d.startsWith('2026-12-15'))).toHaveLength(1)
      expect(days.filter((d) => d.startsWith('2027-03-11'))).toHaveLength(1)
      expect(days.filter((d) => d.startsWith('2027-03-01'))).toHaveLength(1)
      expect(days.filter((d) => d.startsWith('2027-06-11'))).toHaveLength(1)
      expect(new Set(days.map((d) => d.slice(0, 10))).size).toBe(days.length)
      expect(days).toHaveLength(4)
    } finally {
      useCatalog(catalog)
    }
  })

  test('a phone opened Nov 5 and next on Dec 24 still hears of Cash+ on Dec 23', () => {
    const opened = onDays('2026-11-05', '2026-12-24')
    expect(arrivals(four, '2026-11-05', '2027-01-06', opened)).toEqual([
      credits('2026-11-27', 'Monday'),
      flexDec11,
      flexDec15,
      decCashPlus,
      credits('2026-12-28', 'Thursday'),
      discoverDec29,
    ])
    const cashPlus = { version: 1, cards: [{ id: 'usbank-cash-plus' }] }
    for (const first of ['2026-11-05', '2026-11-28', '2026-12-11'])
      expect(
        arrivals(cashPlus, first, '2027-01-06', onDays(first, '2026-12-24')),
      ).toEqual([decCashPlus])
  })

  test('a phone opened Mar 9 and next on Mar 30 still hears of Cash+ on Mar 23', () => {
    const opened = onDays('2027-03-09', '2027-03-30')
    expect(arrivals(four, '2027-03-09', '2027-04-05', opened)).toEqual([
      [
        '2027-03-11',
        'Activate your bonus',
        'Chase Freedom Flex',
        "Activate Chase Freedom Flex's bonus at grocery stores and on select streaming services by Mar 14, 2027.",
      ],
      [
        '2027-03-15',
        'Activate your Q2 2027 bonus',
        'Chase Freedom Flex',
        "Chase Freedom Flex's Q2 2027 bonus at gas stations and on EV charging opens for activation Mar 15, 2027; activate it by Jun 14, 2027.",
      ],
      marCashPlus,
      credits('2027-03-28', 'Wednesday'),
    ])
  })

  test("Cash+ is never reminded after the bank's last day, nor for a wallet without it", () => {
    const cashPlus = { version: 1, cards: [{ id: 'usbank-cash-plus' }] }
    expect(
      arrivals(cashPlus, '2026-12-27', '2027-03-31', onDays('2026-12-27')),
    ).toEqual([])
    const flex = { version: 1, cards: [{ id: 'chase-freedom-flex' }] }
    for (const day of ['2026-11-05', '2026-12-11', '2027-03-09'])
      expect(
        reminders({ wallet: flex, today: day }).mornings.map((m) => m.title),
      ).not.toContain('Choose your categories')
  })

  test('the settings footer is true of activations before a quarter and by a deadline', () => {
    expect(walletSettings({ wallet: four }).reminders.footer).toBe(
      "earnrate reminds you a few days before you need to activate a bonus, choose categories at your bank or use a credit, two weeks before a welcome bonus's spending deadline, and a month before a card's annual fee. After you add a card, it checks the next morning that its credits are set up, and once a year for yearly ones you haven't answered.",
    )
  })

  const uberOn = (...ids: string[]) => ({
    version: 1,
    cards: ids.map((id) => ({
      id,
      enrolled: id === 'amex-gold' ? ['uber-cash', 'dunkin'] : ['uber-cash'],
    })),
  })
  const onlyUber = (...ids: string[]) => ({
    version: 1,
    cards: ids.map((id) => ({ id, enrolled: ['uber-cash'] })),
  })

  test('Uber Cash on two Amex cards is one morning that tells the whole balance', () => {
    expect(
      arrivals(
        onlyUber('amex-gold', 'amex-platinum'),
        '2026-12-28',
        '2026-12-28',
        everyDay,
      ),
    ).toEqual([
      [
        '2026-12-28',
        'Use Uber Cash',
        null,
        '$45 Uber Cash left to use by Dec 31, 2026: $35 from Amex Platinum and $10 from Amex Gold.',
      ],
    ])
    const [morning] = reminders({
      wallet: onlyUber('amex-gold', 'amex-platinum'),
      today: '2026-12-28',
    }).mornings
    expect(morning).toMatchObject({ cardId: null, opens: 'todo' })
    expect(morning?.items).toHaveLength(2)
  })

  test('Uber Cash on one Amex card reads as its own reminder', () => {
    expect(
      arrivals(onlyUber('amex-gold'), '2026-12-28', '2026-12-28', everyDay),
    ).toEqual([
      [
        '2026-12-28',
        'Use Uber Cash',
        'Amex Gold',
        'Use your $10 of Uber Cash from Amex Gold by Dec 31, 2026.',
      ],
    ])
  })

  test('Uber Cash beside another credit is one name in the digest', () => {
    expect(
      arrivals(
        uberOn('amex-gold', 'amex-platinum'),
        '2026-12-28',
        '2026-12-28',
        everyDay,
      ),
    ).toEqual([
      [
        '2026-12-28',
        '2 credits run out Thursday',
        null,
        "Dunkin' and Uber Cash",
      ],
    ])
  })

  test("two cards' own credits of one name make a morning of two, naming both cards", () => {
    const pair = (a: string, b: string, credit: string) => ({
      version: 1,
      cards: [
        { id: a, enrolled: [credit] },
        { id: b, enrolled: [credit] },
      ],
    })
    expect(
      arrivals(
        pair(
          'chase-freedom-flex',
          'chase-sapphire-preferred',
          'doordash-non-restaurant',
        ),
        '2026-12-20',
        '2027-01-06',
        everyDay,
      ),
    ).toEqual([
      [
        '2026-12-28',
        '2 credits run out Thursday',
        null,
        'DoorDash groceries on Chase Freedom Flex and Chase Sapphire Preferred',
      ],
    ])
    const [instacart] = arrivals(
      pair(
        'chase-ihg-one-rewards-premier',
        'chase-ink-business-cash',
        'instacart',
      ),
      '2026-12-20',
      '2027-01-06',
      everyDay,
    )
    expect(instacart?.[1]).toBe('2 credits run out Thursday')
    expect(instacart?.[2]).toBeNull()
    expect(instacart?.[3]).toMatch(/IHG.* and .*Ink Business Cash/)
  })

  test("Sapphire Reserve's two DoorDash credits stay apart beside another card's DoorDash groceries", () => {
    expect(
      arrivals(
        {
          version: 1,
          cards: [
            {
              id: 'chase-sapphire-reserve',
              enrolled: ['doordash', 'doordash-non-restaurant'],
            },
            {
              id: 'chase-freedom-unlimited',
              enrolled: ['doordash-non-restaurant'],
            },
          ],
        },
        '2026-12-20',
        '2027-01-06',
        everyDay,
      ),
    ).toEqual([
      [
        '2026-12-28',
        '3 credits run out Thursday',
        null,
        'DoorDash groceries on two cards and DoorDash',
      ],
    ])
  })
})

describe('the answer options and the wallet extras', () => {
  test('how you pay re-ranks as the site does, and a hint sets it', () => {
    const wallet = walletWith(['citi-double-cash', 'apple-card'])
    const unsure = answer({ query: 'Walgreens', wallet, today })
    expect(unsure.purchase.payment).toBeNull()
    expect(unsure.purchase.summary).toBe('This purchase')
    expect(unsure.purchase.paying.map((p) => p.label)).toEqual([
      'Not sure',
      'Card (tap or swipe)',
      'Apple Pay',
      'PayPal',
    ])
    expect(unsure.pick?.cardId).toBe('citi-double-cash')
    expect(unsure.purchase.hints).toEqual([
      {
        payment: 'apple-pay',
        text: 'With Apple Pay? Apple Card earns 3% cash back here.',
      },
    ])
    const paying = unsure.footer.find((l) => l.startsWith('With Apple Pay'))
    expect(paying).toMatch(/ Pick it under This purchase to count it\.$/)
    expect(unsure.footer.join(' ')).not.toMatch(/Say how you're paying/)
    const paid = answer({
      query: 'Walgreens',
      wallet,
      today,
      payment: 'apple-pay',
    })
    const rec = recommend(
      catalog,
      WalletSchema.parse(wallet),
      {
        merchant: 'Walgreens',
        amount: null,
        channel: null,
        date: today,
        country: 'US',
        payment: 'apple-pay',
      },
      undefined,
      { today },
    )
    expect(paid.pick?.cardId).toBe(rec.decision?.cardId)
    expect(paid.pick?.cardId).toBe('apple-card')
    expect(paid.subtitle).toBeNull()
    expect(paid.purchase).toMatchObject({
      payment: 'apple-pay',
      summary: 'Apple Pay',
      active: true,
      hints: [],
    })
  })

  test('abroad ranks net of foreign transaction fees and never prints the code', () => {
    const wallet = walletWith(['amex-gold', 'citi-double-cash'])
    const home = answer({ query: 'Dining', wallet, today })
    const away = answer({ query: 'Dining', wallet, today, abroad: true })
    const rec = recommend(
      catalog,
      WalletSchema.parse(wallet),
      {
        merchant: 'Dining',
        amount: null,
        channel: null,
        date: today,
        country: ABROAD,
        payment: null,
      },
      undefined,
      { today },
    )
    expect(away.pick?.cardId).toBe(rec.decision?.cardId)
    expect(away.purchase.summary).toBe('Outside the U.S.')
    expect(away.footer.join(' ')).toMatch(/foreign transaction fee/)
    expect(home.footer.join(' ')).not.toMatch(/foreign transaction fee/)
    expect(JSON.stringify(away)).not.toContain(ABROAD)
    const every = answer({ query: 'Dining', today, abroad: true })
    expect(every.footer.join(' ')).toMatch(/foreign transaction fee/)
    expect(JSON.stringify(every)).not.toContain(ABROAD)
  })

  test("a card whose foreign fee outweighs what it earns says what it costs, with no minus, and never as the row's figure", () => {
    const wallet = walletWith(['citi-double-cash', 'amex-blue-cash-everyday'])
    const tile = walletHome({ wallet, today }).plans.tiles.find(
      (t) => t.id === 'trip',
    )
    expect(tile?.value).toBe('Double Cash · costs 1%')
    const t = travel({ wallet, today })
    expect(t.best?.rate).toBe('Costs 1%')
    const away = answer({ query: 'Lunch $40', wallet, today, abroad: true })
    expect(away.pick?.detail).toBe('Costs 1%, about $0.40')
    expect(away.rows.map((r) => r.rate)).toContain('Costs 1.7%')
    expect(away.rows.map((r) => r.earned)).toContain('$0.68')
    const sheet = walletHome({ wallet, today }).sheet?.rows ?? []
    expect(sheet.find((r) => r.travel)?.rate).toBe('Costs 1%')
    const shared = widgets({ wallet, today }).sheets.flatMap((x) => x.rows)
    const abroadRow = shared.find((r) => r.rate.startsWith('Costs'))
    expect(abroadRow?.line).toBe('Abroad · Citi Double Cash costs 1%')
    const [here] = nearby({
      places: [
        { name: 'Café Lumière', category: 'MKPOICategoryCafe', meters: 30 },
      ],
      wallet,
      today,
      abroad: true,
    }).rows
    expect(here?.card?.rate).toBe('costs 1%')
    const figures = [
      t.best?.rate,
      ...t.yours.map((r) => r.rate),
      away.pick?.detail,
      ...away.rows.flatMap((r) => [r.rate, r.earned]),
      ...sheet.map((r) => r.rate),
      ...shared.map((r) => r.rate),
    ]
    for (const f of figures) expect(f ?? '').not.toMatch(/[−-]\d|[−-]\$/)
  })

  test('"I used it" is offered only on saved cards at a store it can tell', () => {
    expect(answer({ query: 'Whole Foods', today }).record).toBeNull()
    const wallet = walletWith(['amex-gold', 'citi-double-cash'])
    const a = answer({ query: 'Whole Foods $80', wallet, today })
    expect(a.record).toMatchObject({
      label: 'I used it',
      cards: ['amex-gold', 'citi-double-cash'],
      amount: 80,
    })
    expect(
      answer({ query: 'Whole Foods', wallet, today, scope: 'every' }).record
        ?.cards,
    ).toEqual(['amex-gold', 'citi-double-cash'])
    expect(
      answer({ query: 'Zorblax Emporium', wallet, today }).record,
    ).toBeNull()
  })

  test('"I used it" leaves Uber Cash alone abroad', () => {
    const ride = {
      wallet: walletWith(['amex-gold']),
      cardId: 'amex-gold',
      query: 'Uber',
      amount: 10,
      today,
    }
    expect(recordPurchase({ ...ride, abroad: true })).toMatchObject({
      ok: true,
      recorded: false,
    })
    expect(recordPurchase({ ...ride, query: 'Uber abroad' })).toMatchObject({
      ok: true,
      recorded: false,
    })
    expect(recordPurchase(ride)).toMatchObject({ ok: true, recorded: true })
  })

  test('"I used it" records through the record rules, in their words', () => {
    const wallet = walletWith(['amex-gold', 'citi-double-cash'])
    const used = recordPurchase({
      wallet,
      cardId: 'amex-gold',
      query: 'Whole Foods',
      amount: 80,
      today,
    })
    expect(used).toMatchObject({
      ok: true,
      recorded: true,
      short: 'Recorded $80 on Amex Gold.',
      message:
        'Recorded $80 on Amex Gold toward its supermarkets cap: $0 → $80 of $25,000 for 2026, $24,920 left. Saved in My wallet.',
    })
    if (!used.ok || !used.wallet) throw new Error('not recorded')
    expect(
      used.wallet.cards.find((c) => c.id === 'amex-gold')?.cap_usage,
    ).toEqual({ 'us-supermarkets': { period: '2026', spent: 80 } })
    const nothing = recordPurchase({
      wallet,
      cardId: 'citi-double-cash',
      query: 'Whole Foods',
      amount: 80,
      today,
    })
    expect(nothing).toMatchObject({ ok: true, recorded: false, short: null })
    if (nothing.ok)
      expect(nothing.message).toMatch(/^Nothing to track: Citi Double Cash/)
    expect(
      recordPurchase({
        wallet,
        cardId: 'chase-sapphire-preferred',
        query: 'Whole Foods',
        amount: 80,
        today,
      }).ok,
    ).toBe(false)
    expect(
      recordPurchase({
        wallet,
        cardId: 'amex-gold',
        query: 'Whole Foods',
        amount: 0,
        today,
      }).ok,
    ).toBe(false)
  })

  test('a welcome bonus being tracked moves with "I used it"', () => {
    const wallet = WalletSchema.parse({
      version: 1,
      valuations: {},
      memberships: [],
      cards: [
        {
          id: 'chase-sapphire-preferred',
          bonus: { opened: '2026-11-01', spent: 1000 },
        },
      ],
    })
    const used = recordPurchase({
      wallet,
      cardId: 'chase-sapphire-preferred',
      query: 'Dining',
      amount: 200,
      today,
    })
    if (!used.ok) throw new Error(used.error)
    expect(used.message).toMatch(
      /Welcome bonus on Chase Sapphire Preferred: \$1,200 of/,
    )
    expect(used.message).not.toContain('milestoneSpent')
  })

  test('a saved fee card has no Keep or replace: its fee section weighs it against the other cards', () => {
    const wallet = walletWith(['amex-gold', 'citi-double-cash'])
    expect(cardPage({ id: 'amex-gold', wallet, today })).not.toHaveProperty(
      'keep',
    )
    const worth = cardFeeCheck({ id: 'amex-gold', wallet, today })
    expect(worth.basis?.held).toBe(true)
    expect(worth.view?.against?.selected).toBe('baseline')
    const others =
      worth.basis === null
        ? null
        : feeCheckView({ basis: worth.basis, against: 'cards' })
    expect(others?.resultNote).toBe('next to your other cards')
    expect(others?.counted[0]).toMatch(/^What it adds is what your cards earn/)
  })

  test("the cheat sheet's picture says only what the site's does", () => {
    const wallet = walletWith(['amex-gold', 'citi-double-cash'])
    const sheet = walletHome({ wallet, today }).sheet
    expect(sheet?.share).toEqual({
      label: 'Share',
      accessibility: 'Share as an image',
      title: 'My card cheat sheet',
      subtitle: sheet?.subtitle,
      footer: [
        "Rates from each bank's own terms, as of November 19, 2026.",
        'No affiliate links.',
      ],
      site: 'earnrate.dev',
      filename: 'earnrate-cheat-sheet-q4-2026.png',
    })
    const costco = sheet?.rows.find((r) => r.label === 'Costco')
    expect(costco).toMatchObject({ name: 'None of your cards', rate: '' })
    expect(sheet?.pass.label).toBe('Add to Apple Wallet')
    expect(sheet?.pass.note).toBe(
      "Pass expires at quarter's end. To make it, earnrate's server receives your cards, picks, activations, checkout names, memberships and today's date. It receives no amounts and keeps nothing.",
    )
  })

  test("the share picture's rows keep their conditions, never the wallet's own reminders", () => {
    const rows =
      walletHome({
        wallet: walletWith([
          'capital-one-quicksilverone',
          'chase-ink-business-preferred',
          'bilt-palladium',
        ]),
        today,
      }).sheet?.rows ?? []
    const row = (label: string) => rows.find((r) => r.label === label)
    expect(row('Costco')?.condition).toBe('Visa only in-store.')
    expect(row('Hotels')?.condition).toBe(
      'Only for hotels booked through Capital One Travel.',
    )
    expect(row('Flights & travel')?.note).toMatch(/anniversary/)
    expect(row('Flights & travel')?.condition).toBeNull()
    expect(row('Groceries')?.condition).toBeNull()
  })

  test('point values that change a row are said, once, to be left off the pass', () => {
    const cards = [
      { id: 'amex-gold' },
      { id: 'amex-platinum' },
      { id: 'chase-freedom-flex' },
      { id: 'chase-sapphire-reserve' },
    ]
    const at = (valuations: Record<string, number>) =>
      walletHome({ wallet: { version: 1, valuations, cards }, today }).sheet
        ?.pass.values
    expect(at({ MR: 1.7 })).toBe(
      "The pass uses earnrate's default point values, so results may differ.",
    )
    expect(at({})).toBeNull()
    expect(at({ MR: 1 })).toBeNull()
    const wallet = { version: 1, valuations: { MR: 1.7 }, cards }
    expect(JSON.stringify(walletPass({ wallet, today })?.fields)).not.toMatch(
      /valuations|1\.7/,
    )
  })

  test("answers and wallet screens mark a saved point value as the person's own, as the site does", () => {
    const wallet = {
      version: 1,
      valuations: { MR: 1.7 },
      cards: [{ id: 'amex-gold' }, { id: 'citi-double-cash' }],
    }
    const lines = (scope: 'yours' | 'every') =>
      answer({ query: 'whole foods', wallet, today, scope }).assumes
    for (const scope of ['yours', 'every'] as const)
      expect(lines(scope), scope).toContainEqual(
        expect.stringMatching(
          /^Points count at 1\.7¢ for Amex Membership Rewards \(your saved value\)/,
        ),
      )
    expect(walletWorth({ wallet, today })?.assumes).toContain(
      'Points count at 1.7¢ for Amex Membership Rewards (your saved value).',
    )
  })

  test("Add to Apple Wallet sends exactly the site form's fields", () => {
    const wallet = walletWith(['amex-gold', 'chase-freedom-flex'])
    const pass = walletPass({ wallet, today })
    const site = passForm(WalletSchema.parse(wallet), today)
    expect(pass?.url).toBe('https://pass.earnrate.dev/')
    expect(pass?.fields).toEqual([
      { name: 'wallet', value: site.wallet },
      { name: 'date', value: today },
    ])
    const sent = JSON.parse(pass?.fields[0]?.value ?? '{}') as {
      cards: Record<string, unknown>[]
    }
    expect(Object.keys(sent).sort()).toEqual(['cards', 'memberships'])
    for (const card of sent.cards)
      expect(
        Object.keys(card).every((k) =>
          ['id', 'checkout_label', 'chosen', 'activated'].includes(k),
        ),
      ).toBe(true)
    expect(walletPass({ today })).toBeNull()
  })
})

describe('a rotating or promotional rate says when it ends', () => {
  test('on the pick, in the ranking and out loud', () => {
    const flex = {
      cards: [
        { id: 'chase-freedom-flex', activated: ['q4-2026-grocery'] },
        { id: 'citi-double-cash' },
      ],
    }
    const yours = answer({ query: 'Groceries', wallet: flex, today })
    expect(yours.pick?.cardId).toBe('chase-freedom-flex')
    expect(yours.pick?.ends).toBe('This rate runs through Dec 31, 2026')
    expect(brief({ query: 'Groceries', wallet: flex, today }).spoken).toContain(
      'This rate runs through Dec 31, 2026.',
    )
    const other = answer({ query: 'Groceries', wallet: flex, today }).rows.find(
      (r) => r.card.id === 'citi-double-cash',
    )
    expect(other?.lines).not.toContainEqual(
      expect.stringContaining('runs through'),
    )
    const every = answer({ query: 'Groceries', today, all: true })
    expect(
      every.rows.find((r) => r.card.id === 'chase-freedom-flex')?.lines,
    ).toContain('This rate runs through Dec 31, 2026')
    expect(answer({ query: 'Whole Foods', today }).pick?.ends).toBeNull()
  })
})

describe('answers say why where the pick is', () => {
  test('Carnival onboard picks the onboard card with a cruise kind', () => {
    const a = answer({
      query: 'Carnival onboard',
      kind: 'travel.cruise',
      wallet: walletWith(['citi-double-cash', 'usbank-altitude-connect']),
      today,
    })
    expect(a.pick?.cardId).toBe('citi-double-cash')
  })

  test('a welcome bonus pick carries its reason, not the notes', () => {
    const id = 'chase-sapphire-preferred'
    const wallet = ok(
      editCard({
        wallet: walletWith([id, 'citi-double-cash']),
        id,
        edit: { opened: { date: '2026-11-01', tracking: true } },
        today,
      }),
    )
    const a = answer({ query: 'Walgreens', wallet, today })
    expect(a.pick?.cardId).toBe(id)
    expect(a.pick?.because).toMatch(/welcome bonus/)
    expect(a.callouts).not.toContain(a.pick?.because)
    expect(brief({ query: 'Walgreens', wallet, today })).toMatchObject({
      label: 'Use, for its welcome bonus',
      spoken: expect.stringMatching(
        /^Use Chase Sapphire Preferred at Walgreens for its welcome bonus\. It earns /,
      ) as unknown,
    })
    const plain = answer({
      query: 'Walgreens',
      wallet: walletWith([id]),
      today,
    })
    expect(plain.pick?.because).toBeNull()
  })

  test('no card that works is said once, in the pick’s place', () => {
    const wallet = walletWith(['amex-gold', 'citi-double-cash'])
    const a = answer({ query: 'Costco', wallet, today })
    expect(a.pick).toBeNull()
    expect(a.verdict).toBe('None of your cards work here.')
    expect(a.callouts.join(' ')).not.toMatch(/None of your cards/)
    expect(a.callouts[0]).toMatch(/only Visa/)
    expect(brief({ query: 'Costco', wallet, today }).spoken).toMatch(
      /^None of your cards work here\. Costco takes only Visa/,
    )
    expect(answer({ query: 'Whole Foods', wallet, today }).verdict).toBeNull()
  })

  test('a store that turns a card away says why, out loud and on the sheet', () => {
    const wallet = walletWith([
      'chase-sapphire-preferred',
      'citi-double-cash',
      'amex-gold',
    ])
    const said = brief({ query: 'Costco', wallet, today })
    expect(said.name).toBe('Chase Sapphire Preferred')
    expect(said.accepts).toBe('Costco takes only Visa in-store.')
    expect(said.spoken).toMatch(
      /\. Costco takes only Visa in-store\. Can't use: Citi Double Cash and Amex Gold\.$/,
    )
    expect(brief({ query: 'Whole Foods', wallet, today }).accepts).toBeNull()
    const rows = walletHome({ wallet, today }).sheet?.rows ?? []
    const costco = rows.find((r) => r.label === 'Costco')
    expect(costco?.note).toBe('Visa only in-store.')
    expect(costco).not.toHaveProperty('accepts')
    expect(rows.find((r) => r.label === 'Groceries')?.note ?? '').not.toMatch(
      /only in-store/,
    )
    const visa = walletHome({
      wallet: walletWith(['chase-sapphire-preferred']),
      today,
    })
    expect(visa.sheet?.rows.find((r) => r.label === 'Costco')?.note).toBeNull()
  })

  test('widget names drop the issuer unless one word would be left', () => {
    const ids = [
      'chase-sapphire-preferred',
      'chase-freedom-flex',
      'citi-double-cash',
      'capital-one-venture-x',
      'amex-gold',
      'discover-it-cash-back',
    ]
    const rowsOf = (cards: string[]) =>
      widgets({ wallet: walletWith(cards), today }).sheets[0]?.rows ?? []
    const named = new Map(
      ids.flatMap((id) => rowsOf([id])).map((r) => [r.name, r.short]),
    )
    expect(named.get('Discover it Cash Back')).toBe('Discover it Cash Back')
    expect(named.get('Chase Sapphire Preferred')).toBe('Sapphire Preferred')
    expect(named.get('Chase Freedom Flex')).toBe('Freedom Flex')
    expect(named.get('Citi Double Cash')).toBe('Double Cash')
    expect(named.get('Capital One Venture X Rewards')).toBe('Venture X')
    expect(named.get('Amex Gold')).toBe('Amex Gold')
    const rows = rowsOf(ids.slice(0, 1).concat(ids.slice(3, 5)))
    const gas = rows.find((r) => r.name === 'Chase Sapphire Preferred')
    expect(gas?.shortLine).toBe(
      `${gas?.label ?? ''} · Sapphire Preferred ${gas?.rate ?? ''}`,
    )
  })

  test('a widget name that ends in its rate says the rate once and keeps its issuer', () => {
    const rows =
      widgets({ wallet: walletWith(['sofi-unlimited-2']), today }).sheets[0]
        ?.rows ?? []
    const abroad = rows.find((r) => r.label === 'Abroad')
    expect(abroad).toMatchObject({
      rate: '2%',
      short: 'SoFi Unlimited 2%',
      line: 'Abroad · SoFi Unlimited 2%',
      shortLine: 'Abroad · SoFi Unlimited 2%',
    })
  })

  test('a renewal date is asked under the front card until the card has one', () => {
    const home = walletHome({ wallet: walletWith(['amex-gold']), today })
    expect(home.cards[0]).toMatchObject({
      note: null,
      ask: false,
      renewal: 'Add renewal date',
    })
    const none = walletHome({ wallet: walletWith(['citi-double-cash']), today })
    expect(none.cards[0]).toMatchObject({ note: null, renewal: null })

    const id = 'amex-hilton-honors-surpass'
    const spending = ok(
      editCard({
        wallet: walletWith([id]),
        id,
        edit: { milestoneSpent: 2000 },
        today,
      }),
    )
    expect(walletHome({ wallet: spending, today }).cards[0]).toMatchObject({
      note: 'Spend bonus: $2,000 of $15,000',
      renewal: 'Add renewal date',
    })
    const dated = ok(
      editCard({
        wallet: spending,
        id,
        edit: { anniversary: { month: 6, day: 1 } },
        today,
      }),
    )
    expect(walletHome({ wallet: dated, today }).cards[0]).toMatchObject({
      note: 'Spend bonus: $2,000 of $15,000',
      renewal: null,
    })
  })

  test("a tracked welcome bonus's account date is the fee date, so none is asked for", () => {
    const id = 'amex-gold'
    const tracked = ok(
      editCard({
        wallet: walletWith([id]),
        id,
        edit: { opened: { date: '2026-11-01', tracking: true } },
        today,
      }),
    )
    expect(walletHome({ wallet: tracked, today }).cards[0]).toMatchObject({
      note: 'Welcome bonus: $0 of $8,000 · 163 days left',
      renewal: null,
    })
    expect(
      cardSettings({ wallet: tracked, id, today }).anniversary,
    ).toMatchObject({
      label: 'Renewal date',
      month: 11,
      day: 1,
      clearable: false,
    })
  })

  test('correcting the opening day keeps the offer saved in My offer', () => {
    const id = 'barclays-jetblue-plus'
    const own = { by: '2027-03-01', spent: 0, points: 90_000, spend: 3000 }
    const added = WalletSchema.parse(walletWith([id]))
    const wallet = {
      ...added,
      cards: added.cards.map((c) => ({
        ...c,
        bonus: { opened: '2026-11-01', ...own },
      })),
    }
    const fixed = WalletSchema.parse(
      ok(
        editCard({
          wallet,
          id,
          edit: { opened: { date: '2026-11-02', tracking: true } },
          today,
        }),
      ),
    )
    expect(fixed.cards[0]?.bonus).toEqual({ opened: '2026-11-02', ...own })
  })

  test('correcting the opening day keeps an imported reward entry would refuse', () => {
    const id = 'amex-gold'
    const imported = { spent: 0, spend: 6000, points: 60_000, dollars: 100.125 }
    const added = WalletSchema.parse(walletWith([id]))
    const wallet = {
      ...added,
      cards: added.cards.map((c) => ({
        ...c,
        bonus: { opened: '2026-11-01', ...imported },
      })),
    }
    const fixed = WalletSchema.parse(
      ok(
        editCard({
          wallet,
          id,
          edit: { opened: { date: '2026-11-02', tracking: true } },
          today,
        }),
      ),
    )
    expect(fixed.cards[0]?.bonus).toMatchObject({
      opened: '2026-11-02',
      ...imported,
    })
  })

  test('a fee date set by hand over the account date clears back to it', () => {
    const id = 'chase-sapphire-preferred'
    const opened = ok(
      editCard({
        wallet: walletWith([id]),
        id,
        edit: { opened: { date: '2026-11-01', tracking: true } },
        today,
      }),
    )
    const set = ok(
      editCard({
        wallet: opened,
        id,
        edit: { anniversary: { month: 3, day: 14 } },
        today,
      }),
    )
    expect(cardSettings({ wallet: set, id, today }).anniversary).toMatchObject({
      month: 3,
      day: 14,
      clearable: true,
    })
    const cleared = ok(
      editCard({
        wallet: set,
        id,
        edit: { anniversary: { month: 0, day: 0 } },
        today,
      }),
    )
    expect(
      cardSettings({ wallet: cleared, id, today }).anniversary,
    ).toMatchObject({ month: 11, day: 1, clearable: false })
  })
})

describe('Apple Pay setup', () => {
  const link = 'https://www.icloud.com/shortcuts/abc123'

  test('with no shortcut link, only the steps by hand', () => {
    for (const ios of [26, 27]) {
      const text = applePayText(ios, '')
      expect(text.shortcut).toBeNull()
      expect(text.steps).toEqual(home({ ios }).applePay.steps)
    }
  })

  test("the app's own link is to the shortcut on iCloud, offered from iOS 27", () => {
    expect(home({ ios: 26 }).applePay.shortcut).toBeNull()
    expect(home({ ios: 27 }).applePay.shortcut?.link).toMatch(
      /^https:\/\/www\.icloud\.com\/shortcuts\/[0-9a-f]{32}$/,
    )
    expect(home({ ios: 27 }).applePay).toEqual(
      applePayText(27, home({ ios: 27 }).applePay.shortcut?.link),
    )
  })

  test('with a shortcut link, iOS 27 gets the button, what is left after it and the steps by hand under them', () => {
    const text = applePayText(27, link)
    expect(text.shortcut).toEqual({
      link,
      add: 'Add the shortcut',
      steps: [
        'In Shortcuts, tap Add Shortcut.',
        'Go back to Library and tap Automation.',
        'Turn on “When I tap a Wallet pass or payment card”.',
      ],
      twice:
        'Set this up by hand before? Delete that automation first, or each purchase is logged twice.',
      byHand: 'Or set it up by hand',
    })
    expect({ ...text, shortcut: null }).toEqual(applePayText(27, ''))
  })

  test('before the first logged purchase, the status waits for it rather than saying anything is broken', () => {
    for (const ios of [26, 27])
      expect(applePayText(ios, link).status.waiting).toBe(
        'Waiting for your first Apple Pay purchase. Set it up above, then pay with Apple Pay and check back here.',
      )
  })

  test('with a shortcut link, iOS 26 still gets only the steps by hand', () => {
    expect(applePayText(26, link)).toEqual(applePayText(26, ''))
  })

  test('a purchase logged on a card no longer saved names it by its short name, and an id the catalog lacks not at all', () => {
    expect(
      shortNames({ ids: ['chase-freedom-flex', 'retired-card-xyz'] }),
    ).toEqual({ 'chase-freedom-flex': 'Chase Freedom Flex' })
  })
})

describe('Card for here', () => {
  const places = [
    {
      name: 'Whole Foods Market',
      category: 'MKPOICategoryFoodMarket',
      meters: 120,
    },
    {
      name: "Rosa's Corner Market",
      category: 'MKPOICategoryFoodMarket',
      meters: 60,
    },
    { name: 'Central Park', category: 'MKPOICategoryPark', meters: 10 },
    { name: 'Little Shop', category: 'MKPOICategoryStore', meters: 30 },
  ]

  test('the Maps kind decides whether a name belongs to a cruise line', () => {
    const rows = nearby({
      places: [
        {
          name: 'Carnival Grill',
          category: 'MKPOICategoryRestaurant',
          meters: 10,
        },
        {
          name: 'Carnival Cruise Line Grill',
          category: 'MKPOICategoryRestaurant',
          meters: 20,
        },
        { name: 'Viking', category: 'MKPOICategoryFoodMarket', meters: 30 },
        {
          name: 'Royal Caribbean Cruise Terminal',
          category: 'MKPOICategoryStore',
          meters: 40,
        },
        { name: 'Carnival', category: 'MKPOICategoryMarina', meters: 50 },
      ],
      today,
    }).rows
    expect(rows.map(({ query, kind }) => [query, kind])).toEqual([
      ['Carnival Grill', 'dining'],
      ['Carnival Cruise Line Grill', 'dining'],
      ['Viking', 'grocery.supermarket'],
      ['Royal Caribbean', null],
      ['Carnival Cruise Line', null],
    ])
    const opened = answer({
      query: 'Viking',
      kind: 'grocery.supermarket',
      kindFrom: 'apple',
      whole: true,
      today,
    })
    expect(opened.kinds?.lead).toBeDefined()
    expect(
      nudgeStores({
        places: [
          { name: 'Viking', category: 'MKPOICategoryFoodMarket', meters: 30 },
        ],
      }).everyday,
    ).toMatchObject([{ query: 'Viking', kind: 'grocery.supermarket' }])
  })

  test.each([
    'MKPOICategoryStore',
    'MKPOICategoryLandmark',
    'MKPOICategoryAirport',
  ])(
    'an unmapped Maps kind (%s) leaves a cruise name recognizable',
    (appleKind) => {
      const opened = answer({
        query: 'Royal Caribbean Cruise Terminal',
        appleKind,
        whole: true,
        today,
      })
      expect(opened.title).toBe('Royal Caribbean')
      expect(opened.kinds).toBeNull()
    },
  )

  test('places come nearest first: by name, by Apple kind, or asking', () => {
    const rows = nearby({ places, today }).rows
    expect(rows.map((r) => r.title)).toEqual([
      'Little Shop',
      "Rosa's Corner Market",
      'Whole Foods Market',
    ])
    expect(rows[0]).toMatchObject({
      subtitle: 'Pick what kind of place',
      distance: '100\u00a0ft',
      query: 'Little Shop',
      kind: null,
      card: null,
    })
    expect(rows[1]).toMatchObject({
      subtitle: 'Probably a supermarket',
      query: "Rosa's Corner Market",
      kind: 'grocery.supermarket',
    })
    expect(rows[2]).toMatchObject({
      subtitle: null,
      distance: '390\u00a0ft',
      query: 'Whole Foods Market',
      kind: null,
    })
  })

  test("Apple's food markets are probably supermarkets, and a chip says convenience store", () => {
    const rows = nearby({
      places: [
        {
          name: 'Lakeside Stop',
          category: 'MKPOICategoryFoodMarket',
          meters: 40,
        },
        {
          name: 'Lakeside Stop',
          category: 'MKPOICategoryFoodMarket',
          meters: 40,
          picked: 'convenience_store',
        },
      ],
      today,
    }).rows
    expect(rows.map((r) => [r.subtitle, r.kind, r.kindFrom])).toEqual([
      ['Probably a supermarket', 'grocery.supermarket', 'apple'],
      ['You said this is a convenience store', 'convenience_store', 'picked'],
    ])
    const kinds = answer({
      query: 'Lakeside Stop',
      kind: 'grocery.supermarket',
    }).kinds
    const quick = kinds?.quick.map((k) => k.label) ?? []
    expect(quick.slice(0, 2)).toEqual(['Supermarket', 'Convenience store'])
    expect(kinds?.more.map((k) => k.key)).not.toContain('convenience_store')
    expect(
      answer({
        query: 'Lakeside Stop',
        kind: 'convenience_store',
        kindFrom: 'picked',
      }).kinds?.lead,
    ).toBe('You said this is a convenience store.')
  })

  test('a place Apple puts under another kind is that part of the store', () => {
    const [gas] = nearby({
      places: [
        {
          name: 'Costco Gasoline',
          category: 'MKPOICategoryGasStation',
          meters: 900,
        },
      ],
      today,
    }).rows
    expect(gas?.distance).toBe('0.6\u00a0mi')
    expect(gas?.subtitle).toBeNull()
    expect(
      answer({ query: gas?.query ?? '', today }).footer.join(' '),
    ).toContain('gas')
  })

  test('generated gas station names match the catalog casing', () => {
    const { rows } = nearby({
      places: ['Kroger', 'Costco Gasoline'].map((name, index) => ({
        name,
        category: 'MKPOICategoryGasStation',
        meters: 100 + index,
      })),
      today,
    })
    expect(rows.map((row) => row.query)).toEqual(['Kroger Gas', 'Costco Gas'])
  })

  test("a store's other places are that store, with no part of it guessed", () => {
    const rows = nearby({
      places: [
        {
          name: 'Whole Foods Market Parking',
          category: 'MKPOICategoryParking',
          meters: 40,
        },
        {
          name: 'Whole Foods Market',
          category: 'MKPOICategoryFoodMarket',
          meters: 90,
        },
        {
          name: 'Costco Pharmacy',
          category: 'MKPOICategoryPharmacy',
          meters: 100,
        },
        {
          name: 'Costco Wholesale',
          category: 'MKPOICategoryStore',
          meters: 120,
        },
      ],
      today,
    }).rows
    expect(rows.map((r) => [r.title, r.subtitle, r.distance])).toEqual([
      ['Whole Foods Market', null, '130\u00a0ft'],
      ['Costco', null, '330\u00a0ft'],
    ])
    expect(rows.every((r) => r.kind === null)).toBe(true)
  })

  test('with cards saved, each place shows the pick its answer opens with', () => {
    const wallet = walletWith(['amex-gold', 'citi-double-cash'])
    const rows = nearby({ places, wallet, today }).rows
    for (const row of rows.filter((r) => r.card !== null)) {
      const opened = answer({
        query: row.query,
        kind: row.kind,
        whole: true,
        wallet,
        today,
      })
      expect(row.card?.name).toBe(opened.pick?.name)
      expect(opened.title).toBe(row.title)
    }
    expect(rows[1]?.card).toMatchObject({ name: 'Amex Gold', rate: '4%' })
    expect(rows[0]?.card).toBeNull()
  })

  test('a store none of the saved cards work at says why in place of a card', () => {
    const near = (ids: string[]) =>
      nearby({
        places: [
          {
            name: 'Costco Wholesale',
            category: 'MKPOICategoryStore',
            meters: 40,
          },
        ],
        wallet: walletWith(ids),
        today,
      }).rows[0]
    const none = near(['amex-gold', 'citi-double-cash'])
    expect(none?.card).toBeNull()
    expect(none?.note).toBe(
      'None of your cards work here. Costco takes only Visa in-store.',
    )
    const visa = near(['chase-sapphire-preferred'])
    expect(visa?.card?.name).toBe('Chase Sapphire Preferred')
    expect(visa?.note).toBeNull()
  })

  test("a place's name is never read for an amount", () => {
    const opened = answer({ query: 'Pier 39', whole: true, today })
    expect(opened.title).toBe('“Pier 39”')
    expect(opened.subtitle).toBeNull()
  })

  test('Apple Maps is asked for dining kinds apart from the rest, and stores', () => {
    const [rest = [], dining = []] = home().here.searches
    expect(rest).toContain('MKPOICategoryFoodMarket')
    expect(rest).toContain('MKPOICategoryGasStation')
    expect(rest).toContain('MKPOICategoryStore')
    expect(rest).not.toContain('MKPOICategoryRestaurant')
    expect(dining).toEqual(
      expect.arrayContaining(['MKPOICategoryRestaurant', 'MKPOICategoryCafe']),
    )
    expect([...rest, ...dining]).not.toContain('MKPOICategoryPark')
    expect([...rest, ...dining]).not.toContain('MKPOICategoryMarina')
  })

  test("a store's places make one row, at the nearest, by the store's name", () => {
    const rows = nearby({
      places: [
        {
          name: 'Costco Wholesale',
          category: 'MKPOICategoryStore',
          meters: 45,
        },
        {
          name: 'Costco Food Court',
          category: 'MKPOICategoryRestaurant',
          meters: 40,
        },
        { name: 'Costco Garage', category: 'MKPOICategoryParking', meters: 60 },
        {
          name: 'Costco Gasoline',
          category: 'MKPOICategoryGasStation',
          meters: 200,
        },
      ],
      today,
    }).rows
    expect(rows.map((r) => [r.title, r.distance])).toEqual([
      ['Costco', '130\u00a0ft'],
      ['Costco Gas', '0.1\u00a0mi'],
    ])
    expect(
      answer({ query: rows[1]?.query ?? '', today }).footer.join(' '),
    ).toContain('gas')
  })

  test('a few places of each kind at most, so the list stays varied', () => {
    const many = (label: string, kind: string, from: number) =>
      Array.from({ length: 12 }, (_, i) => ({
        name: `${label} ${String.fromCharCode(65 + i)}q`,
        category: kind,
        meters: from + i,
      }))
    const rows = nearby({
      places: [
        ...many('Trainer', 'MKPOICategoryFitnessCenter', 10),
        ...many('Diner', 'MKPOICategoryRestaurant', 30),
        ...many('Cafe', 'MKPOICategoryCafe', 50),
        ...many('Lounge', 'MKPOICategoryNightlife', 70),
        { name: 'Starbucks', category: 'MKPOICategoryCafe', meters: 100 },
        { name: 'Shell', category: 'MKPOICategoryGasStation', meters: 250 },
        { name: 'Walgreens', category: 'MKPOICategoryPharmacy', meters: 260 },
      ],
      today,
    }).rows
    const count = (kind: string) => rows.filter((r) => r.kind === kind).length
    expect(count('fitness')).toBe(3)
    expect(count('dining')).toBe(3)
    expect(count('dining.fast_food')).toBe(3)
    expect(rows.find((r) => r.kind === 'fitness')?.subtitle).toBe('Gym')
    expect(rows.filter((r) => r.kind?.startsWith('dining'))).toHaveLength(6)
    expect(rows.map((r) => r.title).slice(-3)).toEqual([
      'Starbucks',
      'Shell',
      'Walgreens',
    ])
  })

  test('a row names the place it came from, the nearest of a store’s', () => {
    const rows = nearby({
      places: [
        { name: 'Costco', category: 'MKPOICategoryStore', meters: 300 },
        { name: 'Costco', category: 'MKPOICategoryStore', meters: 40 },
        { name: 'Shell', category: 'MKPOICategoryGasStation', meters: 90 },
      ],
      today,
    }).rows
    expect(rows.map((r) => [r.title, r.place])).toEqual([
      ['Costco', 1],
      ['Shell', 2],
    ])
  })
})

describe('store nudges', () => {
  const gold = () => walletWith(['amex-gold', 'citi-double-cash'])

  test('a store where a card beats the everyday card by a point nudges', () => {
    expect(arrival({ query: 'Whole Foods', wallet: gold(), today })).toEqual({
      title: 'Whole Foods Market',
      body: 'Use Amex Gold: 4% back, 4x at supermarkets.',
      card: 'Amex Gold',
      merchantId: 'whole-foods',
      cardId: 'amex-gold',
    })
    expect(
      arrival({
        query: 'Shell',
        wallet: walletWith(['amex-blue-cash-preferred', 'citi-double-cash']),
        today,
      })?.body,
    ).toBe('Use Blue Cash Preferred: 3% back at gas stations.')
    expect(
      arrival({
        query: "Rosa's Corner Market",
        kind: 'grocery.supermarket',
        wallet: gold(),
        today,
      }),
    ).toEqual({
      title: "Rosa's Corner Market",
      body: 'Use Amex Gold: 4% back, 4x at supermarkets.',
      card: 'Amex Gold',

      cardId: 'amex-gold',
    })
  })

  test('Costco stays quiet when the everyday card works there and is best', () => {
    const visa = walletWith(['wells-fargo-active-cash', 'amex-gold'])
    expect(arrival({ query: 'Costco', wallet: visa, today })).toBeNull()
    expect(
      arrival({
        query: 'Costco',
        wallet: walletWith(['citi-double-cash', 'chase-sapphire-preferred']),
        today,
      })?.body,
    ).toBe('Use Sapphire Preferred. Costco takes only Visa in-store.')
  })

  test('a store where the everyday card is already best stays quiet', () => {
    expect(arrival({ query: 'Target', wallet: gold(), today })).toBeNull()
    expect(
      arrival({
        query: 'Whole Foods',
        wallet: walletWith(['citi-double-cash']),
        today,
      }),
    ).toBeNull()
    expect(
      arrival({ query: 'Joes Bait Shop', wallet: gold(), today }),
    ).toBeNull()
  })

  test('a store that turns a saved card away nudges with why', () => {
    expect(
      arrival({
        query: 'Costco',
        wallet: walletWith([
          'chase-sapphire-preferred',
          'citi-double-cash',
          'amex-gold',
        ]),
        today,
      }),
    ).toEqual({
      title: 'Costco',
      body: 'Use Sapphire Preferred. Costco takes only Visa in-store.',
      card: 'Sapphire Preferred',
      merchantId: 'costco',
      cardId: 'chase-sapphire-preferred',
    })
    expect(arrival({ query: 'Costco', wallet: gold(), today })?.body).toBe(
      'None of your cards work here. Costco takes only Visa in-store.',
    )
  })

  test('a welcome bonus card being worked toward nudges', () => {
    const id = 'chase-sapphire-preferred'
    const wallet = ok(
      editCard({
        wallet: walletWith([id, 'citi-double-cash']),
        id,
        edit: { opened: { date: '2026-11-01', tracking: true } },
        today,
      }),
    )
    expect(arrival({ query: 'Walgreens', wallet, today })?.body).toMatch(
      /^Use Sapphire Preferred for its welcome bonus: /,
    )
  })

  test('no saved cards, no nudges', () => {
    expect(arrival({ query: 'Whole Foods', today })).toBeNull()
    expect(
      arrival({ query: 'Costco', wallet: walletWith([]), today }),
    ).toBeNull()
    expect(
      arrivals({ places: [{ id: 'a', query: 'Costco' }], today }).periods,
    ).toEqual([])
  })

  test('nudges are worked out ahead for this quarter and the next', () => {
    const { periods } = arrivals({
      places: [
        { id: 'a', query: 'Whole Foods' },
        { id: 'b', query: 'Target' },
      ],
      wallet: gold(),
      today,
    })
    expect(periods.map((p) => [p.from, p.until])).toEqual([
      ['2026-11-19', '2026-12-31'],
      ['2027-01-01', '2027-03-31'],
    ])
    expect(periods[0]?.nudges).toEqual({
      a: arrival({ query: 'Whole Foods', wallet: gold(), today }),
      b: null,
    })
    expect(periods[0]?.quiet).toEqual({
      b: 'Your usual card is the best here.',
    })
  })

  test('adding stores near you offers everyday kinds first, then stores by name', () => {
    const found = nudgeStores({
      places: [
        { name: 'Costco', category: 'MKPOICategoryStore', meters: 900 },
        { name: 'Shell', category: 'MKPOICategoryGasStation', meters: 300 },
        {
          name: "Rosa's Corner Market",
          category: 'MKPOICategoryFoodMarket',
          meters: 200,
        },
        { name: 'Target', category: 'MKPOICategoryStore', meters: 500 },
        { name: 'Little Shop', category: 'MKPOICategoryStore', meters: 30 },
        {
          name: 'Chez Panisse',
          category: 'MKPOICategoryRestaurant',
          meters: 20,
        },
        { name: 'Shell', category: 'MKPOICategoryGasStation', meters: 1300 },
        { name: 'United Airlines', category: null, meters: 400 },
      ],
    })
    expect(found.everyday.map((r) => [r.title, r.subtitle, r.place])).toEqual([
      ['Shell', 'Gas station', 1],
      ['Costco', 'Warehouse club', 0],
      ['Shell', 'Gas station', 6],
      ["Rosa's Corner Market", 'Supermarket', 2],
    ])
    expect(found.other.map((r) => r.title)).toEqual(['Target'])
  })

  test('places known only by their kind can’t crowd out the stores', () => {
    const markets = Array.from({ length: 12 }, (_, i) => ({
      name: `Corner Market ${String.fromCharCode(65 + i)}q`,
      category: 'MKPOICategoryFoodMarket',
      meters: 10 + i,
    }))
    const { everyday } = nudgeStores({
      places: [
        ...markets,
        { name: 'Safeway', category: 'MKPOICategoryFoodMarket', meters: 900 },
      ],
    })
    expect(everyday[0]?.title).toBe('Safeway')
    expect(everyday).toHaveLength(9)
  })

  test('the setting’s words, the most stores and the searches', () => {
    const { nudges } = home()
    expect(nudges.max).toBe(19)
    expect(nudges.full).toContain('19')
    expect(nudges.searches.at(-1)).toEqual(['MKPOICategoryStore'])
    expect(nudges.searches[0]).toEqual(
      expect.arrayContaining([
        'MKPOICategoryFoodMarket',
        'MKPOICategoryGasStation',
        'MKPOICategoryPharmacy',
      ]),
    )
    expect(nudges.searches[0]).not.toContain('MKPOICategoryRestaurant')
    expect(nudges.toggle).toBe('Store alerts')
    expect(nudges.auto).toEqual({
      radius: 1000,
      every: 120,
      moved: 500,
      visit: 150,
    })
    expect(nudges.autoFooter).toContain('stopped somewhere')
    expect(nudges.footer).toContain('no searches in the background')
    for (const words of [nudges.footer, nudges.autoFooter])
      expect(words).toContain('Apple Maps')
    expect(nudges.explainer.on).toBe('Turn on store alerts')
    expect(nudges.explainer.quiet).toContain('3 times a day')
    expect(nudges.explainer.pickedPrivacy).toContain('no searches')
    expect(nudges.explainer.pickedPrivacy).not.toContain('Apple Maps finds')
  })

  test('nudges that a refused permission stops say they are not watching, in one line', () => {
    const { denied } = home().nudges
    for (const line of [
      denied.location,
      denied.whileUsing,
      denied.notificationsOff,
      denied.bothOff,
    ]) {
      expect(line).toMatch(/^Not watching: /)
      expect(line.split('. ')).toHaveLength(1)
    }
    expect(denied.unasked).toBe('Store alerts need location set to Always.')
    expect(denied.open).toBe('Open Settings')
  })
})

describe('automatic store nudges', () => {
  const gold = () => walletWith(['amex-gold', 'citi-double-cash'])
  const targetsFor = (ids: string[]) =>
    nudgeTargets({ wallet: walletWith(ids), today })
  const dining = [
    'MKPOICategoryRestaurant',
    'MKPOICategoryCafe',
    'MKPOICategoryNightlife',
  ]

  test('a card that pays more at supermarkets watches supermarkets, not dining', () => {
    const t = targetsFor(['amex-gold', 'citi-double-cash'])
    expect(t.kinds).toEqual(['MKPOICategoryFoodMarket'])
    for (const kind of dining) expect(t.kinds).not.toContain(kind)
    expect(t.periods[0]?.kinds).toEqual({
      'grocery.supermarket': 'Use Amex Gold: 4% back, 4x at supermarkets.',
    })
    expect(t.watching).toBe('Watching supermarkets and Costco near you.')
  })

  test('a kind of place says what a picked place of that kind says', () => {
    const t = targetsFor(['amex-gold', 'citi-double-cash'])
    expect(t.periods[0]?.kinds['grocery.supermarket']).toBe(
      arrival({
        query: "Rosa's Corner Market",
        kind: 'grocery.supermarket',
        wallet: gold(),
        today,
      })?.body,
    )
  })

  test('Costco is searched for by name only when a saved card is turned away there', () => {
    const visaless = targetsFor(['amex-gold', 'citi-double-cash'])
    expect(visaless.search).toBe('Costco')
    expect(visaless.periods[0]?.stores.costco).toEqual({
      title: 'Costco',
      body: 'None of your cards work here. Costco takes only Visa in-store.',
      merchantId: 'costco',
    })
    const doubleCash = targetsFor(['citi-double-cash'])
    expect(doubleCash.kinds).toEqual([])
    expect(doubleCash.search).toBe('Costco')
    expect(doubleCash.watching).toBe('Watching Costco near you.')
    const visa = targetsFor([
      'chase-sapphire-preferred',
      'chase-freedom-unlimited',
    ])
    expect(visa.search).toBeNull()
    expect(visa.periods[0]?.stores.costco).toBeUndefined()
  })

  test('EV chargers stay out, like restaurants', () => {
    const t = targetsFor(['chase-sapphire-preferred', 'citi-double-cash'])
    expect(t.kinds).not.toContain('MKPOICategoryEVCharger')
    expect(t.watching).not.toMatch(/EV/)
  })

  test('a charger is never watched, whatever Apple files it under or names it', () => {
    const targets = targetsFor([
      'amex-gold',
      'chase-sapphire-preferred',
      'citi-double-cash',
    ])
    expect(targets.kinds).toContain('MKPOICategoryGasStation')
    const { rows } = nudgeWatch({
      targets,
      places: [
        { name: 'EVgo', category: 'MKPOICategoryEVCharger', meters: 15 },
        {
          name: 'EV Charging Station',
          category: 'MKPOICategoryGasStation',
          meters: 20,
        },
        {
          name: 'Tesla Destination Charger',
          category: 'MKPOICategoryGasStation',
          meters: 25,
        },
        {
          name: 'Whole Foods Market EV Charging',
          category: 'MKPOICategoryEVCharger',
          meters: 30,
        },
        {
          name: 'Whole Foods Market',
          category: 'MKPOICategoryFoodMarket',
          meters: 40,
        },
        { name: 'Shell', category: 'MKPOICategoryGasStation', meters: 300 },
        {
          name: "Eve's Fuel Stop",
          category: 'MKPOICategoryGasStation',
          meters: 350,
        },
      ],
    })
    expect(rows.map((r) => [r.title, r.place])).toEqual([
      ['Whole Foods Market', 4],
      ['Shell', 5],
      ["Eve's Fuel Stop", 6],
    ])
  })

  test('a charger picked in Add stores near me is still offered', () => {
    const { other } = nudgeStores({
      places: [
        { name: 'EVgo', category: 'MKPOICategoryEVCharger', meters: 15 },
      ],
    })
    expect(other.map((r) => r.title)).toEqual(['EVgo'])
  })

  test('nothing to watch when the usual card is the best at every kind', () => {
    const { shoppingKinds, ...targets } = targetsFor([
      'wells-fargo-active-cash',
    ])
    expect(targets).toEqual({
      kinds: [],
      search: null,
      credits: [],
      watching: null,
      periods: [],
      picks: [],
    })
    expect(shoppingKinds).toEqual(
      expect.arrayContaining([
        'MKPOICategoryRestaurant',
        'MKPOICategoryCafe',
        'MKPOICategoryNightlife',
        'MKPOICategoryFoodMarket',
      ]),
    )
    expect(nudgeTargets({ today }).watching).toBeNull()
  })

  test('a supermarket the card doesn’t pay as one stays out', () => {
    const t = targetsFor(['amex-gold', 'citi-double-cash'])
    expect(t.periods[0]?.stores['whole-foods']).toEqual({
      title: 'Whole Foods Market',
      body: 'Use Amex Gold: 4% back, 4x at supermarkets.',
      card: 'Amex Gold',
      merchantId: 'whole-foods',
      cardId: 'amex-gold',
    })
    expect(t.periods[0]?.stores.walmart).toBeUndefined()
  })

  test('the places to watch are those that would nudge, stores by name first', () => {
    const targets = targetsFor([
      'amex-gold',
      'chase-sapphire-preferred',
      'citi-double-cash',
    ])
    const { rows } = nudgeWatch({
      targets,
      places: [
        {
          name: 'Whole Foods Market',
          category: 'MKPOICategoryFoodMarket',
          meters: 200,
        },
        {
          name: 'Costco Wholesale',
          category: 'MKPOICategoryStore',
          meters: 600,
        },
        {
          name: "Rosa's Corner Market",
          category: 'MKPOICategoryFoodMarket',
          meters: 100,
        },
        {
          name: 'Walmart Supercenter',
          category: 'MKPOICategoryFoodMarket',
          meters: 300,
        },
        {
          name: 'Chez Panisse',
          category: 'MKPOICategoryRestaurant',
          meters: 20,
        },
        { name: 'Shell', category: 'MKPOICategoryGasStation', meters: 50 },
        {
          name: 'Whole Foods Market',
          category: 'MKPOICategoryFoodMarket',
          meters: 700,
        },
        {
          name: 'Whole Foods Market',
          category: 'MKPOICategoryFoodMarket',
          meters: 900,
        },
        {
          name: 'Zzyx Fresh Market',
          category: 'MKPOICategoryFoodMarket',
          meters: 150,
        },
        {
          name: 'Qorvo Corner Market',
          category: 'MKPOICategoryFoodMarket',
          meters: 160,
        },
      ],
    })
    expect(rows.map((r) => [r.title, r.place, r.kind])).toEqual([
      ['Shell', 5, null],
      ['Whole Foods Market', 0, null],
      ['Costco', 1, null],
      ['Whole Foods Market', 6, null],
    ])
    expect(rows[1]?.nudges[0]).toEqual({
      title: 'Whole Foods Market',
      body: 'Use Amex Gold: 4% back, 4x at supermarkets.',
      card: 'Amex Gold',
      merchantId: 'whole-foods',
      cardId: 'amex-gold',
    })
    expect(rows[2]?.nudges[0]?.body).toBe(
      'Use Sapphire Preferred. Costco takes only Visa in-store.',
    )
  })

  test('the privacy page states automatic nudges’ limits', async () => {
    const { nudges } = home()
    const page = (await readFile('site/privacy.html', 'utf8')).replace(
      /\s+/g,
      ' ',
    )
    expect(page).toContain(
      `at most every ${String(nudges.auto.every / 60)} minutes`,
    )
    expect(page).toContain(
      `about ${String(nudges.auto.moved)} meters from where it last looked`,
    )
    expect(page).toContain(`within ${String(nudges.auto.visit)} meters`)
    expect(nudges.auto.radius).toBe(1000)
    expect(page).toContain('within about a kilometer')
    expect(page).toContain('at most 3 alerts a day')
    expect(page).toContain('makes no searches in the background')
  })

  test('nothing is watched with nothing to watch for', () => {
    const { rows } = nudgeWatch({
      targets: targetsFor(['wells-fargo-active-cash']),
      places: [
        {
          name: 'Whole Foods Market',
          category: 'MKPOICategoryFoodMarket',
          meters: 200,
        },
      ],
    })
    expect(rows).toEqual([])
  })
})

describe('places earnrate doesn’t know by name', () => {
  const store = (name: string, meters = 10, picked?: string) => ({
    name,
    category: 'MKPOICategoryStore',
    meters,
    ...(picked === undefined ? {} : { picked }),
  })
  const rowFor = (place: ReturnType<typeof store>) =>
    nearby({ places: [place], today }).rows[0]
  const pharmacies = () =>
    walletWith(['chase-freedom-unlimited', 'citi-double-cash'])

  test('a kind the person picked answers as that kind and says so', () => {
    const row = rowFor(store('RWT Collective', 10, 'toy_store'))
    expect(row).toMatchObject({
      title: 'RWT Collective',
      subtitle: 'You said this is a toy and hobby store',
      kind: 'toy_store',
      kindFrom: 'picked',
    })
    const opened = answer({
      query: row?.query ?? '',
      kind: row?.kind ?? null,
      kindFrom: row?.kindFrom ?? null,
      whole: true,
      wallet: walletWith(['amex-gold', 'citi-double-cash']),
      today,
    })
    expect(opened.title).toBe('RWT Collective')
    expect(opened.kinds).toMatchObject({
      lead: 'You said this is a toy and hobby store.',
      confirm: null,
      prompt: 'What kind of place is “RWT Collective”?',
    })
    expect(opened.kind).toBe('toy_store')
  })

  test('a word naming another kind of place, picked or guessed as a kind, answers as that kind and says so', () => {
    const wallet = walletWith(['amex-gold', 'citi-double-cash'])
    const opened = (kindFrom: 'picked' | 'guess') =>
      answer({
        query: 'Cafe',
        kind: 'grocery.supermarket',
        kindFrom,
        whole: true,
        wallet,
        today,
      })
    const picked = opened('picked')
    expect(picked.title).toBe('Cafe')
    expect(picked.scopeChip?.category).toBe('grocery.supermarket')
    expect(picked.pick?.cardId).toBe('amex-gold')
    expect(picked.kinds).toMatchObject({
      lead: 'You said this is a supermarket.',
      confirm: null,
    })
    const guessed = opened('guess')
    expect(guessed.kinds).toMatchObject({
      lead: 'Guessed from the name: a supermarket.',
      confirm: 'That’s right',
    })
    expect(guessed.callouts[0]).toBe('Check your statement to confirm.')
    const same = answer({
      query: 'Cafe',
      kind: 'dining.fast_food|Coffee shop',
      kindFrom: 'picked',
      whole: true,
      wallet,
      today,
    })
    expect(same.kinds).toBeNull()
  })

  test('a pick comes before Apple’s kind and a guess, never before a store’s name', () => {
    const [market, pizza, costco] = nearby({
      places: [
        {
          name: 'Bay Wine Market',
          category: 'MKPOICategoryFoodMarket',
          meters: 10,
          picked: 'liquor_store',
        },
        store('Corner Pizza', 20, 'dining.fast_food|Coffee shop'),
        store('Costco Wholesale', 30, 'toy_store'),
      ],
      today,
    }).rows
    expect(market).toMatchObject({
      kind: 'liquor_store',
      kindFrom: 'picked',
      subtitle: 'You said this is a liquor store',
    })
    expect(pizza).toMatchObject({
      kind: 'dining.fast_food|Coffee shop',
      subtitle: 'You said this is a coffee shop',
    })
    expect(costco).toMatchObject({ title: 'Costco', kind: null })
  })

  test('a store Apple files under no kind is guessed from its name', () => {
    const guessed = (name: string) => {
      const row = rowFor(store(name))
      return [row?.kind, row?.kindFrom, row?.subtitle]
    }
    expect(guessed('Main Street Hardware')).toEqual([
      'home_improvement',
      'guess',
      'Guessed from the name: a home improvement store',
    ])
    expect(guessed('Oak Pharmacy')).toEqual([
      'drugstore',
      'guess',
      'Guessed from the name: a drugstore',
    ])
    expect(guessed('Bay Wine & Spirits')[0]).toBe('liquor_store')
    expect(guessed('Paws Pet Supplies')[0]).toBe('pet_store')
    expect(guessed('Galaxy Comics & Cards')[0]).toBe('toy_store')
    expect(guessed('Cards and Games Unlimited')[0]).toBe('toy_store')
    expect(guessed('Taqueria El Sol')[0]).toBe('dining')
    expect(guessed('Fiesta Supermercado')[0]).toBe('grocery.supermarket')
    expect(guessed('Downtown Gas')[0]).toBe('gas')
    expect(guessed('Joe’s Café')[0]).toBe('dining.fast_food')
    expect(guessed("Joe's Bar & Grill")[0]).toBe('dining')
    expect(guessed('The Wine Bar')[0]).toBe('dining.bars')
    expect(guessed('Cafe & Grill')[0]).toBe('dining')
  })

  test('generic or mixed names aren’t guessed', () => {
    for (const name of [
      'RWT Collective',
      'Little Shop',
      'Main Street Market',
      'General Store',
      'Smith & Sons',
      'Gift Shop',
      'Bargain Outlet',
      'Gastown Antiques',
      'Fuel Cafe',
      'Pet Grooming Plus',
      'Nail Salon Deluxe',
      'Mini Golf Park',
    ])
      expect([name, rowFor(store(name))?.subtitle]).toEqual([
        name,
        'Pick what kind of place',
      ])
  })

  test('a name that says otherwise beats Apple’s food market, as a guess', () => {
    expect(
      rowFor({
        name: 'Val De Cole Wines & Spirits',
        category: 'MKPOICategoryFoodMarket',
        meters: 10,
      }),
    ).toMatchObject({
      kind: 'liquor_store',
      kindFrom: 'guess',
      subtitle: 'Guessed from the name: a liquor store',
    })
    expect(
      rowFor({
        name: 'Oak Pharmacy',
        category: 'MKPOICategoryFoodMarket',
        meters: 10,
      }),
    ).toMatchObject({ kind: 'drugstore', kindFrom: 'guess' })
  })

  test('only a store Apple files under no kind is guessed', () => {
    expect(
      rowFor({
        name: 'Rosa’s Pizza Market',
        category: 'MKPOICategoryFoodMarket',
        meters: 10,
      }),
    ).toMatchObject({ kind: 'grocery.supermarket', kindFrom: 'apple' })
    expect(
      nearby({
        places: [
          { name: 'Pizza Park', category: 'MKPOICategoryPark', meters: 10 },
        ],
        today,
      }).rows,
    ).toEqual([])
  })

  test('a guessed answer says so, with low confidence and a way to keep or change it', () => {
    const row = rowFor(store('Oak Pharmacy'))
    const opened = (wallet?: unknown) =>
      answer({
        query: row?.query ?? '',
        kind: row?.kind ?? null,
        kindFrom: row?.kindFrom ?? null,
        whole: true,
        wallet,
        today,
      })
    for (const a of [opened(), opened(pharmacies())]) {
      expect(a.kinds).toMatchObject({
        lead: 'Guessed from the name: a drugstore.',
        confirm: 'That’s right',
      })
      expect(a.callouts[0]).toBe('Check your statement to confirm.')
      expect(a.callouts.join(' ')).not.toContain("so it's treated")
      expect(a.kinds?.quick.some((k) => k.key === 'drugstore')).toBe(true)
    }
    expect(opened(pharmacies()).pick?.name).toBe('Chase Freedom Unlimited')
  })

  test('a corrected or kept guess becomes a pick', () => {
    const guess = rowFor(store('Oak Pharmacy'))
    expect(guess?.kindFrom).toBe('guess')
    const kept = rowFor(store('Oak Pharmacy', 10, 'drugstore'))
    expect(kept).toMatchObject({
      kind: 'drugstore',
      kindFrom: 'picked',
      subtitle: 'You said this is a drugstore',
    })
    const changed = rowFor(store('Oak Pharmacy', 10, 'cosmetics'))
    expect(changed).toMatchObject({ kind: 'cosmetics', kindFrom: 'picked' })
    expect(
      answer({
        query: 'Oak Pharmacy',
        kind: 'cosmetics',
        kindFrom: 'picked',
        whole: true,
        today,
      }).kinds?.lead,
    ).toBe('You said this is a cosmetics store.')
  })

  test('a guess never makes a nudge; a pick of a kind that nudges does', () => {
    const targets = nudgeTargets({ wallet: pharmacies(), today })
    expect(targets.kinds).toContain('MKPOICategoryPharmacy')
    expect(
      nudgeWatch({ targets, places: [store('Oak Pharmacy')] }).rows,
    ).toEqual([])
    expect(nudgeStores({ places: [store('Oak Pharmacy')] }).everyday).toEqual(
      [],
    )
    const { rows } = nudgeWatch({
      targets,
      places: [store('Oak Pharmacy', 10, 'drugstore')],
    })
    expect(rows.map((r) => [r.title, r.kind])).toEqual([
      ['Oak Pharmacy', 'drugstore'],
    ])
    expect(rows[0]?.nudges[0]?.body).toBe(
      arrival({
        query: 'Oak Pharmacy',
        kind: 'drugstore',
        wallet: pharmacies(),
        today,
      })?.body,
    )
    expect(
      nudgeStores({ places: [store('Oak Pharmacy', 10, 'drugstore')] })
        .everyday[0],
    ).toMatchObject({ kind: 'drugstore', subtitle: 'Drugstore' })
  })

  test('a food market known only by Apple’s kind is never watched', () => {
    const wallet = walletWith(['amex-gold', 'citi-double-cash'])
    const targets = nudgeTargets({ wallet, today })
    const market = (name: string, meters: number, picked?: string) => ({
      name,
      category: 'MKPOICategoryFoodMarket',
      meters,
      ...(picked === undefined ? {} : { picked }),
    })
    const places = [
      market('Val De Cole Wines & Spirits', 10),
      market('Corner Market', 20),
      market('Zzyx Fresh Market', 30, 'grocery.supermarket'),
      market('Safeway', 40),
    ]
    const { rows } = nudgeWatch({ targets, places })
    expect(rows.map((r) => [r.title, r.kind])).toEqual([
      ['Zzyx Fresh Market', 'grocery.supermarket'],
      ['Safeway', null],
    ])
    const corner = nearby({ places, wallet, today }).rows.find(
      (r) => r.title === 'Corner Market',
    )
    expect(corner).toMatchObject({
      subtitle: 'Probably a supermarket',
      kind: 'grocery.supermarket',
      kindFrom: 'apple',
    })
    expect(corner?.card?.name).toBe('Amex Gold')
  })

  test('a picked kind Apple Maps has no kind for is watched too', () => {
    const wallet = ok(
      editCard({
        wallet: walletWith(['citi-strata', 'citi-double-cash']),
        id: 'citi-strata',
        edit: { pick: { choice: 'self-select', option: 'pet-supply-stores' } },
        today,
      }),
    )
    const without = nudgeTargets({ wallet, today })
    expect(without.picks).toEqual([])
    expect(without.periods[0]?.kinds.pet_store).toBeUndefined()
    const targets = nudgeTargets({
      wallet,
      today,
      picked: ['pet_store', 'toy_store'],
    })
    expect(targets.picks).toEqual(['pet_store'])
    expect(targets.kinds).toEqual(without.kinds)
    expect(targets.watching).toBe(
      `${without.watching?.slice(0, -1) ?? ''}, and places you said are pet stores.`,
    )
    const { rows } = nudgeWatch({
      targets,
      places: [
        store('Paws Pet Supplies', 10),
        { name: 'Bark Place', category: null, meters: 20, picked: 'pet_store' },
        store('RWT Collective', 30, 'toy_store'),
      ],
    })
    expect(rows.map((r) => [r.title, r.kind])).toEqual([
      ['Bark Place', 'pet_store'],
    ])
    expect(rows[0]?.nudges[0]?.body).toMatch(/^Use Citi Strata: 3% back/)
  })

  test('with only picked places to watch, the setting says so', () => {
    const targets = nudgeTargets({
      wallet: walletWith(['wells-fargo-active-cash']),
      today,
      picked: ['toy_store'],
    })
    expect(targets.picks).toEqual([])
    expect(targets.watching).toBeNull()
  })
})

describe('when a nudge shows', () => {
  const hour = 60 * 60 * 1000
  const start = Date.UTC(2026, 10, 19, 17)
  const day = '2026-11-19'
  const nudge = {
    title: 'Whole Foods Market',
    body: 'Use Amex Gold: 4% back, 4x at supermarkets.',
    card: 'Amex Gold',
  }
  const gate = (r: {
    id: string
    nudge: Arrival | null
    muted?: boolean
    at?: { latitude: number; longitude: number }
    log?: NudgeLog | null
    now: number
    day: string
    again?: boolean
  }) =>
    nudgeStop({
      places: [
        {
          id: r.id,
          nudge: r.nudge,
          muted: r.muted ?? false,
          at: r.at ?? null,
        },
      ],
      log: r.log ?? null,
      now: r.now,
      day: r.day,
      again: r.again ?? false,
    })

  test('the same nudge twice at a store, then quiet there until it changes', () => {
    let log = gate({ id: 'a', nudge, now: start, day }).log
    const second = gate({
      id: 'a',
      nudge,
      now: start + 5 * hour,
      day,
      log,
    })
    expect(second.show).toBe(true)
    log = second.log
    const third = gate({
      id: 'a',
      nudge,
      now: start + 30 * hour,
      day: '2026-11-20',
      log,
    })
    expect(third).toMatchObject({ show: false, quiet: 'known' })
    const changed = gate({
      id: 'a',
      nudge: {
        ...nudge,
        body: 'Use Blue Cash Preferred: 6% back at supermarkets.',
      },
      now: start + 30 * hour,
      day: '2026-11-20',
      log: third.log,
    })
    expect(changed.show).toBe(true)
    expect(changed.log.places.a?.times).toBe(1)
  })

  test('once a store every four hours', () => {
    const { log } = gate({ id: 'a', nudge, now: start, day })
    expect(
      gate({ id: 'a', nudge, now: start + 3 * hour, day, log }),
    ).toMatchObject({ show: false, quiet: 'recent' })
    expect(
      gate({
        id: 'a',
        nudge,
        now: start + 3 * hour,
        day,
        log,
        again: true,
      }).show,
    ).toBe(true)
  })

  test('one nudge a stop: a place next door stays quiet for an hour', () => {
    const wholeFoods = { latitude: 37.7907, longitude: -122.4241 }
    const nextDoor = { latitude: 37.7915, longitude: -122.4244 }
    const acrossTown = { latitude: 37.7599, longitude: -122.4148 }
    const { log } = gate({
      id: 'a',
      nudge,
      now: start,
      day,
      at: wholeFoods,
    })
    expect(
      gate({
        id: 'b',
        nudge,
        now: start + 5 * 60 * 1000,
        day,
        log,
        at: nextDoor,
      }),
    ).toMatchObject({ show: false, quiet: 'stop' })
    expect(
      gate({
        id: 'c',
        nudge,
        now: start + 5 * 60 * 1000,
        day,
        log,
        at: acrossTown,
      }).show,
    ).toBe(true)
    expect(
      gate({
        id: 'b',
        nudge,
        now: start + 61 * 60 * 1000,
        day,
        log,
        at: nextDoor,
      }).show,
    ).toBe(true)
  })

  test('a quiet place at the stop leaves the day’s count alone', () => {
    const at = { latitude: 37.7907, longitude: -122.4241 }
    let log = gate({ id: 'a', nudge, now: start, day, at }).log
    for (const id of ['b', 'c', 'd']) {
      log = gate({ id, nudge, now: start + 60 * 1000, day, log, at }).log
    }
    expect(log.shown).toBe(1)
  })

  test('at most three a day, counted afresh the next day', () => {
    let log: NudgeLog | null = null
    for (const id of ['a', 'b', 'c']) {
      const shown = gate({ id, nudge, now: start, day, log })
      expect(shown.show).toBe(true)
      log = shown.log
    }
    expect(gate({ id: 'd', nudge, now: start, day, log })).toMatchObject({
      show: false,
      quiet: 'daily',
    })
    expect(
      gate({
        id: 'd',
        nudge,
        now: start + 24 * hour,
        day: '2026-11-20',
        log,
      }).show,
    ).toBe(true)
  })

  test('a muted store or one with nothing to say stays quiet', () => {
    expect(gate({ id: 'a', nudge, muted: true, now: start, day }).quiet).toBe(
      'muted',
    )
    expect(gate({ id: 'a', nudge: null, now: start, day }).quiet).toBe(
      'nothing',
    )
  })

  test('the log forgets stores not nudged in half a year', () => {
    const { log } = gate({ id: 'a', nudge, now: start, day })
    const later = gate({
      id: 'b',
      nudge,
      now: start + 200 * 24 * hour,
      day: '2027-06-07',
      log,
    })
    expect(Object.keys(later.log.places)).toEqual(['b'])
  })
})

describe('one notification a stop', () => {
  const now = Date.UTC(2026, 10, 19, 17)
  const day = '2026-11-19'
  const wallet = () =>
    walletWith(['amex-gold', 'chase-sapphire-preferred', 'citi-double-cash'])
  const spot = { latitude: 37.7907, longitude: -122.4241 }
  const place = (
    id: string,
    query: string,
    meters: number,
    extra: { kind?: string; picked?: boolean; muted?: boolean } = {},
  ) => ({
    id,
    query,
    kind: extra.kind ?? null,
    meters,
    picked: extra.picked ?? false,
    muted: extra.muted ?? false,
    at: spot,
    nudge: arrival({
      query,
      kind: extra.kind ?? null,
      wallet: wallet(),
      today,
    }),
  })
  const gold = 'Use Amex Gold: 4% back, 4x at supermarkets.'

  test('the store leads, though a counter inside and a gas station are closer', () => {
    const stop = nudgeStop({
      places: [
        place('cocina', 'Cocina', 8, { kind: 'grocery.supermarket' }),
        place('coffee', 'Allegro Coffee', 5, { kind: 'dining.fast_food' }),
        place('costco', 'Costco', 90),
        place('shell', 'Shell', 120),
        place('wf', 'Whole Foods Market', 60),
      ],
      now,
      day,
    })
    expect(stop).toMatchObject({ show: true, quiet: null, id: 'wf' })
    expect(stop.nudge).toEqual({
      title: 'Whole Foods Market',
      body: `${gold}\nAlso here: Costco, use Sapphire Preferred; Shell, use Sapphire Preferred.`,
    })
    expect(stop.log.shown).toBe(1)
    expect(Object.keys(stop.log.places).sort()).toEqual([
      'cocina',
      'coffee',
      'costco',
      'shell',
      'wf',
    ])
  })

  test('a lone store, or every place with the same card, says only its nudge', () => {
    const lone = nudgeStop({
      places: [place('wf', 'Whole Foods Market', 60)],
      now,
      day,
    })
    expect(lone.nudge).toEqual({ title: 'Whole Foods Market', body: gold })
    const same = nudgeStop({
      places: [
        place('cocina', 'Cocina', 5, { kind: 'grocery.supermarket' }),
        place('wf', 'Whole Foods Market', 80),
      ],
      now,
      day,
    })
    expect(same).toMatchObject({
      id: 'wf',
      nudge: { title: 'Whole Foods Market', body: gold },
    })
  })

  test('a place the person picked leads, then a known store, then a whole store', () => {
    const lead = (places: ReturnType<typeof place>[]) =>
      nudgeStop({ places, now, day }).id
    expect(
      lead([
        place('wf', 'Whole Foods Market', 10),
        place('rosa', "Rosa's Corner Market", 90, {
          kind: 'grocery.supermarket',
          picked: true,
        }),
      ]),
    ).toBe('rosa')
    expect(
      lead([
        place('coffee', 'Allegro Coffee', 5, { kind: 'dining.fast_food' }),
        place('rosa', "Rosa's Corner Market", 40, {
          kind: 'grocery.supermarket',
        }),
      ]),
    ).toBe('rosa')
    expect(
      lead([
        place('shell', 'Shell', 120),
        place('wf', 'Whole Foods Market', 60),
      ]),
    ).toBe('wf')
  })

  test('the store searched for by name counts as known', () => {
    expect(
      nudgeStop({
        places: [
          {
            id: 'rosa',
            query: "Rosa's Corner Market",
            meters: 5,
            nudge: {
              title: "Rosa's Corner Market",
              body: gold,
              card: 'Amex Gold',
            },
          },
          {
            id: 'c',
            query: 'Costco',
            meters: 90,
            nudge: { title: 'Costco', body: 'Use Sapphire Preferred.' },
          },
        ],
        search: 'Costco',
        now,
        day,
      }).id,
    ).toBe('c')
  })

  test('at most two others, then how many more', () => {
    const other = (id: string, card: string) => ({
      id,
      query: `${id} Market`,
      kind: 'grocery.supermarket',
      meters: 50,
      nudge: { title: `${id} Market`, body: `Use ${card}.`, card },
    })
    const stop = nudgeStop({
      places: [
        place('wf', 'Whole Foods Market', 60),
        other('Ana', 'Freedom Flex'),
        other('Bo', 'Blue Cash Preferred'),
        other('Cy', 'Custom Cash'),
        other('Di', 'Savor'),
      ],
      now,
      day,
    })
    expect(stop.nudge?.body).toBe(
      `${gold}\nAlso here: Ana Market, use Freedom Flex; Bo Market, use Blue Cash Preferred; and 2 more.`,
    )
  })

  test('a place where none of the cards work says so', () => {
    const stop = nudgeStop({
      places: [
        place('wf', 'Whole Foods Market', 60),
        {
          id: 'c',
          query: 'Costco',
          meters: 90,
          nudge: {
            title: 'Costco',
            body: 'None of your cards work here. Costco takes only Visa in-store.',
          },
        },
      ],
      now,
      day,
    })
    expect(stop.nudge?.body).toBe(
      `${gold}\nAlso here: Costco, where none of your cards work.`,
    )
  })

  test('a muted store or one nudged in the last four hours gives way', () => {
    const muted = nudgeStop({
      places: [
        place('wf', 'Whole Foods Market', 60, { muted: true }),
        place('shell', 'Shell', 120),
      ],
      now,
      day,
    })
    expect(muted.id).toBe('shell')
    const first = nudgeStop({
      places: [place('wf', 'Whole Foods Market', 60)],
      now,
      day,
    })
    const across = { latitude: 37.7599, longitude: -122.4148 }
    const later = nudgeStop({
      places: [
        { ...place('wf', 'Whole Foods Market', 60), at: across },
        { ...place('shell', 'Shell', 120), at: across },
      ],
      log: first.log,
      now: now + 2 * 60 * 60 * 1000,
      day,
    })
    expect(later).toMatchObject({ id: 'shell' })
    expect(later.nudge?.body).not.toMatch(/Also here/)
    expect(later.log.shown).toBe(2)
  })

  test('a second arrival at the same stop stays quiet, and the day counts it once', () => {
    const first = nudgeStop({
      places: [
        place('cocina', 'Cocina', 8, { kind: 'grocery.supermarket' }),
        place('wf', 'Whole Foods Market', 60),
      ],
      now,
      day,
    })
    expect(
      nudgeStop({
        places: [place('shell', 'Shell', 120)],
        log: first.log,
        now: now + 5 * 60 * 1000,
        day,
      }),
    ).toMatchObject({ show: false, quiet: 'stop', id: null, nudge: null })
    expect(
      nudgeStop({
        places: [place('wf', 'Whole Foods Market', 60)],
        log: first.log,
        now: now + 5 * 60 * 1000,
        day,
      }).quiet,
    ).toBe('recent')
  })
})

function walletWith(ids: string[]): unknown {
  let wallet: unknown = null
  for (const id of ids) wallet = ok(addCard({ wallet, id, today }))
  return wallet
}

function ok(change: Change): unknown {
  if (!change.ok) throw new Error(change.error)
  return change.wallet
}

describe('a credit to use', () => {
  const day = '2026-12-04'
  const gold = (extra: object = {}) => ({
    version: 1,
    cards: [
      { id: 'amex-gold', enrolled: ['dunkin', 'dining'], ...extra },
      { id: 'citi-double-cash' },
    ],
  })
  const dunkin =
    "Use Amex Gold: its Dunkin' credit is worth up to $7 this month."

  test('a nudge leads with a credit that pays there, in the answer’s words', () => {
    expect(arrival({ query: "Dunkin'", wallet: gold(), today: day })).toEqual({
      title: "Dunkin'",
      body: dunkin,
      card: 'Amex Gold',
      cardId: 'amex-gold',
      credit: {
        key: 'amex-gold|dunkin|2026-12',
        until: '2026-12-31',
        also: "Dunkin', where Amex Gold's Dunkin' credit has $7 left this month",
        without: {
          body: 'Use Amex Gold: 4% back, 4x at restaurants.',
          card: 'Amex Gold',
          cardId: 'amex-gold',
        },
      },
      merchantId: 'dunkin',
    })
    const plain = arrival({
      query: "Dunkin'",
      wallet: gold({ enrolled: [] }),
      today: day,
    })
    expect(plain?.credit).toBeUndefined()
    for (const extra of [
      { credit_usage: { dunkin: { period: '2026-12', used: 7 } } },
      { skipped_credits: ['dunkin'] },
    ])
      expect(
        arrival({ query: "Dunkin'", wallet: gold(extra), today: day }),
      ).toEqual(plain)
    expect(
      arrival({
        query: "Dunkin'",
        wallet: gold({
          credit_usage: { dunkin: { period: '2026-12', used: 4 } },
        }),
        today: day,
      })?.body,
    ).toBe("Use Amex Gold: its Dunkin' credit is worth up to $3 this month.")
  })

  test('a credit speaks up even where the usual card earns the most', () => {
    const wallet = {
      version: 1,
      cards: [{ id: 'amex-gold', enrolled: ['dunkin'] }],
    }
    expect(
      arrival({ query: "Dunkin'", wallet, today: day })?.credit?.without,
    ).toBeNull()
    expect(arrival({ query: "Dunkin'", wallet, today: day })?.body).toBe(dunkin)
  })

  test('a credit on one card and a better rate on another: both, in one line', () => {
    const wallet = {
      version: 1,
      cards: [
        { id: 'amex-marriott-bonvoy-brilliant' },
        { id: 'amex-gold' },
        { id: 'citi-double-cash' },
      ],
    }
    const n = arrival({ query: "Dunkin'", wallet, today: day })
    expect(n?.body).toBe(
      "Use Bonvoy Brilliant: its restaurants credit is worth up to $25 this month. Once it's used up, Amex Gold earns 4%.",
    )
    expect(n?.credit?.without).toEqual({
      body: 'Use Amex Gold: 4% back, 4x at restaurants.',
      card: 'Amex Gold',
      cardId: 'amex-gold',
    })
    expect(
      nudgeTargets({ wallet, today: day }).credits,
      'a credit for a kind of place takes no place to watch',
    ).toEqual([])
  })

  test('a credit store takes a place to watch only in the month the credit runs out', () => {
    const platinum = {
      version: 1,
      cards: [
        { id: 'amex-platinum', enrolled: ['lululemon'] },
        { id: 'citi-double-cash' },
      ],
    }
    expect(
      nudgeTargets({ wallet: platinum, today: '2026-11-19' }).credits,
    ).toEqual([])
    const december = nudgeTargets({ wallet: platinum, today: day })
    expect(december.credits).toEqual(['Lululemon'])
    expect(december.watching).toContain('Lululemon')
    expect(december.periods[0]?.stores.lululemon?.credit?.until).toBe(
      '2026-12-31',
    )

    expect(nudgeTargets({ wallet: gold(), today: day }).credits).toEqual([
      'Buffalo Wild Wings',
      "Dunkin'",
      'Five Guys',
      'Grubhub',
    ])
    expect(
      nudgeTargets({ wallet: gold({ enrolled: [] }), today: day }).credits,
    ).toEqual([])
  })

  test('a credit store is watched though its kind isn’t, and only with the credit', () => {
    const places = [
      { name: "Dunkin'", category: 'MKPOICategoryCafe', meters: 120 },
    ]
    const targets = nudgeTargets({ wallet: gold(), today: day })
    const { rows } = nudgeWatch({ places, targets })
    expect(rows.map((r) => r.title)).toEqual(["Dunkin'"])
    expect(rows[0]?.nudges[0]?.body).toBe(dunkin)
    const without = nudgeTargets({
      wallet: gold({ enrolled: [] }),
      today: day,
    })
    expect(nudgeWatch({ places, targets: without }).rows).toEqual([])
  })

  test('a credit at the same stop folds into the main store’s nudge, once a period', () => {
    const now = Date.UTC(2026, 11, 4, 17)
    const spot = { latitude: 37.7907, longitude: -122.4241 }
    const at = (id: string, query: string, meters: number, today = day) => ({
      id,
      query,
      kind: null,
      meters,
      at: spot,
      nudge: arrival({ query, wallet: gold(), today }),
    })
    const first = nudgeStop({
      places: [at('dunkin', "Dunkin'", 10), at('wf', 'Whole Foods', 60)],
      now,
      day,
    })
    expect(first).toMatchObject({ show: true, id: 'wf' })
    expect(first.nudge).toEqual({
      title: 'Whole Foods Market',
      body: "Use Amex Gold: 4% back, 4x at supermarkets.\nAlso here: Dunkin', where Amex Gold's Dunkin' credit has $7 left this month.",
    })
    expect(first.log.credits).toEqual({
      'amex-gold|dunkin|2026-12': '2026-12-31',
    })

    const later = nudgeStop({
      places: [at('dunkin2', "Dunkin'", 10)],
      log: first.log,
      now: now + 5 * 60 * 60 * 1000,
      day,
    })
    expect(later.nudge).toEqual({
      title: "Dunkin'",
      body: 'Use Amex Gold: 4% back, 4x at restaurants.',
    })

    const january = nudgeStop({
      places: [at('dunkin3', "Dunkin'", 10)],
      log: first.log,
      now: Date.UTC(2027, 0, 5, 17),
      day: '2027-01-05',
    })
    expect(january.nudge?.body).toBe(
      'Use Amex Gold: 4% back, 4x at restaurants.',
    )
    expect(january.log.credits).toBeUndefined()
  })

  test('a credit alone at a stop leads it', () => {
    const stop = nudgeStop({
      places: [
        {
          id: 'd',
          query: "Dunkin'",
          kind: null,
          nudge: arrival({ query: "Dunkin'", wallet: gold(), today: day }),
        },
      ],
      now: Date.UTC(2026, 11, 4, 17),
      day,
    })
    expect(stop.nudge).toEqual({ title: "Dunkin'", body: dunkin })
  })
})

describe('abroad', () => {
  const day = '2026-12-04'
  const wallet = {
    version: 1,
    cards: [
      { id: 'amex-gold', enrolled: ['dunkin'] },
      { id: 'citi-double-cash' },
      { id: 'chase-freedom-flex' },
    ],
  }

  test('a nudge abroad compares cards after their foreign fees, against the best card abroad', () => {
    expect(
      arrival({
        query: 'Tesco',
        kind: 'grocery.supermarket',
        wallet,
        today: day,
      })?.body,
    ).toBe('Use Amex Gold: 4% back, 4x at supermarkets.')
    expect(
      arrival({
        query: 'Tesco',
        kind: 'grocery.supermarket',
        wallet,
        today: day,
        abroad: true,
      }),
      "Amex Gold's 4x is for U.S. supermarkets, and it's the best card abroad",
    ).toBeNull()
    expect(
      arrival({
        query: 'Boots',
        kind: 'drugstore',
        wallet,
        today: day,
        abroad: true,
      })?.body,
    ).toBe(
      'Use Freedom Flex: 3% back at drugstores and pharmacies. No foreign transaction fee.',
    )
  })

  test('a U.S. credit never leads a nudge abroad', () => {
    expect(
      arrival({ query: "Dunkin'", wallet, today: day, abroad: true })?.credit,
    ).toBeUndefined()
  })

  test('automatic nudges abroad watch by foreign-fee math, with no U.S. stores or credits', () => {
    const home = nudgeTargets({ wallet, today: day })
    const away = nudgeTargets({ wallet, today: day, abroad: true })
    expect(home.kinds).toContain('MKPOICategoryFoodMarket')
    expect(away.kinds).not.toContain('MKPOICategoryFoodMarket')
    expect(home.search).toBe('Costco')
    expect(away.search).toBeNull()
    expect(away.credits).toEqual([])
    expect(away.periods[0]?.kinds.drugstore).toContain(
      'No foreign transaction fee.',
    )
  })

  test('Card for here abroad ranks after foreign fees', () => {
    const places = [
      {
        name: 'Tesco Express',
        category: 'MKPOICategoryFoodMarket',
        meters: 90,
      },
    ]
    const rate = (abroad: boolean) =>
      nearby({ wallet, today: day, abroad, places }).rows[0]?.card?.rate
    expect(rate(false)).toBe('4%')
    expect(rate(true)).toBe('1%')
  })

  test('the app says it assumes abroad, with a way back', () => {
    expect(home().abroad.named).toBe('Picks for {country}')
    expect(home().abroad.plain).toBe('Picks for abroad')
    expect(home().abroad.until).toEqual({
      today: 'Until {time}',
      tomorrow: 'Until {time} tomorrow',
    })
    expect(home().abroad.back).toBe("I'm in the U.S.")
    expect(home().abroad.open).toBe('Opens the trip page')
  })
})

describe('rental counters', () => {
  const needs =
    "Pay for the whole rental with it and decline the counter's collision waiver."
  const at = (ids: string[], query = 'Hertz', more = {}) =>
    arrival({ query, wallet: walletWith(ids), today, ...more })

  test('names the card with primary coverage over secondary, and what it needs', () => {
    expect(at(['amex-gold', 'chase-sapphire-preferred'])).toEqual({
      title: 'Hertz',
      body: `Use Sapphire Preferred for its primary rental car coverage. ${needs}`,
      card: 'Sapphire Preferred',
      merchantId: 'hertz',
    })
    expect(
      at(['amex-gold', 'chase-sapphire-preferred'], 'Enterprise')?.card,
    ).toBe('Sapphire Preferred')
  })

  test('says what the coverage card trades when another card earns more there', () => {
    expect(
      at(['chase-sapphire-preferred', 'wells-fargo-autograph'])?.body,
    ).toBe(
      `Use Sapphire Preferred for its primary rental car coverage. ${needs} It earns 2% here, Wells Fargo Autograph 3%.`,
    )
  })

  test('abroad, a rate the fee outweighs is said as a cost', () => {
    expect(
      at(['chase-ink-business-cash', 'citi-double-cash'], 'Hertz', {
        abroad: true,
        country: 'FR',
      })?.body,
    ).toBe(
      `Use Ink Business Cash for its primary rental car coverage. ${needs} That's when you rent for business. It costs 2% here, Double Cash costs 1%. 3% foreign transaction fee.`,
    )
  })

  test('secondary coverage alone, no nudge and no rental counters watched', () => {
    const secondary = ['amex-gold', 'citi-double-cash']
    expect(at(secondary)).toBeNull()
    expect(
      nudgeTargets({ wallet: walletWith(secondary), today }).kinds,
    ).not.toContain('MKPOICategoryCarRental')
  })

  test("keeps the issuer's condition, but not where it covers or an exception for some U.S. residents", () => {
    expect(at(['chase-ink-business-cash', 'citi-double-cash'])?.body).toContain(
      "That's when you rent for business.",
    )
    expect(at(['chase-sapphire-preferred'])?.body).not.toContain('Australia')
    expect(at(['chase-sapphire-preferred'])?.body).not.toContain('New York')
    expect(
      answer({
        query: 'Hertz',
        wallet: walletWith(['chase-sapphire-preferred']),
        today,
      }),
    ).toSatisfy((a: object) => JSON.stringify(a).includes('New York'))
  })

  test('no card with rental car coverage, no nudge and no rental counters watched', () => {
    expect(at(['citi-double-cash'])).toBeNull()
    expect(
      nudgeTargets({ wallet: walletWith(['citi-double-cash']), today }).kinds,
    ).not.toContain('MKPOICategoryCarRental')
  })

  test('a card with rental car coverage puts rental counters on the watch list', () => {
    const t = nudgeTargets({
      wallet: walletWith(['amex-gold', 'chase-sapphire-preferred']),
      today,
    })
    expect(t.kinds).toContain('MKPOICategoryCarRental')
    expect(t.watching).toContain('car rentals')
    expect(t.periods[0]?.kinds['travel.car_rental']).toBe(
      at(['amex-gold', 'chase-sapphire-preferred'])?.body,
    )
    expect(t.periods[0]?.cards?.['travel.car_rental']).toBe(
      'Sapphire Preferred',
    )
    for (const id of ['hertz', 'avis', 'budget', 'national-car-rental'])
      expect(t.periods[0]?.stores[id]?.card).toBe('Sapphire Preferred')
  })

  test('abroad, coverage only for the country found, and none without one', () => {
    const csp = ['chase-sapphire-preferred', 'citi-double-cash']
    expect(at(csp, 'Hertz', { abroad: true })?.body ?? '').not.toContain(
      'coverage',
    )
    expect(at(csp, 'Hertz', { abroad: true, country: 'FR' })?.body).toBe(
      `Use Sapphire Preferred for its primary rental car coverage. ${needs} No foreign transaction fee.`,
    )
    expect(
      at(['chase-sapphire-preferred'], 'Hertz', { abroad: true, country: 'IT' })
        ?.body,
    ).not.toContain('New York')
    expect(
      at(['chase-freedom-flex'], 'Hertz', { abroad: true, country: 'FR' }),
      'its coverage is stated only for the U.S.',
    ).toBeNull()
    expect(
      nudgeTargets({
        wallet: walletWith(['amex-gold', 'citi-double-cash']),
        today,
        abroad: true,
        country: 'IT',
      }).kinds,
    ).not.toContain('MKPOICategoryCarRental')
  })

  const notCars = [
    'Odyssey Motorcycle Rentals',
    'EagleRider Motorcycle Rental',
    'Bay City Scooter Rentals',
    'Moped Rentals of Key West',
    'Blazing Saddles Bike Rentals',
    'U-Haul Moving & Storage',
    'Penske Truck Rental',
    'Budget Truck Rental',
    'Enterprise Truck Rental',
    'Cargo Van Rentals',
    'Cruise America RV Rental',
    'Escape Camper Vans',
    'Harbor Boat Rentals',
    'Jet Ski Rentals Miami',
    'Home Depot Tool Rental',
    'Sunbelt Equipment Rentals',
    'Exotic Car Rentals LA',
    'Elite Exotics Car Rental',
    'Miami Exotics',
    'Harleys of Daytona Rentals',
    'Valley U-Hauls',
    'Bay Area Scooters',
    'Golf Carts Rental',
    'Turo',
    'Getaround',
    'Zipcar',
    'Zipcars on 5th',
    'Revel',
    'Wheelz',
    'Downtown Car Share',
    'City Carshare',
    'Car Sharing Hub',
    'Car-Sharing Station',
    'Peer-to-Peer Car Rental',
  ]

  test('a place renting motorcycles, trucks, RVs, boats or tools gets no coverage nudge', () => {
    const wallet = walletWith(['amex-gold', 'chase-sapphire-preferred'])
    for (const query of notCars)
      expect(
        arrival({ query, kind: 'travel.car_rental', wallet, today })?.body ??
          '',
        query,
      ).not.toMatch(/coverage|collision/)
    const targets = nudgeTargets({ wallet, today })
    const rows = nudgeWatch({
      places: [
        ...notCars.map((name) => ({
          name,
          category: 'MKPOICategoryCarRental',
          meters: 10,
        })),
        { name: 'Sixt', category: 'MKPOICategoryCarRental', meters: 20 },
      ],
      targets,
    }).rows
    expect(rows.map((r) => r.title)).toEqual(['Sixt'])
    expect(rows[0]?.nudges[0]?.body).toContain('rental car coverage')
  })

  test("a protection's card list doesn't repeat the note its text ends with", () => {
    const wallet = walletWith([
      'chase-ink-business-preferred',
      'amex-marriott-bonvoy-business',
      'bilt-palladium',
    ])
    const [row] = answer({ query: 'Hertz', wallet, today }).protections
    expect(row?.text).toMatch(/That's when you rent for business\.$/)
    expect(row?.cards.slice(0, 2)).toEqual([
      'Cards with it:',
      'Ink Business Preferred · primary · up to $60,000',
    ])
    expect(
      [row?.text, ...(row?.cards ?? [])]
        .join(' ')
        .split("That's when you rent for business.").length,
    ).toBe(2)
  })

  test('rental companies still get the coverage nudge and protection row', () => {
    const wallet = walletWith(['amex-gold', 'chase-sapphire-preferred'])
    const companies = [
      'Hertz',
      'Avis',
      'Enterprise',
      'Budget',
      'National',
      'Alamo',
      'Sixt',
      'Dollar Rent A Car',
      'Thrifty',
    ]
    for (const query of companies) {
      expect(
        arrival({ query, kind: 'travel.car_rental', wallet, today })?.body,
        query,
      ).toContain('rental car coverage')
      expect(
        answer({
          query,
          kind: 'travel.car_rental',
          whole: true,
          wallet,
          today,
        }).protections.map((p) => p.kind),
        query,
      ).toEqual(['car_rental'])
    }
    const targets = nudgeTargets({ wallet, today })
    for (const name of companies) {
      const rows = nudgeWatch({
        places: [{ name, category: 'MKPOICategoryCarRental', meters: 10 }],
        targets,
      }).rows
      expect(rows[0]?.nudges[0]?.body, name).toContain('rental car coverage')
    }
  })

  const nudged = (query: string) =>
    arrival({
      query,
      kind: 'travel.car_rental',
      wallet: walletWith(['amex-gold', 'chase-sapphire-preferred']),
      today,
    })?.body ?? ''

  test.each([
    'Hertz Van Nuys',
    'Avis Car Rental - Van Nuys',
    'Enterprise Rent-A-Car Van Ness',
    'Avis Car & Truck Rental',
    'Enterprise Rent-A-Car & Truck',
    'Thrifty Car & Van Rental',
    'Hertz Car Rental - Moto Plaza',
    'Hertz',
    'Avis',
    'Enterprise',
    'Budget',
    'National',
    'Alamo',
    'Sixt',
    'Dollar Rent A Car',
    'Thrifty',
  ])('%s keeps the rental car coverage nudge', (query) => {
    expect(nudged(query)).toContain('rental car coverage')
  })

  test.each([
    'Budget Truck Rental',
    'Enterprise Truck Rental',
    'Penske Truck Rental',
    'U-Haul',
    'U-Haul Moving & Storage',
    "Joe's Van Rental",
    'Cargo Van Rentals',
    'Odyssey Motorcycle Rentals',
    'Elite Exotics Car Rental',
    'Bay Area Scooters',
    'Turo',
    'Zipcar',
    'Getaround',
    'Revel',
    'Wheelz',
  ])('%s gets no rental car coverage nudge', (query) => {
    expect(nudged(query)).not.toMatch(/coverage|collision/)
  })

  test.each(['Free2move', 'Free2Move', 'HyreCar', 'GIG Car Share'])(
    '%s, a car-share service, gets no rental car coverage nudge',
    (query) => {
      expect(nudged(query)).not.toMatch(/coverage|collision/)
    },
  )

  test.each([
    'Cruise America',
    'Cruise America RV Rental & Sales',
    'EagleRider',
    'EagleRider Motorcycle Rentals and Tours',
    'Outdoorsy',
    'RVshare',
    'Communauto',
    'Car2Go',
    'Lamborghini Rental Miami',
    'Ferrari Rental Las Vegas',
    'Vegas Supercars',
  ])(
    '%s, which rents something card coverage leaves out, gets no rental car coverage nudge',
    (query) => {
      expect(nudged(query)).not.toMatch(/coverage|collision/)
    },
  )

  const unknownRentals = [
    'Kyte',
    'Gotham Dream Cars',
    'Joe Car Rental',
    'Car Rental at Van Buren',
    'Shared Car Rental',
  ]

  test.each(unknownRentals)(
    "%s, a car rental earnrate doesn't know by name, gets no rental car coverage nudge or protection row",
    (query) => {
      expect(nudged(query)).not.toMatch(/coverage|collision/)
      expect(
        answer({
          query,
          kind: 'travel.car_rental',
          whole: true,
          wallet: walletWith(['chase-sapphire-preferred']),
          today,
        }).protections,
      ).toEqual([])
    },
  )

  test('a place Apple Maps files as a car rental is watched for coverage only when earnrate knows the company', () => {
    const wallet = walletWith(['amex-gold', 'chase-sapphire-preferred'])
    const targets = nudgeTargets({ wallet, today })
    const watched = (name: string, picked?: string) =>
      nudgeWatch({
        places: [
          {
            name,
            category: 'MKPOICategoryCarRental',
            meters: 10,
            ...(picked === undefined ? {} : { picked }),
          },
        ],
        targets,
      }).rows
    expect(watched('Hertz')).toHaveLength(1)
    for (const name of [...unknownRentals, 'Shoreline Rentals']) {
      expect(watched(name), name).toEqual([])
      expect(watched(name, 'travel.car_rental'), name).toEqual([])
    }
  })

  test('the answer at a place renting something other than cars has no rental car coverage', () => {
    const wallet = walletWith(['chase-sapphire-preferred'])
    for (const query of [
      'Odyssey Motorcycle Rentals',
      'Penske Truck Rental',
      'Elite Exotics Car Rental',
      'Revel',
      'Wheelz',
      'Turo',
    ])
      expect(
        answer({ query, kind: 'travel.car_rental', whole: true, wallet, today })
          .protections,
        query,
      ).toEqual([])
    expect(
      answer({ query: 'Hertz', wallet, today }).protections.map((p) => p.kind),
    ).toEqual(['car_rental'])
  })

  test('a rental nudge keeps the store nudge limits', () => {
    const nudge = at(['amex-gold', 'chase-sapphire-preferred'])
    const now = Date.UTC(2026, 10, 19, 17)
    const stop = (log: NudgeLog | null) =>
      nudgeStop({
        places: [{ id: 'hertz', nudge }],
        log,
        now,
        day: today,
      })
    expect(stop(null).show).toBe(true)
    expect(stop({ places: {}, day: today, shown: 3 }).quiet).toBe('daily')
    const text = `Hertz\n${nudge?.body ?? ''}`
    expect(
      stop({
        places: { hertz: { text, times: 2, at: now - 5 * 60 * 60 * 1000 } },
        day: today,
        shown: 0,
      }).quiet,
    ).toBe('known')
  })
})

describe('abroad with a welcome bonus open', () => {
  const said =
    'Chase Freedom Unlimited still needs $500 for its welcome bonus, but it charges a 3% foreign transaction fee here.'
  const wallet = {
    version: 1,
    memberships: [],
    valuations: {},
    cards: [
      { id: 'chase-freedom-unlimited', bonus: { opened: '2026-11-16' } },
      { id: 'capital-one-savor' },
    ],
  }

  test('a fee card held back for its bonus says why once, as a note, and the pick stays the fee-free card', () => {
    const a = answer({
      query: 'Restaurants',
      abroad: true,
      wallet,
      today: '2026-12-06',
    })
    expect(a.pick?.cardId).toBe('capital-one-savor')
    expect(a.pick?.label).toBe('Use')
    expect(a.callouts).toEqual([said])
    expect(JSON.stringify(a).split(said)).toHaveLength(2)
    const home = answer({ query: 'Restaurants', wallet, today: '2026-12-06' })
    expect(home.pick?.cardId).toBe('chase-freedom-unlimited')
    expect(JSON.stringify(home)).not.toContain(said)
  })
})

describe('card vs card', () => {
  const pair = { a: 'amex-gold', b: 'chase-sapphire-preferred', today }

  test('Earns names what the card page says, and the points answers count it as where the wallet pools it', () => {
    const earns = (a: string, b: string, wallet?: unknown) => {
      const line = compareCards({ a, b, wallet, today }).small.rows.find(
        (r) => r.id === 'earns',
      )
      return [line?.a, line?.b]
    }
    const pairs = [
      ['chase-freedom-flex', 'chase-freedom-unlimited'],
      ['citi-custom-cash', 'citi-double-cash'],
      ['amex-gold', 'citi-double-cash'],
    ] as const
    expect(pairs.map(([a, b]) => earns(a, b))).toEqual([
      ['Cash back', 'Cash back'],
      ['Cash back', 'Cash back'],
      ['Amex Membership Rewards', 'Cash back'],
    ])
    const pooled = walletWith([
      'chase-sapphire-preferred',
      'citi-strata-premier',
      'chase-freedom-flex',
    ])
    expect(pairs.map(([a, b]) => earns(a, b, pooled))).toEqual([
      [
        'Cash back that pools into Chase Ultimate Rewards',
        'Cash back that pools into Chase Ultimate Rewards',
      ],
      [
        'Cash back that pools into Citi ThankYou points',
        'Cash back that pools into Citi ThankYou points',
      ],
      [
        'Amex Membership Rewards',
        'Cash back that pools into Citi ThankYou points',
      ],
    ])
    expect(
      JSON.stringify(answer({ query: 'Gas', wallet: pooled, today })),
    ).toContain('Chase Ultimate Rewards at gas stations')
    for (const id of ['chase-freedom-flex', 'amex-gold']) {
      const page = cardPage({ id, wallet: pooled, today, feeWorth: false })
      expect(page.earningCurrency).not.toBeNull()
      expect(
        earns(id, 'citi-double-cash', pooled)[0]
          ?.toLowerCase()
          .startsWith(page.earningCurrency?.toLowerCase() ?? '-'),
      ).toBe(true)
    }
  })

  test('the verdict is for you with a wallet, and typical without one', () => {
    const plain = compareCards(pair)
    expect(plain.title).toBe('Amex Gold vs Chase Sapphire Preferred')
    expect(plain.verdict).toMatch(
      /^At typical U\.S\. spending, the (Amex Gold|Chase Sapphire Preferred) nets about \$[\d,]+ more a year than the (Amex Gold|Chase Sapphire Preferred)\.$/,
    )
    expect(plain.year.title).toBe('A typical year')
    expect(plain.basis).toMatch(
      /^On typical U\.S\. spending, about \$[\d,]+ a month\./,
    )
    expect(plain.basis).toContain('1¢ for Amex Membership Rewards')
    expect(plain.transfer).toMatch(/^Counting .* at 1\.7¢ a point/)
    expect(plain.transfer).not.toMatch(/amex-gold|chase-sapphire/)

    const valued = compareCards({
      ...pair,
      wallet: { version: 1, valuations: { MR: 2 }, memberships: [], cards: [] },
    })
    expect(valued.verdict).toMatch(/^For you, /)
    expect(valued.year.title).toBe('Your year')
    expect(valued.basis).toContain(
      '2¢ for Amex Membership Rewards (your saved value)',
    )
    const net = (s: typeof plain, side: 'a' | 'b') =>
      s.year.rows.find((r) => r.id === 'net')?.[side]
    expect(net(valued, 'a')).not.toBe(net(plain, 'a'))
    expect(net(valued, 'b')).toBe(net(plain, 'b'))
  })

  test('fees are amounts, and a year that nets a loss says what it costs', () => {
    const year = compareCards({
      a: 'amex-marriott-bonvoy-business',
      b: 'amex-delta-skymiles-reserve',
      today,
    }).year.rows
    const row = (id: string) => {
      const r = year.find((x) => x.id === id)
      return [r?.a, r?.b]
    }
    expect(row('fee')).toEqual(['$125', '$650'])
    expect(row('net')).toEqual(['$176', 'Costs $411'])
    expect(
      compareCards({
        a: 'amex-blue-cash-preferred',
        b: 'citi-double-cash',
        today,
      }).year.rows.find((x) => x.id === 'fee')?.a,
    ).toBe('$95 ($0 the first year)')
  })

  test('a card the store refuses says so in its row', () => {
    const c = compareCards(pair)
    const costco = c.wins.rows.find((r) => r.label === 'Costco')
    expect(costco?.a).toEqual({
      rate: 'Not accepted',
      note: null,
      usable: false,
    })
    expect(costco?.winner).toBe('b')
    expect(costco?.spoken).toBe(
      `Costco: Amex Gold Not accepted, Chase Sapphire Preferred ${costco?.b.rate ?? ''}. The Chase Sapphire Preferred earns more.`,
    )
    expect(c.wins.notes).toContain('Costco takes only Visa in-store.')
    expect(c.wins.rows.at(-1)?.label).toBe('Everything else')
    expect(c.wins.more?.label).toBe(
      `${String(c.wins.more?.rows.length)} more purchases`,
    )
  })

  test("travel rows split flights from hotels and a site's rate carries its reminder", () => {
    const c = compareCards({
      a: 'capital-one-venture-x',
      b: 'chase-sapphire-reserve',
      today,
    })
    const labels = c.wins.rows.map((r) => r.label)
    expect(labels).toContain('Flights & travel')
    expect(labels).toContain('Hotels')
    expect(labels).not.toContain('Travel')
    const hotels = c.wins.rows.find((r) => r.label === 'Hotels')
    expect(hotels?.a.note).toMatch(
      /^Only for hotels booked through Capital One Travel\./,
    )
  })

  test('Together shows only when one of the two cards is held', () => {
    expect(compareCards(pair).together).toBeNull()
    expect(
      compareCards({
        ...pair,
        wallet: walletWith(['amex-gold', 'chase-sapphire-preferred']),
      }).together,
    ).toBeNull()
    expect(
      compareCards({ ...pair, wallet: walletWith(['citi-double-cash']) })
        .together,
    ).toBeNull()
    const one = compareCards({ ...pair, wallet: walletWith(['amex-gold']) })
    expect(one.together?.card.id).toBe('chase-sapphire-preferred')
    expect(one.together?.lines[0]).toMatch(
      /^Beside your Amex Gold, the Chase Sapphire Preferred would /,
    )
    const two = compareCards({
      a: 'chase-sapphire-preferred',
      b: 'amex-gold',
      wallet: walletWith(['amex-gold', 'citi-double-cash']),
      today,
    })
    expect(two.together?.lines[0]).toMatch(/^Beside your 2 cards, /)
    const next = nextCard({
      wallet: walletWith(['amex-gold', 'citi-double-cash']),
      today,
    })
    const row = next.rows.find((r) => r.card.id === 'chase-sapphire-preferred')
    expect(row?.total).toMatch(/^\+\$/)
    expect(two.together?.lines[1]).toContain(
      `about ${row?.total.replace('+', '') ?? ''} ahead over the first two years`,
    )
  })

  test('offers say whether this person can get each bonus', () => {
    const c = compareCards({ ...pair, wallet: walletWith(['amex-gold']) })
    const [gold, sapphire] = c.offers.cards
    expect(gold?.yours).toBe(
      'American Express says you may not get this bonus again, since you have this card now.',
    )
    expect(gold?.warn).toBe(true)
    expect(gold?.again).toMatch(/^Once per card/)
    expect(sapphire?.yours).toBeNull()
    expect(sapphire?.terms).toMatch(
      /Chase Ultimate Rewards after \$[\d,]+ in purchases/,
    )
    expect(c.offers.mayDiffer).toBe(OFFERS_MAY_DIFFER)

    const citi = compareCards({
      a: 'citi-aadvantage-platinum-select',
      b: 'chase-sapphire-preferred',
      wallet: walletWith(['citi-aadvantage-platinum-select']),
      today,
    }).offers.cards[0]
    expect(citi?.yours).toMatch(/^Citi counts 48 months/)
    expect(citi?.again).toBeNull()

    const had = compareCards({
      ...pair,
      wallet: {
        version: 1,
        valuations: {},
        memberships: [],
        cards: [],
        past_cards: [{ id: 'chase-sapphire-preferred' }],
      },
    })
    expect(had.offers.cards[1]?.yours).toMatch(/^Chase says/)
  })

  test("a held card's year counts only the credits marked used", () => {
    const c = compareCards({
      ...pair,
      wallet: {
        version: 1,
        valuations: {},
        memberships: [],
        cards: [{ id: 'amex-gold', enrolled: ['dining'] }],
      },
    })
    const credits = c.year.rows.find((r) => r.id === 'credits')
    expect(credits?.a).toBe('+$120')
    expect(credits?.b).toBe('Not counted')
    expect(c.year.notes[0]).toMatch(
      /^The Amex Gold's credits you haven't marked as used \(\$[\d,]+ a year: /,
    )
    expect(c.year.notes[1]).toMatch(
      /^If you'd use all the Chase Sapphire Preferred's statement credits/,
    )
  })

  test('the same pair comes out the same every time', () => {
    const wallet = walletWith(['amex-gold', 'citi-double-cash'])
    expect(JSON.stringify(compareCards({ ...pair, wallet }))).toBe(
      JSON.stringify(compareCards({ ...pair, wallet })),
    )
    expect(() =>
      compareCards({ a: 'amex-gold', b: 'amex-gold', today }),
    ).toThrow()
  })

  test('the picker lists your cards, then the usual rivals, then every card', () => {
    const wallet = walletWith(['amex-gold', 'citi-double-cash'])
    const p = comparePicker({ id: 'amex-gold', wallet })
    expect(p.title).toBe('Compare Amex Gold with')
    expect(p.groups.map((g) => g.title)).toEqual([
      'Your cards',
      'Often compared',
      'Every card',
    ])
    expect(p.groups[0]?.cards.map((c) => c.id)).toEqual(['citi-double-cash'])
    expect(p.groups[1]?.cards.map((c) => c.id)).toContain(
      'chase-sapphire-preferred',
    )
    const ids = p.groups.flatMap((g) => g.cards.map((c) => c.id))
    expect(ids).not.toContain('amex-gold')
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.length).toBe(catalog.cards.length - 1)

    const typed = comparePicker({ id: 'amex-gold', wallet, query: 'sapphire' })
    expect(typed.groups.map((g) => g.title)).toEqual([
      'Often compared',
      'Every card',
    ])
    const first = comparePicker({ wallet })
    expect(first.lead).toBe('Pick the first card to compare.')
    expect(first.groups[0]?.cards.map((c) => c.id)).toEqual([
      'amex-gold',
      'citi-double-cash',
    ])
    expect(comparePicker({ query: 'zzzz' }).groups).toEqual([])
  })

  test('card pages and Next card offer it', () => {
    expect(cardPage({ id: 'amex-gold', today }).compare).toBe('Compare')
    expect(nextCard({ today }).tools[1]).toMatchObject({
      id: 'compare',
      title: 'Compare',
    })
    expect(home().failed.compare).toBe("Couldn't compare these cards")
  })
})

describe('when the app may ask for a rating', () => {
  const day = '2026-12-01'
  const ready = { firstOpened: '2026-11-24', daysOpened: 4, lastAsked: null }

  test('a week after first opening, on the fourth day opened', () => {
    expect(ratingDue(ready, day)).toBe(true)
    expect(ratingDue({ ...ready, firstOpened: '2026-11-25' }, day)).toBe(false)
    expect(ratingDue({ ...ready, daysOpened: 3 }, day)).toBe(false)
    expect(ratingDue({ ...ready, firstOpened: null }, day)).toBe(false)
  })

  test('never twice within 120 days', () => {
    expect(ratingDue({ ...ready, lastAsked: '2026-08-03' }, day)).toBe(true)
    expect(ratingDue({ ...ready, lastAsked: '2026-08-04' }, day)).toBe(false)
  })

  test('the bridge asks only while no newer card data was refused', () => {
    const asked = { ...ready, today: day }
    try {
      useCatalog(catalog, '2026.11.20')
      expect(ratingMoment(asked).ask).toBe(true)
      expect(ratingMoment({ ...asked, refused: '2099.1.1' }).ask).toBe(false)
      expect(ratingMoment({ ...asked, refused: '2020.1.1' }).ask).toBe(true)
      expect(ratingMoment({ today: day }).ask).toBe(false)
    } finally {
      useCatalog(catalog)
    }
  })

  test('the app can call it', () => {
    const table = (globalThis as { earnrate?: Record<string, unknown> })
      .earnrate
    expect(table?.ratingMoment).toBeTypeOf('function')
  })
})

describe('answers say what every other surface says', () => {
  test('a rental names the strongest coverage in a line, each card a tap away', () => {
    const yours = answer({
      query: 'Hertz 200',
      wallet: walletWith(['chase-sapphire-preferred', 'amex-gold']),
      today,
    })
    const [rental] = yours.protections
    expect(rental?.kind).toBe('car_rental')
    expect(rental?.label).toBe('Primary rental car coverage')
    expect(rental?.line).toBe('Chase Sapphire Preferred, up to $60,000')
    expect(rental?.text).toBe(
      "Chase Sapphire Preferred comes with primary rental car coverage, up to $60,000. It pays before your own car insurance. Pay for the whole rental with it and decline the counter's collision waiver. For New York residents it's secondary inside the U.S.",
    )
    expect(rental?.trade).toBeNull()
    expect(rental?.cards).toEqual([
      'Cards with it:',
      expect.stringMatching(/^Chase Sapphire Preferred · primary · /),
      expect.stringMatching(/^Amex Gold · secondary/),
    ])
    const every = answer({ query: 'Hertz 200', scope: 'every', today })
    expect(every.protections.map((p) => p.label)).toEqual([
      'Primary rental car coverage',
      'Secondary rental car coverage',
    ])
    expect(every.protections[0]?.line).toMatch(/ \+\d+$/)
    expect(answer({ query: 'Whole Foods', today }).protections).toEqual([])
  })

  test('a phone bill names the cell phone protection, and card pages list theirs', () => {
    const verizon = answer({
      query: 'Verizon',
      wallet: walletWith(['amex-platinum']),
      today,
    })
    expect(verizon.protections).toEqual([
      expect.objectContaining({
        kind: 'cell_phone',
        label: 'Cell phone protection',
        line: 'Amex Platinum, up to $800 a claim · $50 deductible · 2 claims in 12 months',
        cards: [],
      }),
    ])
    expect(
      cardPage({ id: 'chase-sapphire-preferred', today }).protections,
    ).toEqual([
      expect.objectContaining({
        label: 'Rental car coverage',
        line: 'Primary · up to $60,000',
      }),
    ])
    expect(cardPage({ id: 'citi-double-cash', today }).protections).toEqual([])
  })

  test('a covered card that isn’t the pick says what it trades, in dollars with an amount', () => {
    const wallet = walletWith(['citi-double-cash', 'chase-sapphire-reserve'])
    const priced = answer({ query: 'Hertz 300', wallet, today })
    expect(priced.pick?.cardId).toBe('citi-double-cash')
    expect(priced.protections).toEqual([
      {
        kind: 'car_rental',
        label: 'Primary rental car coverage',
        line: 'Chase Sapphire Reserve',
        trade: 'Earns $3.00 less here',
        text: "Paying with Chase Sapphire Reserve instead earns $3.00 less and comes with primary rental car coverage, up to $75,000. It pays before your own car insurance. Pay for the whole rental with it and decline the counter's collision waiver. For New York residents it's secondary inside the U.S.",
        cards: [],
      },
    ])
    const unpriced = answer({ query: 'Hertz', wallet, today })
    expect(unpriced.protections[0]?.trade).toBe('Earns 1% here, not 2%')
  })

  test('an opened coverage row lists the other cards under a lead-in, each note beside its coverage', () => {
    const wallet = walletWith([
      'citi-double-cash',
      'amex-gold',
      'amex-platinum',
      'chase-freedom-flex',
      'usbank-cash-plus',
    ])
    const [row] = answer({ query: 'Hertz', wallet, today }).protections
    expect(row).toMatchObject({
      label: 'Secondary rental car coverage',
      line: 'Amex Gold',
      trade: 'Earns 1% here, not 2%',
    })
    expect(row?.cards).toEqual([
      'Your other cards with it:',
      'Amex Platinum · secondary. Not for rentals in Australia, Italy or New Zealand.',
      "Chase Freedom Flex · secondary. That's for rentals in the U.S.",
    ])
  })

  test('a pick with rental coverage of its own is named with it, and traded only for primary', () => {
    const costco = answer({
      query: 'Hertz 300',
      wallet: walletWith(['citi-costco-anywhere-visa', 'amex-gold']),
      today,
    })
    expect(costco.pick?.cardId).toBe('citi-costco-anywhere-visa')
    expect(costco.protections[0]).toMatchObject({
      label: 'Rental car coverage',
      line: 'Costco Anywhere Visa by Citi',
      trade: null,
    })
    expect(costco.protections[0]?.text).toMatch(
      /^Costco Anywhere Visa by Citi comes with rental car coverage\./,
    )
    expect(costco.protections[0]?.cards).toEqual([
      'Cards with it:',
      "Costco Anywhere Visa by Citi has it, but its terms on file don't say primary or secondary",
      'Amex Gold · secondary. Not for rentals in Australia, Italy or New Zealand.',
    ])
  })

  test('a covered card wins an exact tie, and the tie reason says only what’s on file', () => {
    const wallet = walletWith(['citi-double-cash', 'wells-fargo-active-cash'])
    const verizon = answer({ query: 'Verizon', wallet, today })
    expect(verizon.pick?.cardId).toBe('wells-fargo-active-cash')
    expect(verizon.protections[0]?.trade).toBeNull()
    expect(verizon.callouts).toContain(
      'Wells Fargo Active Cash wins the tie because it comes with cell phone protection.',
    )
    expect(verizon.rows.map((r) => r.card.id)).toContain('citi-double-cash')
    const tuition = answer({ query: 'Tuition 2000', wallet, today })
    expect(JSON.stringify(tuition.callouts)).not.toMatch(/also earns/)
    expect(tuition.rows.map((r) => r.card.id)).toEqual([
      tuition.pick?.cardId === 'citi-double-cash'
        ? 'wells-fargo-active-cash'
        : 'citi-double-cash',
    ])
    const hertz = answer({ query: 'Hertz', wallet, today })
    expect(hertz.pick?.cardId).toBe('wells-fargo-active-cash')
    expect(JSON.stringify(hertz)).not.toMatch(
      /doesn't have|has no|without (any )?coverage/,
    )
  })

  test('card pages say their protections in the answers’ short sentences', () => {
    expect(
      cardPage({ id: 'chase-sapphire-preferred', today }).protections[0]?.text,
    ).toBe(
      "Chase Sapphire Preferred comes with primary rental car coverage, up to $60,000. It pays before your own car insurance. Pay for the whole rental with it and decline the counter's collision waiver. For New York residents it's secondary inside the U.S.",
    )
    expect(
      cardPage({ id: 'wells-fargo-active-cash', today }).protections.map(
        (p) => p.text,
      ),
    ).toEqual([
      'Wells Fargo Active Cash comes with cell phone protection, up to $600 a claim with a $25 deductible. Pay the monthly bill with it.',
      "Wells Fargo Active Cash comes with secondary rental car coverage. It pays after your own car insurance. Pay for the whole rental with it and decline the counter's collision waiver.",
    ])
  })
})

describe('every-card answers give dollars when an amount is given', () => {
  test('the pick and each row say what the purchase earns', () => {
    const every = answer({ query: 'Hertz 200', scope: 'every', today })
    expect(every.pick?.detail).toMatch(/^\d+(\.\d+)?% back, about \$\d+\.\d\d$/)
    expect(every.rows[0]?.earned).toMatch(/^\$\d+\.\d\d$/)
    const yours = answer({
      query: 'Hertz 200',
      wallet: walletWith(['chase-sapphire-preferred', 'amex-gold']),
      today,
    })
    expect(yours.pick?.detail).toBe('2% back, about $4.00')
    expect(yours.rows[0]?.earned).toBe('$2.00')
    const none = answer({ query: 'Hertz', scope: 'every', today })
    expect(none.pick?.detail).toMatch(/^\d+(\.\d+)?% back$/)
    expect(none.rows[0]?.earned).toBeNull()
  })
})

describe('Best setups with a card already held', () => {
  test('a held card shows what it earns, never a first-year bonus', () => {
    const fresh = bestSetups({ today }).singles.find(
      (s) => s.key === 'citi-double-cash',
    )
    expect(fresh?.first).toMatch(/ahead in year one$/)
    const held = bestSetups({
      wallet: walletWith(['citi-double-cash']),
      today,
    }).singles.find((s) => s.key === 'citi-double-cash')
    expect(held?.cards[0]?.held).toBe(true)
    expect(held?.first).toBeNull()
    expect(held?.eligibility).toBeNull()
    expect(held?.lines.join(' ')).not.toMatch(/Welcome offer/)
  })
})

describe('a credit that pays once enrolled', () => {
  test('its line taps to mark it enrolled, and its row says why it ranks high', () => {
    const wallet = walletWith(['amex-platinum', 'citi-double-cash'])
    const before = answer({ query: 'Lululemon', wallet, today })
    expect(before.pick?.cardId).toBe('citi-double-cash')
    expect(before.enroll).toEqual([
      {
        cardId: 'amex-platinum',
        credit: 'lululemon',
        text: "Or Amex Platinum, if you've enrolled its Lululemon credit: $75 left this quarter.",
        button: "I've enrolled",
      },
    ])
    expect(before.callouts.join(' ')).not.toMatch(/if you've enrolled/)
    expect(before.rows.map((r) => [r.card.id, r.tag])).toEqual([
      ['amex-platinum', '$75 credit left'],
    ])
    const [line] = before.enroll
    const marked = ok(
      editCard({
        wallet,
        id: line?.cardId ?? '',
        edit: { credit: { tap: line?.credit ?? '', before: null } },
        today,
      }),
    )
    const after = answer({ query: 'Lululemon', wallet: marked, today })
    expect(after.pick?.cardId).toBe('amex-platinum')
    expect(after.enroll).toEqual([])
  })

  test('every card marks a held card whose credit is not set up', () => {
    const wallet = walletWith(['amex-platinum', 'citi-double-cash'])
    const every = answer({ query: 'Lululemon', wallet, scope: 'every', today })
    const platinum = every.credits.find((x) => x.card.id === 'amex-platinum')
    expect(platinum?.card.held).toBe(true)
    expect(platinum?.credit).toBe('lululemon')
    expect(platinum?.enroll).toBe("I've enrolled")
    expect(
      answer({ query: 'Lululemon', scope: 'every', today }).credits.every(
        (x) => x.enroll === null,
      ),
    ).toBe(true)
  })
})

test('every card stops saying enroll first once a held credit is marked', () => {
  const wallet = ok(
    editCard({
      wallet: walletWith(['amex-platinum']),
      id: 'amex-platinum',
      edit: { credit: { tap: 'lululemon', before: null } },
      today,
    }),
  )
  const platinum = answer({
    query: 'Lululemon',
    wallet,
    scope: 'every',
    today,
  }).credits.find((x) => x.card.id === 'amex-platinum')
  expect(platinum?.enroll).toBeNull()
  expect(platinum?.text).not.toMatch(/Enroll first/)
})

describe('Next card situations', () => {
  const casual = () =>
    walletWith([
      'chase-freedom-unlimited',
      'amex-blue-cash-everyday',
      'citi-double-cash',
    ])

  test('the reward chip starts on cash back when every saved card earns cash back', () => {
    expect(walletCards({ wallet: casual() }).kind).toBe('cash')
    expect(
      walletCards({ wallet: walletWith(['citi-double-cash', 'amex-gold']) })
        .kind,
    ).toBe('any')
    expect(walletCards({}).kind).toBe('any')
  })

  test('reward kinds are chips, and the figures are one chip', () => {
    const n = nextCard({ today })
    expect(n.chips.kinds.map((k) => k.label)).toEqual([
      'All',
      'Cash back',
      'Points',
    ])
    expect(n.chips.noFee).toBe('No fee')
    expect(n.about).toMatch(/2-year value/)
  })

  test("Next card's tools: setups, a comparison, a purchase, then the plans", () => {
    const { tools } = nextCard({ wallet: casual(), today })
    expect(tools.map((t) => [t.id, t.title, t.text])).toEqual([
      ['setups', 'Best setups', 'Top cards and pairs'],
      ['compare', 'Compare', 'Any two cards'],
      ['big', 'Big purchase', 'Offers it unlocks'],
      ['abroad', 'Trip planner', null],
      ['phone', 'Phone protection', null],
      ['rental', 'Rental car coverage', null],
    ])
    expect(nextCard({ today }).tools).toEqual(tools)
  })

  test("My wallet's Plans: Who pays? first, then a trip, phone, rental car and bills, each with the person's own card", () => {
    const plans = walletHome({ wallet: casual(), today }).plans
    expect(plans.title).toBe('Plans')
    expect(plans.tiles.map((t) => [t.id, t.title])).toEqual([
      ['who-pays', 'Who pays?'],
      ['trip', 'Trip planner'],
      ['phone', 'Phone protection'],
      ['rental', 'Rental car coverage'],
      ['bills', 'Bills'],
    ])
    expect(plans.tiles.find((t) => t.id === 'trip')?.value).toBe(
      'Double Cash · costs 1%',
    )
    expect(plans.tiles.find((t) => t.id === 'phone')?.value).toBe(
      'None of yours',
    )
    expect(plans.tiles.every((t) => t.flag === null)).toBe(true)
    const none = walletHome({ today }).plans
    expect(none.tiles.map(({ id, title }) => [id, title])).toEqual(
      plans.tiles.map(({ id, title }) => [id, title]),
    )
    expect(none.tiles.every((t) => t.value === null)).toBe(true)
  })

  test('international travel: the best card abroad, the fees, every no-fee card', () => {
    const t = travel({ wallet: casual(), today })
    expect(t.best?.card.id).toBe('citi-double-cash')
    expect(t.best?.fee).toBe('3% fee')
    expect(t.allCharge).not.toBeNull()
    expect(t.yours.every((r) => r.charges)).toBe(true)
    expect(t.picks.length).toBe(5)
    expect(t.picks.every((r) => r.fee === 'No foreign fee' && !r.charges)).toBe(
      true,
    )
    expect(t.picks.every((r) => !r.why.includes('..'))).toBe(true)
    expect(t.how.join(' ')).toMatch(/foreign transaction fee/)
    expect([t.modeLabel, t.modeLine, t.modeLineOn]).toEqual([
      "I'm abroad now",
      'Then every answer in the app counts foreign fees.',
      'Every answer in the app counts foreign fees.',
    ])

    const power = travel({
      wallet: walletWith(['chase-sapphire-preferred', 'citi-double-cash']),
      today,
    })
    expect(power.best?.card.id).toBe('chase-sapphire-preferred')
    expect(power.allCharge).toBeNull()
    expect(power.best?.kinds.some((k) => k.startsWith('Dining'))).toBe(true)
    expect(travel({ today }).best).toBeNull()
  })

  test('a kind of purchase that nets nothing abroad is no chip', () => {
    const t = travel({ wallet: casual(), today })
    expect([t.best, ...t.yours].flatMap((r) => r?.kinds ?? [])).not.toContain(
      'Dining 0%',
    )
  })

  test('rental coverage: which saved card and how, conditions apart', () => {
    const p = protection({
      id: 'rental',
      wallet: walletWith(['amex-gold', 'chase-sapphire-preferred']),
      today,
    })
    expect(p.yours[0]?.card.id).toBe('chase-sapphire-preferred')
    expect(p.yours[0]?.coverage).toBe('Primary')
    expect(p.yours[0]?.terms).toMatch(/\$60,000/)
    expect(p.everyOpen).toBe(false)
    expect(p.conditions.join(' ')).toMatch(/collision waiver/)
    expect(p.answer.query).toBe('Car rental')
    const traded = protection({
      id: 'rental',
      wallet: walletWith(['citi-double-cash', 'chase-sapphire-reserve']),
      today,
    })
    expect(traded.conditions).toEqual([
      "Chase Sapphire Reserve comes with primary rental car coverage, up to $75,000. It pays before your own car insurance. Pay for the whole rental with it and decline the counter's collision waiver. For New York residents it's secondary inside the U.S.",
    ])
    expect(
      answer({ query: p.answer.query, today }).protections.length,
    ).toBeGreaterThan(0)
  })

  test('phone protection: every card when none of theirs has it', () => {
    const p = protection({ id: 'phone', wallet: casual(), today })
    expect(p.yours).toEqual([])
    expect(p.none).not.toBeNull()
    expect(p.everyOpen).toBe(true)
    expect(p.every.length).toBeGreaterThan(0)
    expect(p.every.every((x) => x.terms !== '' || x.coverage !== null)).toBe(
      true,
    )
    expect(p.every.some((x) => x.business)).toBe(true)
    expect(answer({ query: p.answer.query, today }).title).toMatch(/phone/i)
    expect(protection({ id: 'phone', today }).none).toBeNull()
  })

  test('the cheat sheet abroad row opens travel with a fee badge, not a paragraph', () => {
    const home = walletHome({ wallet: casual(), today })
    const abroad = home.sheet?.rows.at(-1)
    expect(abroad?.travel).toBe(true)
    expect(abroad?.fee).toBe('3% fee')
    expect(abroad?.note).toBeNull()
    expect(home.sheet?.rows.slice(0, -1).every((r) => !r.travel)).toBe(true)
  })
})

describe('bills', () => {
  const casual = () =>
    walletWith([
      'chase-freedom-unlimited',
      'amex-blue-cash-everyday',
      'citi-double-cash',
    ])
  const picked = [
    { key: 'verizon', monthly: null },
    { key: 'comcast', monthly: null },
    { key: 'netflix', monthly: null },
  ]

  test('the picker is the site’s groups, as taps', () => {
    const s = bills({ picked: [{ key: 'verizon', monthly: null }], today })
    const phone = s.groups.find((g) => g.items.some((i) => i.key === 'verizon'))
    expect(phone?.count).toBe('1 picked')
    expect(phone?.items.find((i) => i.key === 'verizon')?.on).toBe(true)
    expect(phone?.items.at(-1)?.label).toBe('Something else')
    expect(s.rows).toHaveLength(1)
    expect(bills({ today }).rows).toEqual([])
  })

  test('the total names the everyday card as the rows do', () => {
    const s = bills({ wallet: casual(), picked, today })
    expect(s.total?.versus).toMatch(/all on Double Cash\b/)
  })

  test('picks the picker no longer offers drop out, once each', () => {
    const s = bills({
      picked: [
        { key: 'verizon', monthly: 80 },
        { key: 'verizon', monthly: null },
        { key: 'no-such-bill', monthly: null },
        'junk',
      ],
      today,
    })
    expect(s.picked).toEqual([{ key: 'verizon', monthly: 80 }])
  })

  test('each bill on a saved card, as billsAudit puts it, with the card to get', () => {
    const wallet = casual()
    const s = bills({ wallet, picked, today })
    expect(s.scope).toBe('yours')
    expect(s.canChooseScope).toBe(true)
    expect(s.single).toBeNull()
    const audit = billsAudit(
      catalog,
      WalletSchema.parse(wallet),
      picked.map((p) => ({ merchant: p.key, category: null, monthly: null })),
      { date: today },
    )
    expect(s.rows.map((r) => r.card?.id)).toEqual(
      audit.bills.map((b) => b.cardId),
    )
    const verizon = s.rows[0]
    expect(verizon?.amount?.label).toMatch(/^Typical, \$/)
    expect(verizon?.yearly).toMatch(/^\$\d+$/)
    expect(verizon?.toGet?.card.held).toBe(false)
    expect(verizon?.toGet?.gain).toMatch(/^\+\$\d+ a year$/)
    const netflix = s.rows[2]
    expect(netflix?.amount).toMatchObject({ label: 'Amount?', ask: true })
    expect(netflix?.yearly).toBeNull()
    expect(s.uncounted).toBe('One bill has no amount, so it isn’t counted.')
    expect(s.assumes.join(' ')).toMatch(/need an amount each/)
  })

  test('an amount given counts, and the menu can take it back', () => {
    const s = bills({
      wallet: casual(),
      picked: [{ key: 'netflix', monthly: 18 }],
      today,
    })
    expect(s.rows[0]?.amount).toMatchObject({
      label: '$18 a month',
      given: 18,
      ask: false,
      reset: 'Amount?',
    })
    expect(s.rows[0]?.yearly).not.toBeNull()
    expect(s.uncounted).toBeNull()
  })

  test('every card: one card for all of them, and no card to get', () => {
    const s = bills({ wallet: casual(), picked, scope: 'every', today })
    expect(s.scope).toBe('every')
    expect(s.single?.title).toBe('One card for all of them')
    expect(s.listTitle).toBe('Or a card for each bill')
    expect(s.rows.every((r) => r.toGet === null)).toBe(true)
    expect(bills({ picked, today }).canChooseScope).toBe(false)
  })

  test("every card: a card for each bill says the annual fees its total doesn't count", () => {
    const netflix = [{ key: 'netflix', monthly: 18 }]
    const s = bills({ picked: netflix, scope: 'every', today })
    const card = s.rows[0]?.card
    expect(card?.id).toBe('amex-blue-cash-preferred')
    expect(s.total?.fees).toBe(
      "Before the Amex Blue Cash Preferred's $95 annual fee.",
    )
    expect(
      bills({
        wallet: walletWith(['amex-blue-cash-preferred']),
        picked: netflix,
        scope: 'every',
        today,
      }).total?.fees,
    ).toBeNull()
    expect(
      bills({ wallet: casual(), picked: netflix, today }).total?.fees,
    ).toBeNull()
  })

  test('a bill on another card says how much more than the everyday card', () => {
    const s = bills({
      wallet: walletWith(['amex-blue-cash-preferred', 'citi-double-cash']),
      picked: [
        { key: 'verizon', monthly: null },
        { key: 'netflix', monthly: 18 },
      ],
      today,
    })
    expect(s.rows[0]?.versus).toBe('Your everyday card')
    expect(s.rows[1]?.versus).toMatch(/^\+\$\d+ vs\. Double Cash$/)
  })

  test('a phone bill shows phone protection', () => {
    const s = bills({
      wallet: walletWith(['capital-one-venture-x', 'citi-double-cash']),
      picked: [{ key: 'verizon', monthly: 100 }],
      today,
    })
    expect(s.rows[0]?.protections[0]?.kind).toBe('cell_phone')
  })

  test('rent names the cards that pay it, behind no ranking', () => {
    const s = bills({
      picked: [{ key: 'category:housing', monthly: null }],
      today,
    })
    expect(s.rows[0]?.card).toBeNull()
    expect(s.rows[0]?.amount).toBeNull()
    expect(s.rows[0]?.payers.length).toBeGreaterThan(0)
  })

  test('a bill’s answer opens Bills; a store that isn’t a bill doesn’t', () => {
    expect(answer({ query: 'Verizon', today }).bill?.key).toBe('verizon')
    expect(
      answer({ query: 'Verizon', wallet: casual(), today }).bill?.key,
    ).toBe('verizon')
    expect(answer({ query: 'Costco', today }).bill).toBeNull()
    expect(
      walletHome({ today }).plans.tiles.find((t) => t.id === 'bills')?.title,
    ).toBe('Bills')
  })
})

describe('travel answers count each card’s travel site', () => {
  const trip = () =>
    walletWith([
      'capital-one-venture-x',
      'amex-platinum',
      'chase-sapphire-preferred',
    ])

  test('hotels: the pick says its site, the card booked direct, and its credit behind a tap', () => {
    const a = answer({ query: 'hotels', wallet: trip(), today })
    expect(a.pick?.cardId).toBe('capital-one-venture-x')
    expect(a.pick?.detail).toBe('10% back')
    expect(a.pick?.reason).toBe('10x Capital One miles on hotels')
    expect(a.pick?.site).toBe(
      'Only for hotels booked through Capital One Travel.',
    )
    expect(a.pick?.siteLines).toEqual([
      'Booked direct or at the hotel: Chase Sapphire Preferred, 2%.',
    ])
    expect(a.pick?.siteCredit?.label).toBe('$300 Capital One Travel credit')
    expect(a.pick?.siteCredit?.lines).toHaveLength(2)
    expect(a.callouts.join(' ')).not.toMatch(/also gives|Booked direct/)
    expect(a.footer.join(' ')).not.toMatch(/on the whole booking/)
    expect(a.rows.map((r) => r.site)).toEqual([
      'Only for prepaid hotels booked through Chase Travel.',
      'Only for prepaid hotels booked through Amex Travel.',
    ])
    for (const r of a.rows) expect(r.why).not.toContain(r.site)
  })

  test('flights: booking direct wins a tie, and the site cards keep their reminders', () => {
    const a = answer({ query: 'flights', wallet: trip(), today })
    expect(a.pick?.cardId).toBe('amex-platinum')
    expect(a.pick?.site).toBeNull()
    expect(a.pick?.siteLines).toEqual([])
    expect(a.rows.every((r) => r.site?.startsWith('Only for'))).toBe(true)
  })

  test('every card: hotels go to the best site rate', () => {
    const a = answer({ query: 'hotels', today })
    expect(a.pick?.cardId).toBe('citi-strata-elite')
    expect(a.pick?.site).toBe('Only for hotels booked through Citi Travel.')
    expect(a.pick?.siteLines[0]).toMatch(/^Booked direct or at the hotel: /)
  })

  test('a named hotel stays booked direct, with the site that would earn more', () => {
    const a = answer({ query: 'Marriott', wallet: trip(), today })
    expect(a.pick?.cardId).toBe('chase-sapphire-preferred')
    expect(a.pick?.site).toBeNull()
    expect(a.pick?.siteLines).toEqual([
      'Booked through Capital One Travel instead, Capital One Venture X Rewards earns 10%.',
    ])
  })

  test('Card for here, a tapped kind and abroad stay booked direct', () => {
    const wallet = trip()
    const here = answer({ query: 'Hilton', wallet, today, whole: true })
    const kind = answer({
      query: 'Sunny Inn',
      wallet,
      today,
      kind: 'travel.hotels',
      kindFrom: 'picked',
    })
    const abroad = answer({ query: 'hotels', wallet, today, abroad: true })
    for (const a of [here, kind, abroad]) {
      expect(a.pick?.site).toBeNull()
      expect(a.pick?.siteLines).toEqual([])
      expect(a.rows.every((r) => r.site === null)).toBe(true)
    }
  })

  test('Siri says the site and the card for the desk', () => {
    expect(brief({ query: 'hotels', wallet: trip(), today }).spoken).toBe(
      'Use Capital One Venture X Rewards for hotels. It earns 10% back, only for hotels booked through Capital One Travel. At the hotel, Chase Sapphire Preferred, 2%.',
    )
    expect(
      brief({ query: 'car rental', wallet: trip(), today }).spoken,
    ).toMatch(
      /only for car rentals booked through Capital One Travel\. Booked direct, Chase Sapphire Preferred, 2%\.$/,
    )
    expect(brief({ query: 'hotels', wallet: trip(), today }).site).toBe(
      'Only for hotels booked through Capital One Travel.',
    )
  })

  test('Best setups name the lines a card counts through its site', () => {
    const s = bestSetups({ today })
    const sites = [...s.singles, ...s.pairs].flatMap((r) =>
      r.sites ? [r.sites] : [],
    )
    expect(sites.length).toBeGreaterThan(0)
    for (const line of sites) expect(line).toMatch(/^[A-Z][^→]* → \S/)
  })

  test('the Store tab’s quick picks search what the site does; a kind of purchase opens under its row’s label', () => {
    expect(home().everyday).toContainEqual({
      label: 'Flights & travel',
      query: 'Flights & travel',
    })
    expect(home().quick).toContain('Flights')
  })

  const NINE = [
    'amex-gold',
    'amex-blue-cash-preferred',
    'amex-platinum',
    'chase-sapphire-preferred',
    'chase-freedom-unlimited',
    'chase-prime-visa',
    'usbank-cash-plus',
    'citi-my-best-buy-visa',
    'sofi-unlimited-2',
  ]

  test.for([
    ['default point values', {}],
    ['Amex points at 1.7¢', { MR: 1.7 }],
  ] as const)(
    'every cheat-sheet row, its widget and Siri open an answer that names the row’s card, %s',
    ([, valuations]) => {
      const wallet = { ...(walletWith(NINE) as object), valuations }
      const sheet = walletHome({ wallet, today }).sheet
      const widget = widgets({ wallet, today }).sheets[0]
      expect(sheet?.rows.map((r) => r.label)).toEqual(
        widget?.rows.map((r) => r.label),
      )
      for (const [i, row] of (sheet?.rows ?? []).entries()) {
        const shown = widget?.rows[i]
        expect(shown?.query, row.label).toBe(row.query)
        expect(shown?.name, row.label).toBe(row.name)
        if (row.query === null) {
          expect(travel({ wallet, today }).best?.card.id).toBe(row.cardId)
          continue
        }
        const opened = answer({ query: row.query, wallet, today })
        expect(opened.pick?.cardId, row.label).toBe(row.cardId)
        expect(opened.pick?.site !== null, row.label).toBe(row.via !== null)
        expect(brief({ query: row.query, wallet, today }).name, row.label).toBe(
          opened.pick?.name,
        )
      }
      const flights = sheet?.rows.find((r) => r.label === 'Flights & travel')
      expect([flights?.query, flights?.cardId]).toEqual([
        'Flights & travel',
        'amex-platinum',
      ])
      for (const row of sheet?.rows ?? [])
        if (row.query !== null && !/\(/.test(row.label))
          expect(answer({ query: row.query, wallet, today }).title).toBe(
            row.label,
          )
      expect(
        answer({ query: 'Flights & travel', wallet, today }).pick?.cardId,
      ).toBe(answer({ query: 'Flights', wallet, today }).pick?.cardId)
    },
  )

  test.for([
    [['chase-freedom-flex', 'citi-double-cash'], 'Chase Travel', 'Travel'],
    [['capital-one-venture-x'], 'Capital One Travel', 'Travel'],
    [['citi-strata-premier'], 'Citi Travel', 'Travel'],
    [['amex-platinum'], 'Amex Travel', 'Travel'],
    [['usbank-cash-plus'], 'U.S. Bank Travel Center', 'Travel Center'],
    [
      ['capital-one-spark-cash'],
      'Capital One Business Travel',
      'Business Travel',
    ],
    [
      ['capital-one-venture-x-business'],
      'Capital One Business Travel',
      'Travel',
    ],
    [['discover-it-cash-back'], 'Capital One Travel', 'Travel'],
  ] as const)(
    "a widget row's travel site %j shortens to the site without its bank or a word the card's name ends with, never the card's name",
    ([cards, via, short]) => {
      const rows =
        widgets({ wallet: walletWith([...cards]), today }).sheets[0]?.rows ?? []
      const row = rows.find((r) => r.via === via)
      expect(row?.viaShort).toBe(short)
      expect(rows.filter((r) => r.via === null).map((r) => r.viaShort)).toEqual(
        rows.filter((r) => r.via === null).map(() => null),
      )
    },
  )

  test("the cheat sheet widget shortens the site before it cuts the card's name", async () => {
    const source = await readFile(
      'ios/earnrate/Shared/SheetViews.swift',
      'utf8',
    )
    const lines =
      /ViewThatFits\(in: \.horizontal\) \{\s*(nameLine[\s\S]*?)\n\s*\}/
        .exec(source)?.[1]
        ?.split('\n')
        .map((l) => l.trim())
    expect(lines).toEqual([
      'nameLine(art: true, whole: true, site: row.via)',
      'nameLine(art: row.via == nil, whole: true, site: row.via)',
      'nameLine(art: true, whole: true, site: row.viaShort ?? row.via)',
      'nameLine(art: row.via == nil, whole: true, site: row.viaShort ?? row.via)',
      'nameLine(art: true, whole: false, site: row.viaShort ?? row.via)',
    ])
  })
})

describe('the app says it in figures, with the sentences a tap away', () => {
  test('a card not held, or held alone, says what its fee figure is against', () => {
    const alone = cardFeeCheck({
      id: 'amex-gold',
      today,
      wallet: { version: 1, cards: [{ id: 'amex-gold' }] },
    })
    expect(alone.basis?.held).toBe(true)
    expect(alone.view?.against).toBeNull()
    expect(alone.view?.resultNote).toBe('next to a no-fee 2% card')
    const notHeld = cardFeeCheck({ id: 'amex-gold', today })
    expect(notHeld.basis?.held).toBe(false)
    expect(notHeld.view?.sentence).toMatch(/, using all 4 credits \(/)
    expect(cardFeeCheck({ id: 'citi-double-cash', today })).toMatchObject({
      basis: null,
      view: null,
    })
  })

  test('a held fee card with credits folds "Credits you use" into its fee section, and a tap there saves as card settings does', () => {
    const wallet = {
      version: 1,
      cards: [{ id: 'amex-gold' }, { id: 'citi-double-cash' }],
    }
    const page = cardPage({ id: 'amex-gold', wallet, today, feeWorth: false })
    expect(page.creditUse?.title).toBe('Credits you use')
    expect(page.creditUse?.summary).toBe('None')
    const settings = cardSettings({ id: 'amex-gold', wallet, today }).credits
    expect(page.creditUse?.tiles).toEqual(settings?.tiles)
    expect(page.creditUse?.summary).toBe(settings?.summary)

    const [first, second] = page.creditUse?.tiles ?? []
    let saved: unknown = wallet
    for (const tile of [first, second]) {
      saved = ok(
        editCard({
          wallet: saved,
          id: 'amex-gold',
          edit: { credit: { tap: String(tile?.id), before: null } },
          today,
        }),
      )
    }
    const after = cardPage({ id: 'amex-gold', wallet: saved, today })
    const yearly = after.creditUse?.tiles
      .filter((t) => t.answer === 'used')
      .map((t) => Number(t.worth?.replace(/[^\d]/g, '')))
      .reduce((a, b) => a + b, 0)
    expect(after.creditUse?.summary).toBe(
      `2 of ${String(page.creditUse?.tiles.length)} · ${wholeDollars(yearly ?? 0)}/yr`,
    )
    expect(
      cardSettings({ id: 'amex-gold', wallet: saved, today }).credits?.tiles,
    ).toEqual(after.creditUse?.tiles)
    const legend = cardFeeCheck({ id: 'amex-gold', wallet: saved, today }).view
      ?.legend
    expect(legend?.find((x) => x.kind === 'credits')?.value).toBe(
      wholeDollars(yearly ?? 0),
    )
  })

  test('a card not held, a held fee card without credits, and a held no-fee card get no "Credits you use" row', () => {
    const wallet = {
      version: 1,
      cards: [
        { id: 'amex-gold' },
        { id: 'citi-double-cash' },
        { id: 'capital-one-venture' },
      ],
    }
    for (const id of [
      'amex-platinum',
      'citi-double-cash',
      'capital-one-venture',
    ])
      expect(cardPage({ id, wallet, today }).creditUse, id).toBeNull()
    const venture = cardFeeCheck({
      id: 'capital-one-venture',
      wallet,
      today,
    })
    expect(venture.basis?.credits).toEqual([])
    expect(venture.view?.credits).toBeNull()
    expect(venture.view?.marks).toBeNull()
    expect(venture.view?.legend.map((x) => x.kind)).not.toContain('credits')
  })

  test("a kind of purchase shows its category as a chip, with what doesn't count a tap away", () => {
    const a = answer({ query: 'Groceries $80', today })
    expect(a.amount).toBe('$80')
    expect(a.scopeChip).toEqual({
      category: 'grocery.supermarket',
      label: 'Supermarkets',
      info: "Ranks purchases at supermarkets; superstores and warehouse clubs don't count.",
    })
    expect(answer({ query: 'Whole Foods', today }).scopeChip).toBeNull()
  })

  test('cards that need a membership are rows, and the rest of the footer folds away', () => {
    const a = answer({ query: 'Groceries', scope: 'every', today })
    expect(a.memberRows.length).toBeGreaterThan(0)
    for (const m of a.memberRows) {
      expect(m.membership).not.toMatch(/^If you have/)
      expect(m.rate).toMatch(/%$/)
    }
    expect(a.assumesTitle).toBe('How this is worked out')
    expect(a.footer).toEqual(expect.arrayContaining(a.assumes))
    expect(a.assumes.some((x) => x.startsWith('With a '))).toBe(false)
  })

  test('Best setups says its basis in a chip and lists membership cards as rows', () => {
    const s = bestSetups({ today })
    expect(s.about).toMatch(/^A year · about \$[\d,]+\/mo typical$/)
    expect(s.memberRows.length).toBeGreaterThanOrEqual(s.members.length)
    for (const m of s.memberRows) expect(m.net).toMatch(/^\+?\$/)
  })

  test('Best setups put a plus before every yearly figure that nets something', () => {
    const s = bestSetups({ today })
    const figures = [...s.singles, ...s.pairs, ...s.memberRows].map(
      (r) => r.net,
    )
    expect(figures.length).toBeGreaterThan(0)
    for (const net of figures) {
      const dollars = Number(net.replace(/[^\d]/g, ''))
      expect(net).toMatch(dollars > 0 ? /^\+\$[\d,]+$/ : /^\$0$/)
    }
  })

  test('notification offer titles match their Settings switches', async () => {
    const swift = await readFile(
      'ios/earnrate/earnrate/NotificationOffers.swift',
      'utf8',
    )
    const settings = walletSettings({})
    const titles = swift.slice(
      swift.indexOf('private var title:'),
      swift.indexOf('private var line:'),
    )
    for (const [kind, label] of Object.entries({
      store: home().nudges.toggle,
      deadlines: settings.reminders.label,
      changes: settings.cardChanges.label,
      news: settings.announcements.label,
    }))
      expect(titles).toContain(`case .${kind}: "${label}"`)
  })

  test("settings footers are one line and where it's worked out, with only what they don't say a tap away", () => {
    const s = walletSettings({})
    for (const x of [s.reminders, s.cardChanges])
      expect(x.short.split(' ').length).toBeLessThanOrEqual(10)
    for (const x of [s.reminders, s.cardChanges])
      expect(x.footer.length).toBeGreaterThan(x.short.length)
    const nudges = home().nudges
    expect(nudges.privacy).toBe('earnrate never gets your location')
    for (const more of [
      s.reminders.footer,
      s.cardChanges.footer,
      nudges.footer,
      nudges.autoFooter,
    ])
      expect(more).not.toMatch(/never gets|nothing is sent|never to earnrate/)
  })

  test('a fee card asks for its fee date by name, with why a tap away', () => {
    const a = cardSettings({
      wallet: walletWith(['amex-gold']),
      id: 'amex-gold',
      today,
    }).anniversary
    expect(a?.label).toBe('Renewal date')
    expect(a?.why).toMatch(/^When its annual fee posts/)
  })
})

describe('at most four notifications a day', () => {
  const day = '2026-12-07'
  const send = (
    log: NoticeLog | undefined,
    kind: Parameters<typeof notice>[0]['kind'],
    id?: string,
    today = day,
  ) => notice({ log, today, kind, ...(id === undefined ? {} : { id }) })
  const fill = (n: number, kind: 'nudge' | 'change' = 'nudge') => {
    let log: NoticeLog | undefined
    for (let i = 0; i < n; i++) {
      const sent = send(log, kind, `changes.${String(i)}`)
      expect(sent.send).toBe('now')
      log = sent.log
    }
    return log
  }

  test('four go at once, and a fifth nudge or better-card note is dropped', () => {
    expect(NOTICES_A_DAY).toBe(4)
    const full = fill(4)
    expect(send(full, 'nudge')).toMatchObject({ send: 'drop', log: full })
    expect(send(full, 'note').send).toBe('drop')
  })

  test('a card change or offer past the limit waits for the next day', () => {
    const full = fill(4)
    const waits = send(full, 'change', 'changes.2026.12.07.1')
    expect(waits).toMatchObject({ send: 'wait', on: '2026-12-08' })
    const offer = send(waits.log, 'offer', 'offer.amex-gold')
    expect(offer).toMatchObject({ send: 'wait', on: '2026-12-08' })
    // The waiting ones count on their day.
    const next = send(offer.log, 'nudge', undefined, '2026-12-08')
    expect(next.send).toBe('now')
    expect(send(next.log, 'nudge', undefined, '2026-12-08').send).toBe('now')
    const fourth = send(next.log, 'nudge', undefined, '2026-12-08')
    expect(send(fourth.log, 'nudge', undefined, '2026-12-08').send).toBe('drop')
  })

  test('a waiting day keeps room for its reminders; the next waits a day more', () => {
    let log = fill(4)
    const days: (string | null)[] = []
    for (const id of ['a', 'b', 'c', 'd']) {
      const r = send(log, 'offer', `offer.${id}`)
      days.push(r.on)
      log = r.log
    }
    expect(days).toEqual([
      '2026-12-08',
      '2026-12-08',
      '2026-12-08',
      '2026-12-09',
    ])
    const booked = noticeMornings({
      log,
      today: day,
      mornings: [{ id: 'reminder.day-2026-12-08', day: '2026-12-08' }],
    }).log
    expect(booked.booked.filter((b) => b.day === '2026-12-08')).toHaveLength(4)
  })

  test('the same offer told again replaces its wait', () => {
    const full = fill(4)
    const once = send(full, 'offer', 'offer.amex-gold').log
    const twice = send(once, 'offer', 'offer.amex-gold').log
    expect(twice.booked.filter((b) => b.id === 'offer.amex-gold')).toHaveLength(
      1,
    )
    const nextDay = send(twice, 'offer', 'offer.amex-gold', '2026-12-08')
    expect(nextDay.send).toBe('now')
    expect(nextDay.log.booked).toEqual([])
  })

  test('an Apple Pay question about a purchase always goes, and counts', () => {
    const full = fill(4)
    const asked = send(full, 'question')
    expect(asked.send).toBe('now')
    expect(asked.log.sent).toBe(5)
    const early = send(fill(3), 'question').log
    expect(send(early, 'change', 'changes.x')).toMatchObject({
      send: 'wait',
      on: '2026-12-08',
    })
  })

  test('the count starts over each day, and past days are forgotten', () => {
    const full = fill(4)
    const waited = send(full, 'change', 'changes.y').log
    const tomorrow = send(waited, 'nudge', undefined, '2026-12-08')
    expect(tomorrow.send).toBe('now')
    expect(tomorrow.log).toMatchObject({ day: '2026-12-08', sent: 1 })
    const later = send(tomorrow.log, 'nudge', undefined, '2026-12-09')
    expect(later.log).toEqual({ day: '2026-12-09', sent: 1, booked: [] })
    expect(send(undefined, 'nudge').log).toEqual({
      day,
      sent: 1,
      booked: [],
    })
    expect(send({ junk: true } as never, 'nudge').send).toBe('now')
  })

  test("a morning's reminders hold a place, and today's stays once set", () => {
    const set = noticeMornings({
      log: undefined,
      today: day,
      mornings: [
        { id: 'reminder.day-2026-12-07', day },
        { id: 'reminder.day-2026-12-10', day: '2026-12-10' },
      ],
    }).log
    let log = set
    for (let i = 0; i < 3; i++) log = send(log, 'nudge').log
    expect(send(log, 'nudge').send).toBe('drop')
    // Worked out again later today, after this morning's arrived: today's
    // stays, Dec 10's moves to Dec 11.
    const again = noticeMornings({
      log,
      today: day,
      mornings: [{ id: 'reminder.day-2026-12-11', day: '2026-12-11' }],
    }).log
    expect(again.booked.map((b) => b.day)).toEqual(['2026-12-07', '2026-12-11'])
    expect(send(again, 'nudge').send).toBe('drop')
    const twice = noticeMornings({
      log: again,
      today: day,
      mornings: [{ id: 'reminder.day-2026-12-07', day }],
    }).log
    expect(twice.booked.filter((b) => b.day === day)).toHaveLength(1)
  })
})

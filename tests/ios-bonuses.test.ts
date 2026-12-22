import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog, loadTaxPayments } from '../src/data/load.ts'
import { LIFE_EVENTS } from '../src/engine/life-events.ts'
import { offerNews, watchOffer } from '../src/engine/offer-watch.ts'
import {
  PICKER_TEXT,
  rankedOffers,
  reachesMinimum,
  usualMonths,
} from '../src/engine/welcome-offers.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { pageContext } from '../scripts/pages/context.ts'
import { lifeEventPage } from '../scripts/pages/life-events.ts'
import {
  bigPurchase,
  cardPage,
  cardSettings,
  nextCard,
  offerNews as appOfferNews,
  reminders,
  useCatalog,
  walletHome,
  watchOffer as appWatchOffer,
} from '../ios/engine/entry.ts'

const today = '2026-11-19'
let catalog: Catalog

beforeAll(async () => {
  catalog = await loadCatalog()
  useCatalog(catalog)
})

const wallet = (extra: Record<string, unknown>) => ({
  version: 1,
  valuations: {},
  memberships: [],
  cards: [],
  ...extra,
})

describe('a big purchase coming up', () => {
  test('before an amount is tapped it asks for one, with every event but taxes', () => {
    const s = bigPurchase({ today })
    expect(s.prompt).toBe(PICKER_TEXT.none)
    expect(s.rows).toEqual([])
    expect(s.count).toBeNull()
    expect(s.events.map((e) => e.id)).toEqual(
      LIFE_EVENTS.filter((e) => e.taxes !== true).map((e) => e.slug),
    )
    expect(s.events.some((e) => e.id === 'taxes')).toBe(false)
    const usual = usualMonths(rankedOffers(catalog, today).personal)
    expect(s.months.find((m) => m.on)?.value).toBe(usual)
    expect(nextCard({ today }).tools.find((t) => t.id === 'big')?.title).toBe(
      s.title,
    )
  })

  test('ranks the offers an amount unlocks on the bonus less the first-year fee, as the site does', () => {
    const s = bigPurchase({ today, amount: 25000, months: 12, all: true })
    const site = rankedOffers(catalog, today).personal.filter((o) =>
      reachesMinimum(o, 25000, 12),
    )
    expect(s.rows.map((r) => r.card.id)).toEqual(site.map((o) => o.cardId))
    expect(s.count).toBe(
      `${String(site.length)} of ${String(rankedOffers(catalog, today).personal.length)} ${PICKER_TEXT.reach}`,
    )
    expect(s.leftOutTitle).toBeNull()
    expect(s.rows[0]?.worth).toMatch(
      /^Worth \$[\d,]+.*(, \$[\d,]+ after the \$[\d,]+ first-year fee|, no fee the first year).*\.$/,
    )
    expect(s.leftOut).toBeNull()
    const small = bigPurchase({ today, amount: 1000, months: 1 })
    expect(small.rows.length).toBeLessThan(s.rows.length)
    expect(small.rows.length).toBeLessThanOrEqual(10)
  })

  test('leaves out a card held and one its issuer rules out, and says how many and why', () => {
    const s = bigPurchase({
      today,
      amount: 25000,
      months: 12,
      all: true,
      wallet: wallet({
        cards: [{ id: 'amex-gold' }],
        past_cards: [
          { id: 'chase-sapphire-preferred', bonus_received: '2026-03' },
        ],
      }),
    })
    const ids = s.rows.map((r) => r.card.id)
    expect(ids).not.toContain('amex-gold')
    expect(ids).not.toContain('chase-sapphire-preferred')
    expect(s.leftOut).toMatch(
      /^Leaves out \d+ offers you likely can't get now:/,
    )
    const left = Number(/^Leaves out (\d+)/.exec(s.leftOut ?? '')?.[1])
    expect(s.leftOutTitle).toBe(`${String(left)} offers left out`)
    const all = rankedOffers(catalog, today).personal.length
    expect(s.count).toBe(
      `${String(s.rows.length)} of ${String(all - left)} ${PICKER_TEXT.reach}`,
    )
    expect(s.leftOut).toContain('you have the Amex Gold')
    expect(s.leftOut).toContain('Sapphire Preferred')
  })

  test('keeps an offer whose rule needs a month, with its note and the month to ask for', () => {
    const s = bigPurchase({
      today,
      amount: 25000,
      months: 12,
      all: true,
      wallet: wallet({ past_cards: [{ id: 'chase-freedom-unlimited' }] }),
    })
    const row = s.rows.find((r) => r.card.id === 'chase-freedom-unlimited')
    expect(row?.note).toMatch(/Chase/)
    expect(row?.ask?.ask.cardId).toBe('chase-freedom-unlimited')
    expect(s.leftOut).toBeNull()
  })

  test('an event says where its purchases code, as its /welcome-offers page does', async () => {
    const ctx = pageContext(catalog, { today, dataVersion: 'test' })
    const tax = await loadTaxPayments()
    const text = (html: string) =>
      html
        .replace(/<[^>]+>/g, '')
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
    for (const event of LIFE_EVENTS.filter((e) => e.taxes !== true)) {
      const page = lifeEventPage(
        ctx,
        event,
        rankedOffers(catalog, today),
        { category: () => null, store: () => null },
        () => today,
        tax,
      ).html
      const app = bigPurchase({ today, event: event.slug }).event
      if (!app) throw new Error(event.slug)
      expect(app.name).toBe(event.name)
      expect(app.answer).toBe(
        text(/<p class="answer">(.*?)<\/p>/s.exec(page)?.[1] ?? ''),
      )
      const table = /<table class="compare">.*?<\/table>/s.exec(page)?.[0] ?? ''
      const rows = [...table.matchAll(/<tr><th scope="row">(.*?)<\/tr>/gs)].map(
        (m) => text((m[1] ?? '').replace(/<\/t[hd]><td>/g, '|')),
      )
      expect(
        app.rows.map(
          (r) =>
            `${r.label}|${r.codes}|${r.card === null ? '—' : `${r.card} ${r.rate ?? ''}`}`,
        ),
      ).toEqual(rows.map((r) => r.replace(/<\/td>$/, '')))
      const notes =
        /<\/table><\/div><ul class="change-notes">(.*?)<\/ul>/s.exec(page)?.[1]
      expect(app.notes).toEqual(
        notes === undefined
          ? []
          : [...notes.matchAll(/<li>(.*?)<\/li>/gs)].map((m) =>
              text(m[1] ?? ''),
            ),
      )
    }
  })
})

describe('welcome bonus pace', () => {
  const tracked = (spent: number) =>
    wallet({
      cards: [{ id: 'amex-gold', bonus: { opened: '2026-10-01', spent } }],
    })

  test('settings say what is left, by when, a month, and on pace', () => {
    const pace = cardSettings({ wallet: tracked(3000), id: 'amex-gold', today })
      .bonus?.pace
    expect(pace?.behind).toBe(false)
    expect(pace?.text).toMatch(
      /^\$[\d,]+ to go by Apr 1, 2027, about \$[\d,]+ a month\. You're on pace\.$/,
    )
  })

  test('nothing is said about pace before any spending, or a few days short of a steady pace', () => {
    const fresh = wallet({
      cards: [{ id: 'amex-gold', bonus: { opened: '2026-11-13', spent: 0 } }],
    })
    for (const w of [fresh, tracked(2000)]) {
      const pace = cardSettings({ wallet: w, id: 'amex-gold', today }).bonus
        ?.pace
      expect(pace?.behind).toBe(false)
      expect(pace?.text).toMatch(
        /^\$[\d,]+ to go by \w+ \d+, 2027, about \$[\d,]+ a month\.$/,
      )
      const row = walletHome({ wallet: w, today }).todo.find(
        (t) => t.cardId === 'amex-gold' && t.focus === 'bonus',
      )
      expect(row?.pace?.text).toMatch(/^About \$[\d,]+ a month$/)
    }
  })

  test('settings and the to-do say when spending is behind pace', () => {
    const w = tracked(200)
    const pace = cardSettings({ wallet: w, id: 'amex-gold', today }).bonus?.pace
    expect(pace?.behind).toBe(true)
    expect(pace?.text).toMatch(/You're behind pace\.$/)
    const row = walletHome({ wallet: w, today }).todo.find(
      (t) => t.cardId === 'amex-gold' && t.focus === 'bonus',
    )
    expect(row?.pace?.behind).toBe(true)
    expect(row?.pace?.text).toMatch(/^About \$[\d,]+ a month, behind pace$/)
  })

  test('the reminder two weeks before the deadline says the pace that morning', () => {
    const r = reminders({ wallet: tracked(3000), today }).reminders.find(
      (x) => x.cardId === 'amex-gold' && x.focus === 'bonus',
    )
    expect(r?.remindOn).toBe('2027-03-18')
    expect(r?.body).toMatch(/about \$[\d,]+ a week\. You're behind pace\.$/)
  })

  test('a met bonus says the spending is done instead of a pace', () => {
    const met = wallet({
      cards: [
        { id: 'amex-gold', bonus: { opened: '2026-10-01', spent: 9000 } },
      ],
    })
    const spend = catalog.cards.find((c) => c.id === 'amex-gold')?.welcome_offer
      ?.spend
    expect(
      cardSettings({ wallet: met, id: 'amex-gold', today }).bonus?.pace,
    ).toEqual({
      text: `You've spent the $${spend?.toLocaleString('en-US') ?? ''} this bonus needs.`,
      behind: false,
    })
  })
})

describe('watching an offer', () => {
  const card = (id: string) => {
    const found = catalog.cards.find((c) => c.id === id)
    if (!found) throw new Error(id)
    return found
  }

  test('a card page offers it for a card with a public offer the person does not hold', () => {
    expect(cardPage({ id: 'chase-aeroplan', today }).watch?.label).toBe(
      'Tell me when this offer goes up',
    )
    expect(
      cardPage({
        id: 'chase-aeroplan',
        today,
        wallet: wallet({ cards: [{ id: 'chase-aeroplan' }] }),
      }).watch,
    ).toBeNull()
  })

  test('the same offer again is no news', () => {
    const w = watchOffer(catalog, card('chase-aeroplan'), today)
    expect(w.value).toBeGreaterThan(0)
    const { news, watched } = offerNews(catalog, [w], today)
    expect(news).toEqual([])
    expect(watched).toEqual([w])
  })

  test('an offer worth more than at the last look is news once', () => {
    const w = {
      ...watchOffer(catalog, card('chase-aeroplan'), today),
      value: 1,
    }
    const first = offerNews(catalog, [w], today)
    expect(first.news).toHaveLength(1)
    expect(first.news[0]?.cardId).toBe('chase-aeroplan')
    expect(first.news[0]?.title).toBe('Chase Air Canada Aeroplan')
    expect(first.news[0]?.body).toMatch(
      /^Its public offer went up: [\d,]+ Aeroplan points after/,
    )
    const again = offerNews(catalog, first.watched, today)
    expect(again.news).toEqual([])
    const lower = { ...first.watched[0], value: 1 } as (typeof first.watched)[0]
    expect(offerNews(catalog, [lower], today).news).toEqual([])
  })

  test('an offer that changed to the highest recorded says so', () => {
    const w = {
      ...watchOffer(catalog, card('amex-delta-skymiles-gold'), today),
      terms: 'an older offer',
    }
    const { news } = offerNews(catalog, [w], today)
    expect(news[0]?.body).toMatch(
      /^Its public offer is now .*, the highest earnrate has recorded\.$/,
    )
  })

  test('an offer back after none is news', () => {
    const w = {
      ...watchOffer(catalog, card('chase-aeroplan'), today),
      value: null,
      terms: null,
    }
    expect(offerNews(catalog, [w], today).news[0]?.body).toMatch(
      /^It has a public offer again: /,
    )
  })

  test('the app engine keeps what it is given and answers in the same shape', () => {
    const w = appWatchOffer({ id: 'chase-aeroplan', today })
    expect(appOfferNews({ watched: [w], today })).toEqual({
      news: [],
      watched: [w],
    })
  })
})

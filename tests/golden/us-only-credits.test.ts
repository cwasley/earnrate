import { beforeAll, describe, expect, test } from 'vitest'
import { answer as iosAnswer, useCatalog } from '../../ios/engine/entry.ts'
import { loadCatalog } from '../../src/data/load.ts'
import { creditAt } from '../../src/engine/credits.ts'
import { ALL_PERSONAL_CARDS, exploreCards } from '../../src/engine/explore.ts'
import { recommend } from '../../src/engine/recommend.ts'
import { formatRecommendation } from '../../src/format/recommendation.ts'
import { resolvePlace } from '../../src/merchants/resolve.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { WalletSchema, type Wallet } from '../../src/schema/wallet.ts'

const goldenTest = test
const DATE = '2026-12-14'
const GOLD = 'amex-gold'
const PLATINUM = 'amex-platinum'
const BOTH = [GOLD, PLATINUM]

let catalog: Catalog
beforeAll(async () => {
  catalog = await loadCatalog()
  useCatalog(catalog)
})

const wallet = (
  cards: { id: string; enrolled?: string[] }[] | string[],
): Wallet =>
  WalletSchema.parse({
    cards: cards.map((c) => (typeof c === 'string' ? { id: c } : c)),
  })

const ask = (
  w: Wallet,
  merchant: string,
  country: string,
  amount: number | null = null,
  on: Catalog = catalog,
) => {
  const purchase = { merchant, amount, channel: null, date: DATE, country }
  const rec = recommend(on, w, purchase, resolvePlace(on, merchant, null), {
    today: DATE,
  })
  return { rec, text: formatRecommendation(rec, purchase, on) }
}

const everyCard = (merchant: string, country: string) =>
  exploreCards(
    catalog,
    {
      merchant,
      category: null,
      amount: null,
      channel: null,
      date: DATE,
      country,
    },
    { filters: ALL_PERSONAL_CARDS, memberships: [], valuations: {} },
  )

describe('a credit its issuer limits to the U.S. covers nothing abroad', () => {
  for (const store of ['Uber', 'Uber Eats'])
    goldenTest(
      `Amex Gold and Platinum at ${store} in the UK: no Uber Cash covers it, counted or led on`,
      () => {
        const { rec, text } = ask(wallet(BOTH), store, 'GB')
        expect(rec.balance).toBeNull()
        expect(rec.creditLead).toBeNull()
        expect(rec.ranked.every((r) => r.credit === null)).toBe(true)
        expect(rec.ranked.some((r) => r.leadsOnCredit)).toBe(false)
        expect(text).not.toMatch(/covers/)
        expect(text).not.toMatch(/Uber Cash (left|pays)/)

        const paid = ask(wallet(BOTH), store, 'GB', 30)
        expect(paid.rec.balance).toBeNull()
        for (const r of paid.rec.ranked) {
          expect(r.credit).toBeNull()
          expect(r.charged).toBe(30)
        }
        expect(paid.text).not.toMatch(/Uber Cash/)
      },
    )

  for (const store of ['Uber', 'Uber Eats'])
    goldenTest(
      `Amex Gold and Platinum at ${store} in the U.S.: Uber Cash still covers it`,
      () => {
        const { rec, text } = ask(wallet(BOTH), store, 'US')
        expect(rec.balance?.text).toMatch(
          /^Your Uber Cash covers up to \$45 this month/,
        )
        expect(text).toContain('Your Uber Cash covers up to $45 this month')

        const paid = ask(wallet(BOTH), store, 'US', 30)
        expect(paid.rec.ranked[0]?.credit?.dollars).toBe(30)
        expect(paid.rec.ranked[0]?.charged).toBe(0)
      },
    )

  goldenTest(
    'every-card answers abroad list no Gold or Platinum Uber Cash; at home they do',
    () => {
      const ids = (country: string) =>
        everyCard('Uber', country).credits.map(
          (c) => `${c.cardId} ${c.creditId}`,
        )
      expect(ids('US')).toEqual(
        expect.arrayContaining([`${GOLD} uber-cash`, `${PLATINUM} uber-cash`]),
      )
      expect(ids('GB')).not.toContain(`${GOLD} uber-cash`)
      expect(ids('GB')).not.toContain(`${PLATINUM} uber-cash`)
    },
  )

  goldenTest('the iPhone app abroad says no Uber Cash covers it', () => {
    const app = JSON.stringify(
      iosAnswer({
        query: 'Uber',
        wallet: { cards: BOTH.map((id) => ({ id })) },
        abroad: true,
        today: DATE,
      }),
    )
    expect(app).not.toMatch(/Uber Cash/)
  })

  goldenTest(
    'a U.S.-only credit that needs enrolling gets no "enroll" line abroad',
    () => {
      const perks = catalog.perks
      if (!perks) throw new Error('no perks')
      const limited: Catalog = {
        ...catalog,
        perks: {
          ...perks,
          us_only_credits: [
            ...(perks.us_only_credits ?? []),
            {
              card: GOLD,
              credit: 'dunkin',
              evidence: [{ url: 'https://example.com', quote: 'in the U.S.' }],
            },
          ],
        },
      }
      const home = ask(wallet([GOLD]), "Dunkin'", 'US', null, limited)
      expect(home.text).toMatch(/enroll with American Express/)
      const away = ask(wallet([GOLD]), "Dunkin'", 'GB', null, limited)
      expect(away.text).not.toMatch(/Dunkin' credit/)
      expect(away.text).not.toMatch(/enroll/)

      const enrolled = wallet([{ id: GOLD, enrolled: ['dunkin'] }])
      const [held] = enrolled.cards
      const card = limited.cards.find((c) => c.id === GOLD)
      if (!held || !card) throw new Error('no Gold')
      const dunkin = resolvePlace(limited, "Dunkin'", null)
      expect(creditAt(limited, card, held, dunkin, DATE, 'US')).not.toBeNull()
      expect(creditAt(limited, card, held, dunkin, DATE, 'GB')).toBeNull()
      const paid = ask(enrolled, "Dunkin'", 'GB', 10, limited)
      expect(paid.rec.ranked[0]?.credit).toBeNull()
    },
  )
})

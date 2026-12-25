import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { abroadPage } from '../scripts/pages/abroad.ts'
import { pageContext } from '../scripts/pages/context.ts'
import { yourCards } from '../site/abroad/your-cards-html.ts'
import { loadCatalog } from '../src/data/load.ts'
import { COMMON_TRIPS, COUNTRIES } from '../src/engine/countries.ts'
import { ABROAD } from '../src/engine/recommend.ts'
import { tripPlan } from '../src/engine/trip.ts'
import { cardText } from '../src/format/card-text.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { ROOT } from './helpers.ts'

const TODAY = '2026-12-03'
const catalog = await loadCatalog()
const wallet = (...ids: string[]) =>
  WalletSchema.parse({ version: 1, cards: ids.map((id) => ({ id })) })
const shown = (ids: string[], country: string) =>
  yourCards(catalog, wallet(...ids), country, TODAY)
const text = (html: string) =>
  html
    .replace(/<svg.*?<\/svg>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')

const THREE = ['amex-gold', 'chase-sapphire-preferred', 'citi-double-cash']

describe('your cards on /abroad', () => {
  test("names the engine's best card there, its network and its foreign fee", () => {
    const plan = tripPlan(catalog, {
      wallet: wallet(...THREE),
      country: 'JP',
      today: TODAY,
    })
    const { html, status } = shown(THREE, 'JP')
    expect(html).toContain('Your best card in Japan')
    const first = /href="\/cards\/([^"]+)"/.exec(html)?.[1]
    expect(first).toBe(plan.best?.cardId)
    const card = catalog.cards.find((c) => c.id === first)
    expect(card?.foreign_transaction_fee).toBe(0)
    expect(text(html)).toMatch(/(American Express|Amex|Visa) · No foreign fee/)
    expect(status).toMatch(/^Your best card in Japan: .+, \S+$/)
  })

  test('packs a card for what it earns the most on, and marks the backup', () => {
    const html = text(shown(THREE, 'JP').html)
    expect(html).toContain('Also pack')
    expect(html).toContain('Dining')
    expect(html).toContain('Backup')
  })

  test('with no country picked, answers for anywhere abroad and prints no code', () => {
    const { html } = shown(THREE, ABROAD)
    expect(html).toContain('Your best card abroad')
    expect(html).not.toContain('ZZ')
  })

  test('says a country with its "the"', () => {
    expect(shown(THREE, 'GB').html).toContain('Your best card in the U.K.')
    expect(shown(THREE, 'NL').html).toContain('in the Netherlands')
  })

  test('a card that costs more than it earns says so, never a minus', () => {
    const { html } = shown(['citi-double-cash'], 'IT')
    expect(html).toContain('<span data-cost>Costs 1%</span>')
    expect(html).toContain('3% foreign fee')
    expect(html).toContain(
      'Every card here charges a foreign transaction fee abroad.',
    )
    expect(html).toContain('Your only card: no backup on another network.')
    expect(text(html)).not.toMatch(/[-−]\d/)
  })

  test("rental car coverage follows the country's terms on file", () => {
    expect(text(shown(['wells-fargo-active-cash'], 'IE').html)).toMatch(
      /Rental car coverage in Ireland .*doesn't cover rental cars there\./,
    )
    const preferred = text(shown(['chase-sapphire-preferred'], 'JP').html)
    expect(preferred).toMatch(/Rental car coverage in Japan Primary /)
  })

  // Each card alone, and beside one whose own secondary coverage the engine's
  // sentence then mentions too; anywhere, in Japan, and in every country a
  // bank's terms name.
  test('every condition the engine gives with rental coverage is on the page', () => {
    const rentals = catalog.protections?.car_rental ?? []
    const { shortName } = cardText(catalog)
    const countries = new Set([
      ABROAD,
      'JP',
      ...rentals.flatMap((r) => [
        ...(r.not_in ?? []),
        ...(r.not_in_part ?? []),
      ]),
    ])
    expect(countries.size).toBeGreaterThan(2)
    for (const { card } of rentals)
      for (const ids of [[card], [...new Set(['amex-gold', card])]])
        for (const country of countries) {
          const car = tripPlan(catalog, {
            wallet: wallet(...ids),
            country,
            today: TODAY,
            nameOf: shortName,
          }).coverage.find((c) => c.kind === 'car_rental')
          const note = car?.note
          if (!car || !note) continue
          const html = text(
            shown(ids, country).html.replace(/<\/?a\b[^>]*>/g, ''),
          )
          const conditions =
            car.cardId === null
              ? note.text
              : note.text.replace(note.lead ?? '', '')
          for (const sentence of conditions.trim().split(/(?<=\.)\s+/))
            expect(html, `${ids.join(' + ')} in ${country}`).toContain(sentence)
          if (car.coverage !== null)
            expect(html).toMatch(new RegExp(`${car.coverage} `, 'i'))
        }
  })

  test('a card that covers only business rentals says so beside its limit', () => {
    for (const id of [
      'chase-ink-business-cash',
      'chase-ink-business-unlimited',
      'chase-united-business',
      'chase-united-club-business',
    ]) {
      const { html } = shown(['amex-gold', id], 'JP')
      const [above = '', how = ''] = html.split('<details')
      expect(text(above)).toMatch(
        /Primary .+ · up to \$60,000\. That's when you rent for business\./,
      )
      expect(text(how)).toContain('Pay for the whole rental with it')
      expect(text(how)).not.toContain('rent for business')
    }
  })

  test('a wallet with nothing to use abroad gets no pick', () => {
    const { html } = shown(['kohls-rewards-visa'], 'MX')
    expect(html).toContain('None of your cards can be used')
    expect(html).not.toContain('Your best card')
  })

  test('says what it assumed, how sure it is and what earnrate has no data on', () => {
    const html = text(shown(THREE, 'JP').html)
    const how = html.slice(html.indexOf('How this is worked out'))
    expect(how).toContain('ranked after its foreign transaction fee')
    expect(how).toContain('This is a sure answer.')
    expect(how).toContain(
      'earnrate has no data on where each network is taken abroad.',
    )
  })

  test('every card named is linked, and no id or class says which', () => {
    for (const ids of [THREE, ['wells-fargo-active-cash'], ['amex-gold']])
      for (const country of ['JP', 'IE', 'GB', 'IT', ABROAD]) {
        const { html } = shown(ids, country)
        const unlinked = text(html.replace(/<a\b.*?<\/a>/g, ''))
        for (const id of ids) {
          const name = catalog.cards.find((c) => c.id === id)?.name ?? id
          expect(unlinked).not.toContain(name)
          for (const [, value] of html.matchAll(/\s(?:id|class)="([^"]*)"/g))
            expect(value).not.toContain(id)
        }
      }
  })

  test('every listed country gives an answer', () => {
    for (const c of COUNTRIES)
      expect(shown(['amex-gold'], c.code).html).toContain(
        `Your best card in ${c.the ? 'the ' : ''}`,
      )
  })
})

describe("/abroad's place for them", () => {
  const page = abroadPage(
    pageContext(catalog, { today: TODAY, dataVersion: 'test' }),
    () => TODAY,
  ).html
  const start = page.indexOf('<div id="your-cards"')
  const box = page.slice(start, page.indexOf('</script>', start))

  test('is hidden until the browser finds a saved wallet', () => {
    expect(start).toBeGreaterThan(-1)
    expect(box).toContain('<div data-when="none"></div>')
    expect(box).toContain('<div data-when="other" hidden>')
    expect(start).toBeLessThan(page.indexOf('ranked by what each earns abroad'))
  })

  test('offers the common places as taps and every other in one picker', () => {
    const taps = [
      ...box.matchAll(/type="radio" name="country" value="(\w\w)"/g),
    ].map((m) => m[1])
    expect(taps).toEqual([...COMMON_TRIPS])
    const rest = [...box.matchAll(/<option value="(\w\w)"/g)].map((m) => m[1])
    expect([...taps, ...rest].sort()).toEqual(
      COUNTRIES.map((c) => c.code).sort(),
    )
    expect(box).not.toMatch(/<form\b/)
  })

  test("the picker has the site's shared dropdown rule", () => {
    const shared = /^select \{[^}]*\}/m.exec(
      readFileSync(path.join(ROOT, 'site/app/app.css'), 'utf8'),
    )?.[0]
    expect(shared).toBeDefined()
    expect(page).toContain(shared)
    expect(page).toContain('select:focus-visible {')
  })
})

import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { buildPages, answerAndRanking } from './pages-helpers.ts'

describe('category answers on March 15, 2027', () => {
  let out = ''

  beforeAll(async () => {
    out = mkdtempSync(path.join(tmpdir(), 'earnrate-pages-activation-'))
    await buildPages(out, '', '2027-03-15')
  }, 420_000)

  afterAll(() => {
    rmSync(out, { recursive: true, force: true })
  })

  test('a category answer whose top card needs activation says so in one clause', () => {
    const activated = readdirSync(path.join(out, 'best'))
      .map((file) => ({ file, ...answerAndRanking(out, file) }))
      .filter((p) => p.answer.includes(' after activating it with '))
    expect(activated.length).toBeGreaterThan(0)
    for (const { file, answer, ranking } of activated) {
      expect(answer, file).toMatch(
        /: [\d.]+% after activating it with [^,.]+(, up to \$[\d,]+ a [a-z ]+)?(, through [A-Z][a-z]{2} \d{1,2}, \d{4})?\./,
      )
      expect(answer, file).not.toContain('Requires activation')
      expect(ranking, file).toContain('Requires activation with')
    }
  })

  test('the supermarket no-fee summary excludes Freedom Flex after activation closes', () => {
    const { answer } = answerAndRanking(out, 'groceries.html')
    expect(answer).toContain(
      'With no annual fee, <strong>Discover it Cash Back</strong> earns 5%.',
    )
  })

  test('a rotating card lists a quarter that ended after the ones to come', () => {
    for (const id of ['chase-freedom-flex', 'discover-it-cash-back']) {
      const html = readFileSync(path.join(out, 'cards', `${id}.html`), 'utf8')
      const headings = [
        ...html.matchAll(
          /<h3>(This quarter|Next quarter|Coming up|Ended|Every quarter)/g,
        ),
      ].map((m) => m[1] ?? '')
      expect(headings[0], id).toBe('This quarter')
      expect(headings.slice(-2), id).toEqual(['Ended', 'Every quarter'])
    }
  })

  test('a rate kept to named companies is one line that names them', () => {
    const page = (file: string) => readFileSync(path.join(out, file), 'utf8')
    const card = page('cards/amex-business-platinum.html')
    expect(
      card.match(/<strong>Shipping and couriers at named companies/g),
    ).toHaveLength(2)
    expect(card).toContain(
      '<li>Only at UPS, FedEx, USPS, Auctane, DHL, Worldwide Express and Old Dominion Freight Line</li>',
    )
    expect(card).not.toContain('Feb 16, 2027')
    expect(page('best/verizon.html')).toContain(
      'Cards whose terms name Verizon',
    )
    expect(page('best/xfinity-mobile.html')).not.toContain(
      'Cards whose terms name Xfinity Mobile',
    )
  })
})

import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { ABOUT_EVEN_DOLLARS, aboutEvenGap } from '../src/engine/compare.ts'
import {
  feeCall,
  feeCallVerdict,
  feeVerdict,
} from '../src/engine/fee-verdict.ts'
import { feeWorthKit } from '../src/engine/fee-worth.ts'
import { feeYearFigure, feeYearResult } from '../src/engine/text.ts'
import { WalletCardSchema } from '../src/schema/wallet.ts'
import { cardFeeWorth, useCatalog } from '../ios/engine/entry.ts'
// The day the design's figures were read.
const TODAY = '2026-12-07'

const catalog = await loadCatalog()
useCatalog(catalog)
const cardOf = (id: string) => {
  const card = catalog.cards.find((c) => c.id === id)
  if (!card) throw new Error(id)
  return card
}

function verdictOf(id: string, enrolled: string[] | null = null) {
  const held =
    enrolled === null ? null : WalletCardSchema.parse({ id, enrolled })
  const w = feeWorthKit(
    catalog,
    TODAY,
    {},
    held === null ? [] : [held],
  ).feeWorth(cardOf(id))
  if (w === null) return null
  return feeVerdict(catalog, w, TODAY, {}, held)
}

describe('fee verdict', () => {
  test('Amex Gold depends on its credits: none, the biggest until the fee is covered, all', () => {
    const v = verdictOf('amex-gold')
    expect(v?.kind).toBe('if-credits')
    expect(v?.verdict).toBe('Worth it if you use the credits')
    const needed = Math.round(v?.creditsNeeded ?? 0)
    expect(v?.figure).toMatch(/^\$\d+ ahead$/)
    expect(v?.figure).toBe(v?.rows[2]?.value.replace(/^About /, ''))
    expect(v?.figureNote).toBe('a year with its credits')
    expect(v?.creditsLine).toBe(
      `$${String(needed)} of $424 in credits a year matches a no-fee card`,
    )
    expect(v?.meter).toEqual({
      max: 424,
      mark: needed,
      fill: 0,
      maxLabel: '$424',
    })
    expect(v?.rows.map((r) => [r.label, r.tone])).toEqual([
      ['Use none', 'weak'],
      ['Use Uber and Grubhub', 'plain'],
      ['Use them all', 'good'],
    ])
    expect(v?.rows[0]?.value).toBe(
      `Costs about $${String(needed)} vs. the best no-fee card`,
    )
    expect(v?.rows[1]?.value).toBe('About even')
    expect(v?.rows[2]?.value).toMatch(/^About \$\d+ ahead$/)
    expect(v?.typical).toMatch(
      /^A year, on typical spending of about \$[\d,]+ a month on supermarkets, restaurants, flights and hotels\.$/,
    )
    expect(v?.counted[0]).toMatch(
      /^Compared with the .+, the best of \d+ no-fee personal cards/,
    )
    expect(v?.counted).toContain(
      "Credits at face value: Uber $120, Grubhub $120, Resy $100 and Dunkin' $84. They're worth that only if you'd spend at those places anyway.",
    )
    expect(v?.sentence).toMatch(
      /^At typical spending the Amex Gold nets about \$\d+ a year more than the best no-fee card, the .+, after its \$325 fee if you use its credits\. It costs about \$\d+ a year more without them, so it takes about \$\d+ of its \$424 in credits a year, such as Uber and Grubhub, to come out even\.$/,
    )
    expect(v?.headline).toMatch(
      /^Nets about \$\d+ a year more than the best no-fee card if you use its credits$/,
    )
  })

  test('a card that earns the same as the best no-fee card names its fee once', () => {
    const v = verdictOf('amex-platinum')
    expect(v?.kind).toBe('if-credits')
    expect(Math.round(v?.creditsNeeded ?? 0)).toBe(895)
    expect(v?.sentence).toMatch(
      /^At typical spending the Amex Platinum nets about \$[\d,]+ a year more than the best no-fee card, the .+, after its \$895 fee if you use its credits\. On earning alone it matches that card, so you'd need to use the fee's worth of its \$[\d,]+ in credits a year, such as .+\.$/,
    )
    expect(v?.sentence.match(/\$895/g)).toHaveLength(1)
  })

  test('a card with one credit names it once, as "its $300 credit"', () => {
    const v = verdictOf('capital-one-venture-x')
    expect(v?.verdict).toBe('Worth it if you use the credit')
    const needed = Math.round(v?.creditsNeeded ?? 0)
    expect(v?.creditsLine).toBe(
      `$${String(needed)} of its $300 credit a year matches a no-fee card`,
    )
    expect(v?.sentence).toMatch(
      /^At typical spending the Capital One Venture X Rewards nets about \$\d+ a year more than the best no-fee card, the .+, after its \$395 fee if you use its credit\. It costs about \$\d+ a year more without it, so it takes about \$\d+ of its \$300 credit a year to come out even\.$/,
    )
    expect(v?.headline).toMatch(
      /^Nets about \$\d+ a year more than the best no-fee card if you use its credit$/,
    )
  })

  test('Amex Gold held with Uber and Grubhub marked used reads like its middle row', () => {
    const v = verdictOf('amex-gold', ['uber-cash', 'dining'])
    expect(v?.held).toBe(true)
    expect(v?.kind).toBe('even')
    expect(v?.verdict).toBe('About even for you')
    expect(v?.figure).toMatch(/^\$\d+ ahead$/)
    expect(v?.figureNote).toBe('a year, with the credits you use')
    expect(v?.headline).toBe(
      'Comes out about even with the best no-fee card counting the credits you use',
    )
    expect(v?.meter?.fill).toBe(240)
    expect(v?.rows).toEqual([])
    expect(v?.sentence).toMatch(
      /^With the credits you've marked used \(\$240 a year\), at typical spending the Amex Gold comes out about even with/,
    )
  })

  test('a held card that earns the same as the best no-fee card, nothing marked, names its fee once', () => {
    const v = verdictOf('amex-platinum', [])
    expect(v?.held).toBe(true)
    expect(v?.sentence).toMatch(
      /^With no credits marked used, at typical spending the Amex Platinum earns about the same as the best no-fee card, the .+, so its \$895 fee isn't covered until you mark the credits you use\.$/,
    )
    expect(v?.sentence.match(/\$895/g)).toHaveLength(1)
  })

  test('a card with no credits that earns the same as the best no-fee card names its fee once, held or not', () => {
    for (const enrolled of [null, []]) {
      const v = verdictOf('bank-of-america-atmos-rewards-business', enrolled)
      expect(v?.kind).toBe('not')
      expect(v?.sentence).toMatch(
        /^At typical spending the Atmos Rewards Visa Signature Business earns about the same as the best no-fee card, the .+, so its \$195 fee isn't covered\.$/,
      )
      expect(v?.sentence.match(/\$195/g)).toHaveLength(1)
      expect(v?.headline).toMatch(
        /^Costs about \$\d+ a year more than the best no-fee card$/,
      )
    }
  })

  test('a held card with credits marked used still says what it costs after its fee', () => {
    const v = verdictOf('amex-platinum', ['resy', 'uber-one'])
    expect(v?.sentence).toMatch(
      /^With the credits you've marked used \(\$[\d,]+ a year\), at typical spending the Amex Platinum costs about \$[\d,]+ a year more than the best no-fee card, the .+, after its \$895 fee\.$/,
    )
  })

  test('Amex Gold held with nothing marked counts no credits', () => {
    const v = verdictOf('amex-gold', [])
    expect(v?.verdict).toBe('Not worth it for you')
    expect(v?.figure).toMatch(/^Costs about \$\d+$/)
    expect(v?.figureNote).toBe('a year, with no credits marked used')
    expect(v?.headline).toMatch(
      /^Costs about \$\d+ a year more than the best no-fee card$/,
    )
    expect(v?.meter?.fill).toBe(0)
  })

  test('Blue Cash Preferred is worth it before its credit', () => {
    const v = verdictOf('amex-blue-cash-preferred')
    expect(v?.kind).toBe('worth')
    expect(v?.verdict).toBe('Worth it')
    expect(v?.tone).toBe('good')
    expect(v?.figure).toMatch(/^\$\d+ ahead$/)
    expect(v?.figureNote).toBe('a year with its Disney+ credit')
    expect(v?.sentence).toMatch(
      /^At typical spending the Amex Blue Cash Preferred nets about \$\d+ a year more than the best no-fee card, the .+, after its \$95 fee if you use its Disney\+ credit, and about \$\d+ if you don't\.$/,
    )
    expect(v?.meter).toBeNull()
    expect(v?.creditsLine).toBeNull()
    expect(v?.rows).toEqual([])
  })

  test('Autograph Journey is not worth it, even with its credit', () => {
    const v = verdictOf('wells-fargo-autograph-journey')
    expect(v?.kind).toBe('not')
    expect(v?.verdict).toBe('Not worth it')
    expect(v?.tone).toBe('weak')
    expect(v?.figure).toMatch(/^Costs about \$\d+$/)
    expect(v?.figureNote).toMatch(/^a year, even with its .+ credit$/)
    expect(v?.rows).toEqual([])
  })

  test('about even only for a gap that rounds to under $25 a year, either way', () => {
    expect(ABOUT_EVEN_DOLLARS).toBe(25)
    expect(aboutEvenGap(24.4)).toBe(true)
    expect(aboutEvenGap(-24.4)).toBe(true)
    expect(aboutEvenGap(24.5)).toBe(false)
    expect(aboutEvenGap(-37)).toBe(false)
    const delta = verdictOf('amex-delta-skymiles-platinum')
    expect(delta?.kind).toBe('not')
    expect(delta?.verdict).toBe('Not worth it')
    expect(delta?.figureNote).toBe('a year, even with its credits')
    expect(delta?.sentence).toMatch(
      /^At typical spending the Delta SkyMiles Platinum American Express costs about \$\d+ a year more than the best no-fee card, the .+, after its \$350 fee, even if you use its credits\.$/,
    )
    expect(delta?.headline).toMatch(
      /^Costs about \$\d+ a year more than the best no-fee card even if you use its credits$/,
    )
    const gold = verdictOf('amex-business-gold')
    expect(gold?.rows.map((r) => r.value)).toEqual([
      expect.stringMatching(/^Costs about \$\d+ vs\. the best no-fee card$/),
      expect.stringMatching(/^About \$\d+ ahead$/),
      expect.stringMatching(/^About \$\d+ ahead$/),
    ])
    expect(gold?.rows[1]?.tone).toBe('good')
  })

  test('a no-fee card has no fee question', () => {
    expect(verdictOf('citi-double-cash')).toBeNull()
  })

  test('figures never carry a minus', () => {
    expect(feeYearFigure(17.4)).toBe('$17 ahead')
    expect(feeYearFigure(-105)).toBe('Costs about $105')
    expect(feeYearResult(-220.6, false)).toBe('Costs about $221')
    expect(feeYearResult(-246.5, false)).toBe('Costs about $247')
    expect(feeYearFigure(-246.5)).toBe('Costs about $247')
    for (const id of catalog.cards.map((c) => c.id)) {
      const v = verdictOf(id)
      if (v?.kind === 'even') expect(aboutEvenGap(v.net), id).toBe(true)
      for (const r of v?.rows ?? [])
        if (r.value === 'About even') expect(aboutEvenGap(r.net), id).toBe(true)
      if (v?.kind !== 'if-credits' || !v.sentence.includes('costs about '))
        continue
      const figure = /^Costs about (\$[\d,]+) /.exec(v.rows[0]?.value ?? '')
      expect(v.sentence, id).toContain(`costs about ${figure?.[1] ?? '?'} a`)
    }
    expect(feeYearResult(19, true)).toBe('About even')
    expect(feeYearResult(203.4, false)).toBe('About $203 ahead')
  }, 60_000)

  test('the rule: whole dollars, $25 either way, and the credits only when every one is counted', () => {
    expect(feeCall(124.6, 0, 100, false)).toEqual({
      kind: 'worth',
      ifCredits: false,
      net: 25,
    })
    expect(feeCall(124.4, 0, 100, false).kind).toBe('even')
    expect(feeCall(75.4, 0, 100, false).kind).toBe('not')
    expect(feeCall(75.6, 0, 100, false).kind).toBe('even')
    const strata = feeCall(88, 100, 95, true)
    expect(strata).toEqual({ kind: 'worth', ifCredits: true, net: 93 })
    expect(feeCallVerdict(strata, 1, false)).toBe(
      'Worth it if you use the credit',
    )
    expect(feeCallVerdict(feeCall(88, 100, 95, false), 1, true)).toBe(
      'Worth it for you',
    )
    expect(feeCallVerdict(feeCall(-28, 200, 150, true), 1, false)).toBe(
      'About even',
    )
  })

  test('cards whose verdict follows the figure with every credit counted', () => {
    const read = (id: string) => {
      const v = verdictOf(id)
      return [v?.verdict, v?.figure]
    }
    expect(read('citi-strata-premier')[0]).toBe(
      'Worth it if you use the credit',
    )
    for (const id of [
      'amex-hilton-honors-surpass',
      'amex-marriott-bonvoy-business',
      'bilt-obsidian',
      'chase-ink-business-preferred',
      'amex-delta-skymiles-gold',
      'amex-marriott-bonvoy-brilliant',
    ])
      expect(read(id)[0], id).toBe('About even')
    const strata = verdictOf('citi-strata-premier')
    expect(strata?.sentence).toMatch(
      /^At typical spending the Citi Strata Premier nets about \$\d+ a year more than the best no-fee card, the .+, after its \$95 fee if you use its credit, and comes out about even without it\.$/,
    )
    expect(strata?.headline).toMatch(
      /^Nets about \$\d+ a year more than the best no-fee card if you use its credit$/,
    )
  })

  test("every fee card's verdict and figure are the iPhone card page's as it opens", () => {
    for (const card of catalog.cards) {
      if ((card.annual_fee ?? 0) <= 0) continue
      const v = verdictOf(card.id)
      const view = cardFeeWorth({ id: card.id, today: TODAY }).view
      expect(v === null, card.id).toBe(view === null)
      if (v === null || view === null) continue
      expect([v.verdict, v.figure], card.id).toEqual([
        view.verdict,
        view.figure,
      ])
    }
  }, 60_000)
})

import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { ABOUT_EVEN_DOLLARS, aboutEvenGap } from '../src/engine/compare.ts'
import { feeVerdict } from '../src/engine/fee-verdict.ts'
import { feeWorthKit } from '../src/engine/fee-worth.ts'
import { feeYearFigure, feeYearResult } from '../src/engine/text.ts'
import { WalletCardSchema } from '../src/schema/wallet.ts'
// The day the design's figures were read.
const TODAY = '2026-12-07'

const catalog = await loadCatalog()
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
    expect(v?.figure).toBe(`$${String(needed)} of $424`)
    expect(v?.figureNote).toBe('in credits a year covers the $325 fee')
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
      /^At typical spending the Amex Gold costs about \$\d+ a year more than the best no-fee card, the .+, after its \$325 fee, unless you use about \$\d+ of its \$424 in credits a year, such as Uber and Grubhub\.$/,
    )
  })

  test('a card that earns the same as the best no-fee card names its fee once', () => {
    const v = verdictOf('amex-platinum')
    expect(v?.kind).toBe('if-credits')
    expect(Math.round(v?.creditsNeeded ?? 0)).toBe(895)
    expect(v?.sentence).toMatch(
      /^At typical spending the Amex Platinum earns about the same as the best no-fee card, the .+, so its \$895 fee is covered only if you use that much of its \$[\d,]+ in credits a year, such as .+\.$/,
    )
    expect(v?.sentence.match(/\$895/g)).toHaveLength(1)
  })

  test('Amex Gold held with Uber and Grubhub marked used reads like its middle row', () => {
    const v = verdictOf('amex-gold', ['uber-cash', 'dining'])
    expect(v?.held).toBe(true)
    expect(v?.kind).toBe('even')
    expect(v?.verdict).toBe('About even for you')
    expect(v?.figure).toMatch(/^\$\d+ ahead$/)
    expect(v?.figureNote).toBe('a year, with the credits you use')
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
    expect(v?.meter?.fill).toBe(0)
  })

  test('Blue Cash Preferred is worth it before its credit', () => {
    const v = verdictOf('amex-blue-cash-preferred')
    expect(v?.kind).toBe('worth')
    expect(v?.verdict).toBe('Worth it')
    expect(v?.tone).toBe('good')
    expect(v?.figure).toMatch(/^\$\d+ ahead$/)
    expect(v?.figureNote).toBe('a year, even before its Disney+ credit')
    expect(v?.meter).toBeNull()
    expect(v?.rows).toEqual([])
  })

  test('Autograph Journey is not worth it, even with its credit', () => {
    const v = verdictOf('wells-fargo-autograph-journey')
    expect(v?.kind).toBe('not')
    expect(v?.verdict).toBe('Not worth it')
    expect(v?.tone).toBe('weak')
    expect(v?.figure).toMatch(/^Costs about \$\d+$/)
    expect(v?.figureNote).toMatch(
      /^a year\. Still about \$\d+ short with its .+ credit$/,
    )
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
    expect(delta?.figureNote).toMatch(
      /^a year\. Still about \$\d+ short with its credits$/,
    )
    expect(delta?.sentence).toMatch(
      /^At typical spending the Delta SkyMiles Platinum American Express costs about \$\d+ a year more than the best no-fee card, the .+, after its \$350 fee, still about \$\d+ short if you use its credits\.$/,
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
})

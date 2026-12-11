import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../../src/data/load.ts'
import {
  additionText,
  additionTo,
  typicalInput,
} from '../../src/engine/card-vs-card.ts'
import { beforeFeeText, yearTexts } from '../../src/engine/next-card-text.ts'
import { twoYearText, withWelcomeBonusText } from '../../src/engine/text.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'

const goldenTest = test
const catalog = await loadCatalog()
const DATE = '2026-12-06'

const card = (id: string) => {
  const found = catalog.cards.find((c) => c.id === id)
  if (!found) throw new Error(`no card ${id}`)
  return found
}

describe('#57 a welcome bonus is named only where it counts, and an equal year is said once', () => {
  goldenTest(
    "#57a a card added beside another whose minimum spend isn't reached says why the bonus isn't counted and what it costs once",
    () => {
      const savor = WalletSchema.parse({ cards: [{ id: 'capital-one-savor' }] })
      const { lines } = typicalInput(catalog)
      const add = additionTo(catalog, savor, card('amex-platinum'), lines, DATE)
      if (!add) throw new Error('no addition')
      const text = additionText(add, 'your Savor', 'Platinum Card')
      expect(text.join(' ')).not.toMatch(/welcome bonus,/)
      expect(text[1]).toMatch(
        /^The \$[\d,]+ minimum in \d+ months is more than typical spending, so the bonus isn't counted\. It costs about \$[\d,]+ a year after its fee\.$/,
      )
      expect(text[1]?.match(/\$866/g)).toHaveLength(1)
    },
  )

  goldenTest(
    '#57b a counted bonus still leads with it and splits the two years',
    () => {
      const gold = WalletSchema.parse({ cards: [{ id: 'amex-gold' }] })
      const { lines } = typicalInput(catalog)
      const add = additionTo(
        catalog,
        gold,
        card('chase-sapphire-preferred'),
        lines,
        DATE,
      )
      if (!add) throw new Error('no addition')
      expect(
        additionText(add, 'your Amex Gold', 'Sapphire Preferred')[1],
      ).toMatch(
        /^With its welcome bonus, about \$[\d,]+ ahead over the first two years \(\$[\d,]+ the first year, then /,
      )
    },
  )

  goldenTest('#57c two years that are the same figure are said once', () => {
    expect(
      twoYearText({ yearOne: -395, yearTwo: -395, twoYears: -791 }, 395),
    ).toBe('costs about $395 a year after its fee')
    expect(twoYearText({ yearOne: 137, yearTwo: 137, twoYears: 274 })).toBe(
      'about $137 ahead each year',
    )
    expect(twoYearText({ yearOne: 137, yearTwo: 137, twoYears: 274 }, 95)).toBe(
      'about $137 ahead each year after its fee',
    )
    const out = { reachable: false, weeks: 40 }
    expect(
      withWelcomeBonusText(
        { yearOne: -395, yearTwo: -395, twoYears: -791, minimumSpend: out },
        { spend: 5000, months: 3 },
        true,
        395,
      ),
    ).toBe(
      "The $5,000 minimum in 3 months is more than typical spending, so the bonus isn't counted. It costs about $395 a year after its fee.",
    )
    expect(yearTexts(-866, -866)).toEqual(['costs $866 each year'])
    expect(yearTexts(-84, 262)).toEqual([
      'costs $84 in year one',
      '$262 ahead in year two',
    ])
  })
})

describe('#58 what a card adds before its fee reads plainly', () => {
  goldenTest('#58a a fee card that earns nothing more says so in words', () => {
    expect(beforeFeeText(0.3)).toBe(
      'It earns no more than your cards before its fee.',
    )
    expect(beforeFeeText(40)).toBe('$40 more back a year before its fee.')
  })
})

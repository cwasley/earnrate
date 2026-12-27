import { afterEach, describe, expect, test } from 'vitest'
import { WALLET_ENV_VAR } from '../src/brand.ts'
import { run } from '../src/cli/run.ts'
import { TODAY } from './golden/fixtures.ts'
import { text } from './helpers.ts'
import { closeClients, connect, walletCopy } from './mcp-helpers.ts'

afterEach(closeClients)

async function call(
  wallet: string,
  name: string,
  args: Record<string, unknown> = {},
): Promise<string> {
  const client = await connect(await walletCopy(wallet))
  return text(await client.callTool({ name, arguments: args }))
}

async function cli(wallet: string, argv: string[]): Promise<string> {
  let out = ''
  await run(argv, {
    env: { [WALLET_ENV_VAR]: await walletCopy(wallet) },
    stdout: (s) => {
      out += s
    },
    stderr: () => undefined,
    today: TODAY,
  })
  return out
}

describe('an answer from every card says so', () => {
  test('best_cards_for with no saved cards', async () => {
    const out = await call('cards: []\n', 'best_cards_for', {
      category: 'grocery.supermarket',
    })
    expect(out).toContain('Ranked from every card earnrate knows.')
  })

  test('best_cards_for beside a saved wallet', async () => {
    const out = await call('cards:\n  - id: amex-gold\n', 'best_cards_for', {
      category: 'grocery.supermarket',
    })
    expect(out).toContain(
      'Ranked from every card earnrate knows, not just your saved cards.',
    )
  })

  test('earnrate best', async () => {
    const out = await cli('cards: []\n', ['best', 'groceries'])
    expect(out).toContain('Ranked from every card earnrate knows.')
  })
})

describe('what a kind of purchase ranks goes under its title', () => {
  test.each([
    ['zoo', 'Zoos\nRanks purchases at zoos.\n\n'],
    ['bowling', 'Bowling\nRanks purchases at bowling alleys.\n\n'],
  ])('best_card_for_purchase with "%s"', async (merchant, lead) => {
    const out = await call(
      'cards:\n  - id: citi-double-cash\n',
      'best_card_for_purchase',
      { merchant },
    )
    expect(out).toContain(lead)
  })
})

describe('a list a filter narrowed never says it is from every card', () => {
  test.each([
    { issuer: 'chase' },
    { noAnnualFee: true },
    { business: true },
    { kind: 'cash' },
  ])('best_cards_for with %o', async (filter) => {
    const client = await connect(await walletCopy('cards: []\n'))
    const result = await client.callTool({
      name: 'best_cards_for',
      arguments: { category: 'grocery.supermarket', ...filter },
    })
    expect(text(result)).not.toContain('from every card')
    const notes = (result.structuredContent as { notes?: string[] }).notes
    expect(notes?.join(' ') ?? '').not.toContain('from every card')
  })

  test.each([
    [['--issuer', 'chase', '--no-fee']],
    [['--issuer', 'chase']],
    [['--no-fee']],
    [['--business']],
    [['--cash']],
  ])('earnrate best groceries 100 %j', async (flags) => {
    const out = await cli('cards: []\n', ['best', 'groceries', '100', ...flags])
    expect(out).toContain('1. ')
    expect(out).not.toContain('from every card')
  })
})

test('a row that costs money abroad says its dollars are a cost', async () => {
  const out = await call('cards: []\n', 'best_card_for_purchase', {
    merchant: 'dinner',
    amount: 80,
    country: 'FR',
    cards: [
      { cardId: 'chase-prime-visa' },
      { cardId: 'amex-blue-cash-preferred' },
      { cardId: 'usbank-cash-plus' },
    ],
  })
  expect(out).toMatch(/Prime Visa +2% {2}\$1\.60\n/)
  expect(out).toMatch(/Blue Cash Preferred Card +Costs 1\.7% \(\$1\.36\)\n/)
  expect(out).not.toMatch(/Costs [\d.]+% {2}\$/)
})

test('a row whose rate needs a saved membership says it is yours', async () => {
  const out = await call(
    'memberships: [amazon-prime]\ncards:\n  - id: chase-prime-visa\n  - id: citi-double-cash\n',
    'best_card_for_purchase',
    { merchant: 'Whole Foods' },
  )
  expect(out).toContain(
    '5% cash back on Whole Foods Market, with your Amazon Prime.',
  )
  expect(out).not.toContain('with Amazon Prime')
})

describe('a card named for one answer is not said to be saved', () => {
  const compare = ['chase-sapphire-preferred', 'citi-double-cash']

  test('compare_welcome_offers', async () => {
    const named = await call('cards: []\n', 'compare_welcome_offers', {
      compare,
      cards: [{ cardId: 'citi-double-cash' }],
    })
    expect(named).toContain('No annual fee. One of the cards you named.')
    expect(named).not.toContain('In your wallet.')
    const saved = await call(
      'cards:\n  - id: citi-double-cash\n',
      'compare_welcome_offers',
      { compare },
    )
    expect(saved).toContain('No annual fee. In your wallet.')
  })

  test('simulate_spending', async () => {
    const named = await call('cards: []\n', 'simulate_spending', {
      cards: [{ cardId: 'citi-double-cash' }],
    })
    expect(named).toContain('The cards you named earn about')
    expect(named).not.toContain('Your wallet earns')
    const saved = await call(
      'cards:\n  - id: citi-double-cash\n',
      'simulate_spending',
      { compareToWallet: true },
    )
    expect(saved).toContain('Your wallet earns about')
  })

  test('earnrate offers and simulate with --cards', async () => {
    const offers = await cli('cards: []\n', [
      'offers',
      '--compare',
      compare.join(','),
      '--cards',
      'citi-double-cash',
    ])
    expect(offers).toContain('One of the cards you named.')
    const simulated = await cli('cards: []\n', [
      'simulate',
      '--cards',
      'citi-double-cash',
    ])
    expect(simulated).toContain('The cards you named earn about')
  })
})

describe('what was typed that earnrate cannot use, in plain words', () => {
  const GOLD = "cards:\n  - id: amex-gold\n    anniversary: '11-20'\n"
  const DOUBLE = 'cards:\n  - id: citi-double-cash\n'

  test('an anniversary with a year', async () => {
    const said = await call(GOLD, 'update_card', {
      cardId: 'amex-gold',
      anniversary: '2025-11-20',
    })
    expect(said).toContain(
      'Give the anniversary as the month and day only, like 03-15.',
    )
    expect(said).not.toMatch(/regex|pattern|\\d/)
  })

  test('a country code that is no country, and UK for GB', async () => {
    const asked = async (country: string) => {
      const args = { merchant: 'starbucks', country }
      return (await call(GOLD, 'best_card_for_purchase', args)).replace(
        /^From the wallet.*\n/,
        '',
      )
    }
    expect(await asked('XX')).toContain('Use a two-letter country code')
    expect(await asked('uk')).toBe(await asked('GB'))
  })

  test.each(['visa gift card', 'gift card', 'a Mastercard gift card'])(
    '%s asks where it is bought, not what kind of place it is',
    async (typed) => {
      const said = await cli(DOUBLE, [typed])
      expect(said).toContain("Say where you're buying it for bonus rates.")
      expect(said).not.toContain('kind of place')
    },
  )

  test('an unknown store’s gift card still asks what the store is', async () => {
    expect(await cli(DOUBLE, ['zyzzy cafe gift card'])).toContain(
      'kind of place',
    )
  })
})

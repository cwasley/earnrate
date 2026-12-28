import { execFile } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { describe, expect, test } from 'vitest'
import { WALLET_ENV_VAR } from '../src/brand.ts'
import { parseCliArgs, type CliOptions } from '../src/cli/args.ts'
import { run } from '../src/cli/run.ts'
import { WALLET_HELP } from '../src/cli/wallet.ts'
import { loadCatalog } from '../src/data/load.ts'
import { PORT_TEXT } from '../src/engine/ports.ts'
import { normalizeMerchantName } from '../src/merchants/resolve.ts'
import type { Recommendation } from '../src/engine/types.ts'
import { TODAY } from './golden/fixtures.ts'
import { EXAMPLE_WALLET, ROOT } from './helpers.ts'

const COCOCAY_NOTE =
  'The island market also takes U.S. dollars in cash, and SeaPass only until 2:30 p.m.'

async function cli(argv: string[], wallet = EXAMPLE_WALLET, today = TODAY) {
  let stdout = ''
  let stderr = ''
  const code = await run(argv, {
    env: { EARNRATE_MISSED_MERCHANTS: 'off', [WALLET_ENV_VAR]: wallet },
    today,
    stdout: (t) => (stdout += t),
    stderr: (t) => (stderr += t),
  })
  return { code, stdout, stderr }
}

async function walletFile(yaml: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-cli-'))
  const file = path.join(dir, 'wallet.yaml')
  await writeFile(file, yaml)
  return file
}

function options(argv: string[]): CliOptions {
  const parsed = parseCliArgs(argv)
  if (parsed.kind !== 'run')
    throw new Error(`expected options, got ${parsed.kind}`)
  return parsed.options
}

function argError(argv: string[]): string {
  const parsed = parseCliArgs(argv)
  if (parsed.kind !== 'error')
    throw new Error(`expected an error, got ${parsed.kind}`)
  return parsed.message
}

describe('output', () => {
  test.each([
    [
      'whole foods 80, points-heavy',
      ['whole', 'foods', '80', '--valuation', 'points-heavy'],
    ],
    ['costco, channel inferred', ['costco']],
    ['dodger stadium, ambiguous venue', ['Dodger Stadium', '40']],
    ['comcast, chosen category', ['comcast', '--online']],
    ['unknown merchant', ["Joe's Hardware Santa Monica", '25']],
    ['shell, tie with every card listed', ['shell', '--all']],
    ['hertz, rental car coverage', ['hertz', '300']],
  ])('%s', async (_name, argv) => {
    const { code, stdout, stderr } = await cli(argv)
    expect(stderr).toBe('')
    expect(code).toBe(0)
    expect(stdout).toMatchSnapshot()
  })

  test.each([
    ['Hertz', 0, '2% back', 'Credit One Bank Wander'],
    ['Silversea reservation', 1, '2% back', 'U.S. Bank Altitude Connect'],
    [
      'Silversea cruise ticket paid onboard',
      1,
      '2% back',
      'U.S. Bank Altitude Connect',
    ],
    [
      'Book a future cruise onboard Silversea',
      1,
      '2% back',
      'U.S. Bank Altitude Connect',
    ],
    [
      'Spa ticket paid onboard Silversea',
      1,
      '1% back',
      'Royal ONE Plus Visa Signature',
    ],
    [
      'Silversea onboard cruise fare',
      1,
      '2% back',
      'U.S. Bank Altitude Connect',
    ],
    [
      'Silversea next cruise deposit onboard',
      1,
      '2% back',
      'U.S. Bank Altitude Connect',
    ],
    [
      'Silversea onboard booking a spa',
      1,
      '1% back',
      'Royal ONE Plus Visa Signature',
    ],
    ['Silversea onboard casino', 1, '1% back', 'Royal ONE Plus Visa Signature'],
    ['Silversea spa onboard', 1, '1% back', 'Royal ONE Plus Visa Signature'],
    [
      'https://www.silversea.com/ onboard spa',
      1,
      '1% back',
      'Royal ONE Plus Visa Signature',
    ],
  ])(
    '%s scopes the Chase caveat and rate',
    async (purchase, count, rate, best) => {
      const warning =
        'Chase excludes onboard cruise goods and services from its travel rewards category.'
      const ordinary = await cli([
        purchase,
        '100',
        '--cards',
        'chase-sapphire-preferred',
      ])
      expect(ordinary.code).toBe(0)
      expect(ordinary.stdout).toContain(rate)
      expect(ordinary.stdout).toContain('$100')
      expect(ordinary.stdout.split(warning)).toHaveLength(count + 1)
      const every = await cli(['best', purchase, '100', '--all'])
      expect(every.code).toBe(0)
      expect(every.stdout).toContain(`1. ${best}`)
      expect(every.stdout).toMatch(/\$[1-9]\d*\.\d{2}/)
      expect(every.stdout.split(warning)).toHaveLength(count + 1)
    },
  )

  test('an onboard answer without Chase omits the Chase caveat', async () => {
    const { code, stdout } = await cli([
      'Norwegian Cruise Line onboard',
      '--cards',
      'bank-of-america-norwegian-cruise-line,citi-double-cash',
    ])
    expect(code).toBe(0)
    expect(stdout).toContain('Norwegian Cruise Line')
    expect(stdout).toContain('Citi Double Cash')
    expect(stdout).not.toContain('Chase excludes onboard')
  })

  test('an onboard top ten without Chase omits the Chase caveat', async () => {
    const { code, stdout } = await cli([
      'best',
      'Norwegian Cruise Line onboard',
      '100',
    ])
    expect(code).toBe(0)
    expect(stdout).toContain('1. Norwegian Cruise Line World Mastercard')
    expect(stdout).not.toContain('Chase')
  })

  test('--json prints the full recommendation', async () => {
    const { code, stdout } = await cli(['whole foods', '80', '--json'])
    expect(code).toBe(0)
    const rec = JSON.parse(stdout) as Recommendation
    expect(rec.decision?.cardId).toBe('amex-blue-cash-preferred')
    expect(rec.ranked[0]?.earned).toBeCloseTo(4.8)
    expect(rec.ranked).toHaveLength(9)
  })

  test('Viking Ocean Cruise names the cruise line', async () => {
    const { code, stdout } = await cli(['Viking Ocean Cruise', '--json'])
    expect(code).toBe(0)
    expect((JSON.parse(stdout) as Recommendation).merchant).toMatchObject({
      category: 'travel.cruise',
      merchantId: 'viking-cruises',
    })
  })

  test('a place it did not use names the --country option', async () => {
    const said =
      "Didn't use \"in paris\": ranked this as a U.S. purchase. If you're paying outside the U.S., add --country with the country's two-letter code (like --country FR) and foreign fees are counted."
    for (const argv of [
      ['restaurants in paris'],
      ['best', 'restaurants in paris'],
    ]) {
      const { code, stdout } = await cli(argv)
      expect(code, argv.join(' ')).toBe(0)
      expect(stdout, argv.join(' ')).toContain(said)
      expect(stdout, argv.join(' ')).not.toContain('say so')
    }
    const { stdout } = await cli(['restaurants in paris', '--country', 'FR'])
    expect(stdout).not.toContain("Didn't use")
  })

  test('says so when no card works', async () => {
    const file = await walletFile('cards:\n  - id: amex-gold\n')
    const { code, stdout } = await cli(['costco'], file)
    expect(code).toBe(0)
    expect(stdout).toMatch(/None of your cards work at Costco\./)
    expect(stdout.match(/None of your cards/g)).toHaveLength(1)
    expect(stdout).toMatch(
      /Can't use here: American Express Gold Card\. Costco takes only Visa in-store\./,
    )
  })
})

describe('arguments', () => {
  test.each(['12x', '$12x', '50usd'])(
    'says %s was ignored, and still answers',
    async (word) => {
      const said = `Ignored "${word}": it isn't an amount. Use dollars, like 80 or 12.50.`
      for (const argv of [
        ['best', `costco ${word}`],
        ['best', 'costco', word],
        ['costco', word],
      ]) {
        const { code, stdout, stderr } = await cli(argv)
        expect(code).toBe(0)
        expect(stdout + stderr).toContain(said)
      }
      const json = await cli(['costco', word, '--json'])
      expect(() => JSON.parse(json.stdout) as unknown).not.toThrow()
      expect(json.stderr).toContain(said)
    },
  )

  test('says nothing of a number that is part of the name', async () => {
    for (const name of ['phillips 66', 'saks off 5th', 'studio 3b']) {
      const { stdout, stderr } = await cli(['best', ...name.split(' ')])
      expect(stdout + stderr).not.toContain('Ignored')
    }
  })

  test('reads an amount inside the quotes', async () => {
    for (const lead of [[], ['best']])
      expect(await cli([...lead, 'costco 50'])).toEqual(
        await cli([...lead, 'costco', '50']),
      )
  })

  test('a trailing number after the merchant is the amount', () => {
    expect(options(['whole', 'foods', '80'])).toMatchObject({
      merchant: 'whole foods',
      amount: 80,
    })
    expect(options(['best buy', '$1,200.50']).amount).toBe(1200.5)
  })

  test('a merchant that is only a number stays the merchant', () => {
    expect(options(['76'])).toMatchObject({ merchant: '76', amount: null })
    expect(options(['76', '40'])).toMatchObject({ merchant: '76', amount: 40 })
  })

  test('channel, valuation, date and country', () => {
    expect(
      options([
        'costco',
        '--online',
        '--valuation',
        'flat',
        '--date',
        '2026-12-01',
        '--country',
        'fr',
      ]),
    ).toMatchObject({
      channel: 'online',
      valuation: 'flat',
      date: '2026-12-01',
      country: 'FR',
    })
    expect(options(['costco', '--in-store']).channel).toBe('in_store')
  })

  test('rejects bad input', () => {
    expect(argError(['whole foods', '0'])).toMatch(/more than \$0/)
    for (const amount of ['1,2', '1e9', '$1.5E+3'])
      expect(argError(['whole foods', amount])).toMatch(/isn't an amount/)
    expect(argError(['costco', '--online', '--in-store'])).toMatch(/not both/)
    expect(argError(['costco', '--valuation', 'max'])).toMatch(
      /flat or points-heavy/,
    )
    expect(argError(['costco', '--date', '2026-02-30'])).toMatch(/isn't a date/)
    expect(argError(['costco', '--country', 'USA'])).toMatch(/country code/)
    expect(argError(['costco', '--fast'])).toMatch(/--fast/)
    expect(argError([])).toMatch(/Name a store/)
  })

  test("option errors are one plain line, not the parser's text", async () => {
    expect(argError(['starbucks', '-5'])).toBe(
      "An amount can't be negative (-5).",
    )
    expect(argError(['starbucks', '-0.5'])).toBe(
      "An amount can't be negative (-0.5).",
    )
    expect(argError(['costco', '--fast'])).toBe("earnrate doesn't take --fast.")
    expect(argError(['costco', '--date'])).toBe('--date needs a value.')
    const best = await cli([
      'best',
      'restaurants',
      '--cards',
      'amex-gold,citi-double-cash',
    ])
    expect(best.code).toBe(2)
    expect(best.stderr.split('\n')[0]).toBe(
      'earnrate best ranks every card. For only the cards you name, leave out "best": earnrate <store> --cards <ids>.',
    )
    const offers = await cli(['offers', '--bogus'])
    expect(offers.stderr.split('\n')[0]).toBe(
      "earnrate offers doesn't take --bogus.",
    )
    expect(offers.stderr).not.toMatch(/positional argument/)
  })

  test('--category fills in for an unknown merchant only', async () => {
    const unknown = await cli([
      "Lucky's Market",
      '--category',
      'grocery.supermarket',
    ])
    expect(unknown.stdout).toMatch(
      /^Lucky's Market \(category given\)\n\nUse Blue Cash Preferred: 6% back/,
    )
    const known = await cli(['costco', '--category', 'dining'])
    expect(known.stdout).toMatch(/^Costco · in-store/)
    const bad = await cli(['costco', '--category', 'groceries'])
    expect(bad.code).toBe(2)
    expect(bad.stderr).toMatch(
      /Unknown category "groceries"\. Use one of: .*grocery\.supermarket/,
    )
  })

  test('a usage error exits 2 and points at --help', async () => {
    const { code, stderr } = await cli(['whole foods', '0'])
    expect(code).toBe(2)
    expect(stderr).toMatch(/--help/)
  })

  test('--help prints usage', async () => {
    const { code, stdout } = await cli(['--help'])
    expect(code).toBe(0)
    expect(stdout).toMatch(/^Usage: earnrate <store> \[amount\]/)
  })

  test.each([['--version'], ['-v']])('%s prints the version', async (flag) => {
    const { code, stdout } = await cli([flag])
    expect(code).toBe(0)
    expect(stdout).toMatch(/^earnrate \d+\.\d+\.\d+(-rc\.\d+)?\n$/)
  })
})

describe('wallet errors', () => {
  test('a missing wallet still answers, from every card', async () => {
    const { code, stdout } = await cli(['costco'], '/nonexistent/wallet.yaml')
    expect(code).toBe(0)
    expect(stdout).toMatch(/^Best cards for Costco/)
    expect(stdout).toMatch(
      /^Costco takes only Visa in-store\. \d+ cards left out\.$/m,
    )
  })

  test('a saved card this version does not have is left out, in plain words', async () => {
    const known = await walletFile('cards:\n  - id: citi-double-cash\n')
    const file = await walletFile(
      'cards:\n  - id: citi-double-cash\n  - id: made-up-card\npast_cards:\n  - id: old-made-up-card\n',
    )
    for (const argv of [
      ['costco', '50'],
      ['cheatsheet'],
      ['todo'],
      ['simulate', '--wallet', 'groceries=500'],
    ]) {
      const { code, stdout, stderr } = await cli(argv, file)
      expect(code).toBe(0)
      expect(stdout).toBe((await cli(argv, known)).stdout)
      expect(stderr).toBe(
        "Left out: card 2 in your wallet isn't in this version of earnrate.\nLeft out: past card 1 in your wallet isn't in this version of earnrate.\n",
      )
    }
    const added = await cli(['add', 'amex-gold'], file)
    expect(added.code).toBe(0)
    expect(await readFile(file, 'utf8')).toMatch(
      /- id: made-up-card\n[^]*- id: old-made-up-card/,
    )
    expect((await cli(['remove', 'made-up-card'], file)).code).toBe(0)
  })

  test('a wallet that fails the schema is reported', async () => {
    const file = await walletFile(
      'cards:\n  - id: amex-gold\n    card_number: "4111"\n',
    )
    const { code, stderr } = await cli(['costco'], file)
    expect(code).toBe(1)
    expect(stderr).toBe(
      `The wallet file at ${file} can't be read: card 1 has "card_number", which a wallet doesn't hold. Fix it in a text editor, or move it aside to start a new one.\n`,
    )
  })

  test('a wallet missing a card id, or not YAML, is said in plain words', async () => {
    const noId = await cli(
      ['costco'],
      await walletFile('cards:\n  - name: x\n'),
    )
    expect(noId.stderr).toMatch(/: card 1's "id" is missing; /)
    expect(noId.stderr).not.toMatch(/Invalid input|"message"/)
    const broken = await cli(['costco'], await walletFile('cards: [\n'))
    expect(broken.stderr).toMatch(/can't be read: it isn't valid YAML/)
    const add = await cli(
      ['add', 'amex-gold'],
      await walletFile('cards:\n  - name: x\n'),
    )
    expect(add.stderr).toMatch(/can't be read: card 1's "id" is missing/)
  })

  test('a wallet that is a folder is said in one plain sentence', async () => {
    const dir = path.dirname(await walletFile(''))
    for (const argv of [['costco'], ['todo'], ['add', 'amex-gold']])
      expect(await cli(argv, dir)).toEqual({
        code: 1,
        stdout: '',
        stderr: `The wallet file at ${dir} can't be read: it's a folder, not a file.\n`,
      })
  })

  test('todo says so when none of the saved cards are in this version', async () => {
    const file = await walletFile('cards:\n  - id: not-a-card\n')
    const { code, stdout, stderr } = await cli(['todo'], file)
    expect([code, stdout]).toEqual([1, ''])
    expect(stderr).toContain(
      "card 1 in your wallet isn't in this version of earnrate",
    )
    expect(stderr).not.toContain('not-a-card')
  })

  test("todo --ics says when it can't write the calendar", async () => {
    const dir = path.dirname(await walletFile(''))
    for (const [file, problem] of [
      [path.join(dir, 'none', 'x.ics'), 'no such file or folder'],
      [dir, "it's a folder, not a file"],
    ] as const) {
      const { code, stderr } = await cli(['todo', '--ics', file])
      expect(code).toBe(1)
      expect(stderr).toBe(`Couldn't write ${file}: ${problem}.\n`)
    }
  })

  test('an empty wallet file answers like no wallet, and add starts it', async () => {
    const file = await walletFile('')
    const { code, stdout } = await cli(['costco'], file)
    expect(code).toBe(0)
    expect(stdout).toMatch(/^Best cards for Costco/)
    const add = await cli(['add', 'amex-gold'], file)
    expect(add.code).toBe(0)
    expect(await readFile(file, 'utf8')).toMatch(/- id: amex-gold/)
  })
})

test('the bin runs under plain node', async () => {
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [path.join(ROOT, 'src/cli/bin.ts'), 'netflix'],
    {
      env: {
        ...process.env,
        EARNRATE_MISSED_MERCHANTS: 'off',
        [WALLET_ENV_VAR]: EXAMPLE_WALLET,
        NO_COLOR: '1',
      },
    },
  )
  expect(stdout).toMatch(
    /^Netflix · online\n\nUse Blue Cash Preferred: 6% back\./,
  )
})

describe('wallet setup commands', () => {
  async function newWalletPath(): Promise<string> {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-cli-'))
    return path.join(dir, 'wallet.yaml')
  }

  test('cards finds a card and what it needs', async () => {
    const { code, stdout } = await cli(['cards', 'cash+'])
    expect(code).toBe(0)
    expect(stdout).toMatch(/^U\.S\. Bank Cash\+ .*\(usbank-cash-plus\): Visa/m)
    expect(stdout).toMatch(/5%: pick 2 of/)
    expect(stdout).toMatch(/^ {4}ids: five-percent options /m)
    expect(stdout).toMatch(/\[in wallet\]/)
  })

  test('cards says why an old name found a card', async () => {
    const { code, stdout } = await cli(['cards', 'alaska', 'card'])
    expect(code).toBe(0)
    expect(stdout).toContain(
      'Atmos Rewards Ascent Visa Signature Credit Card (bank-of-america-atmos-rewards-ascent), formerly Alaska Airlines Visa: Visa',
    )
    expect(stdout).not.toContain('Closest')
    const lacking = await cli(['cards', 'uber', 'card'])
    expect(lacking.code).toBe(1)
    expect(lacking.stderr).toContain('No card matches "uber card"')
  })

  test('a store card names the stores it works at', async () => {
    const { stdout } = await cli(['cards', 'nordstrom'])
    expect(stdout).toMatch(/works only at Nordstrom or Nordstrom Rack/)
    expect(stdout).not.toMatch(/nordstrom-rack/)
  })

  test('add and update take an opening date for first-year rates', async () => {
    const file = await newWalletPath()
    const added = await cli(['add', 'discover-it-cash-back'], file)
    expect(added.code).toBe(0)
    expect((await cli(['chipotle'], file)).stdout).toMatch(
      /A first-year rate may apply on Discover it/,
    )
    const updated = await cli(
      [
        'update',
        'discover-it-cash-back',
        '--opened',
        '2026-03-04',
        '--activated',
        'q4-2026-restaurants',
      ],
      file,
    )
    expect(updated.code).toBe(0)
    expect(await readFile(file, 'utf8')).toContain('    opened: 2026-03-04\n')
    const answer = await cli(['chipotle'], file)
    expect(answer.stdout).toMatch(
      /10% cash back in your first year, through Mar 3, 2027/,
    )
  })

  test('update --activated with a credit names --enrolled', async () => {
    const file = await newWalletPath()
    await cli(['add', 'chase-sapphire-reserve'], file)
    const wrong = await cli(
      ['update', 'chase-sapphire-reserve', '--activated', 'doordash'],
      file,
    )
    expect(wrong.code).not.toBe(0)
    expect(wrong.stderr).toContain(
      "'doordash' is a credit on chase-sapphire-reserve, not a rule: mark it with enrolled.",
    )
  })

  test('update sets and clears what a free night is worth', async () => {
    const file = await newWalletPath()
    await cli(['add', 'amex-hilton-honors-aspire'], file)
    const set = await cli(
      [
        'update',
        'amex-hilton-honors-aspire',
        '--night-value',
        'anniversary-night=$450',
      ],
      file,
    )
    expect(set.code).toBe(0)
    expect(await readFile(file, 'utf8')).toContain(
      '    enrolled: [anniversary-night]\n    night_values:\n      anniversary-night: 450\n',
    )
    const cleared = await cli(
      [
        'update',
        'amex-hilton-honors-aspire',
        '--night-value',
        'anniversary-night=none',
      ],
      file,
    )
    expect(cleared.code).toBe(0)
    expect(await readFile(file, 'utf8')).not.toContain('night_values')
    const bad = await cli(
      ['update', 'amex-hilton-honors-aspire', '--night-value', '450'],
      file,
    )
    expect(bad.code).toBe(2)
    expect(bad.stderr).toMatch(/--night-value takes <night>=<dollars>/)
  })

  test('update sets cap and spend-bonus spending; memberships refuses card options', async () => {
    const file = await newWalletPath()
    await cli(['add', 'amex-blue-cash-preferred'], file)
    await cli(['add', 'chase-ihg-one-rewards'], file)
    expect(
      (
        await cli(
          [
            'update',
            'amex-blue-cash-preferred',
            '--cap-spent',
            'us-supermarkets=1200',
          ],
          file,
        )
      ).code,
    ).toBe(0)
    expect(
      (
        await cli(
          [
            'update',
            'chase-ihg-one-rewards',
            '--milestone-spent',
            'spend-15k=9000',
          ],
          file,
        )
      ).code,
    ).toBe(0)
    const text = await readFile(file, 'utf8')
    expect(text).toMatch(/us-supermarkets: \{ period: "?2026"?, spent: 1200 \}/)
    expect(text).toMatch(/spend-15k: \{ period: "?2026"?, spent: 9000 \}/)
    const bad = await cli(
      ['update', 'amex-blue-cash-preferred', '--cap-spent', 'groceries'],
      file,
    )
    expect(bad.code).toBe(2)
    expect(bad.stderr).toMatch(/--cap-spent takes <id>=<dollars>/)
    const memberships = await cli(
      ['memberships', 'amazon-prime', '--bonus-opened', '2026-10-01'],
      file,
    )
    expect(memberships.code).toBe(2)
    expect(memberships.stderr).toMatch(/doesn't take card options/)
  })

  test('update --bonus-opened keeps the terms typed, and says them', async () => {
    const file = await newWalletPath()
    const card = 'citi-double-cash'
    const opened = (date: string) => ['--bonus-opened', date]
    await cli(
      [
        ...['add', card, ...opened('2026-08-05')],
        ...['--bonus-spend', '500', '--bonus-by', '2026-11-05'],
      ],
      file,
    )
    const { code, stdout } = await cli(
      ['update', card, ...opened('2026-08-08')],
      file,
    )
    expect(code).toBe(0)
    expect(stdout).toContain(
      'Welcome bonus tracked from Aug 8, 2026, $0 spent so far toward $500 by Nov 8, 2026.',
    )
    expect(await readFile(file, 'utf8')).toMatch(
      /spend: 500\n\s+by: 2026-11-08/,
    )
  })

  test('cards with no match exits 1', async () => {
    const { code, stderr } = await cli(['cards', 'zzzz'])
    expect(code).toBe(1)
    expect(stderr).toMatch(/No card matches "zzzz"/)
  })

  test('add starts a wallet, then update and memberships finish it', async () => {
    const file = await newWalletPath()
    const added = await cli(
      ['add', 'usbank-cash-plus', '--label', 'Cash+'],
      file,
    )
    expect(added.code).toBe(0)
    expect(added.stdout).toMatch(/Added U\.S\. Bank Cash\+.*\(a new wallet\)/)
    expect(added.stdout).toMatch(/earnrate update usbank-cash-plus --pick/)

    const updated = await cli(
      [
        'update',
        'usbank-cash-plus',
        '--pick',
        'five-percent=tv-internet-streaming,movie-theaters',
        '--pick',
        'two-percent=gas-ev-charging',
      ],
      file,
    )
    expect(updated.code).toBe(0)
    expect(updated.stdout).not.toMatch(/Still to set/)

    expect((await cli(['add', 'chase-prime-visa'], file)).code).toBe(0)
    expect((await cli(['memberships', 'amazon-prime'], file)).code).toBe(0)
    const shown = await cli(['memberships'], file)
    expect(shown.stdout).toMatch(/^Yours: Amazon Prime \(amazon-prime\)$/m)

    const best = await cli(['comcast', '100'], file)
    expect(best.stdout).toMatch(/Use Cash\+: 5% back/)
    expect(await readFile(file, 'utf8')).toContain(
      'memberships: [amazon-prime]\ncards:\n  - id: usbank-cash-plus\n',
    )
  })

  test('remove takes a card out, and errors exit 1', async () => {
    const file = await walletFile(
      'cards:\n  - id: amex-gold\n  - id: citi-double-cash\n',
    )
    expect((await cli(['remove', 'amex-gold'], file)).code).toBe(0)
    expect((await cli(['remove', 'citi-double-cash'], file)).code).toBe(0)
    expect((await cli(['remove', 'citi-double-cash'], file)).code).toBe(1)
    expect((await cli(['costco'], file)).stdout).toMatch(/^Best cards for/)
  })

  test('bad arguments are usage errors', async () => {
    expect((await cli(['add'])).code).toBe(2)
    expect((await cli(['add', 'amex-gold', '--pick', 'oops'])).code).toBe(2)
    expect((await cli(['remove', 'amex-gold', '--label', 'x'])).code).toBe(2)
  })

  test('a merchant named like an object property is still a merchant', async () => {
    const { code } = await cli(['constructor'])
    expect(code).toBe(0)
  })
})

describe('comparing every card', () => {
  const noWallet = path.join(tmpdir(), 'earnrate-no-wallet', 'wallet.yaml')

  test('best needs no wallet and reads plain words as a category', async () => {
    const { code, stdout } = await cli(['best', 'groceries'], noWallet)
    expect(code).toBe(0)
    expect(stdout).toMatch(
      /^Best cards for groceries\nRanks purchases at supermarkets; superstores and warehouse clubs don't count\.\n\n/,
    )
    expect(stdout.match(/Ranks purchases/g)).toHaveLength(1)
    expect(stdout).toMatch(
      /^ 1\. American Express Blue Cash Preferred Card +6% +\$95 annual fee \(waived the first year\)$/m,
    )
    expect(stdout).toMatch(/\+ \d+ more \(--all lists them\)/)
  })

  test.each(['best', 'default'])(
    '%s ranks a past purchase as of its date',
    async (command) => {
      const args = ['Joe & The Juice', '--date', '2026-12-10']
      const { code, stdout } = await cli(
        command === 'best' ? ['best', ...args] : args,
        noWallet,
        '2026-12-17',
      )
      expect(code).toBe(0)
      expect(stdout).toMatch(/^ 1\. .*Freedom Flex.* +7%/m)
      expect(stdout).toContain(
        'Requires activation with Chase by Dec 14, 2026.',
      )
    },
  )

  test.each(['best', 'default'])(
    '%s ranks future bonuses still open for activation',
    async (command) => {
      const args = ['Whole Foods', '--date', '2027-03-20']
      const { stdout } = await cli(
        command === 'best' ? ['best', ...args] : args,
        noWallet,
      )
      expect(stdout).toMatch(
        /Freedom Flex.*5%.*\n +Requires activation with Chase between Dec 15, 2026 and Mar 14, 2027/,
      )
    },
  )

  test('best with a merchant, an amount and a membership', async () => {
    const { stdout } = await cli(
      ['best', 'amazon', '120', '--member', 'amazon-prime', '--no-fee'],
      noWallet,
    )
    expect(stdout).toMatch(/^ 1\. Prime Visa +5% +\$6\.00 +no annual fee$/m)
    expect(stdout).toMatch(/^ {4}With your Amazon Prime\.$/m)
  })

  test('simulate ranks single cards and pairs after fees', async () => {
    const { code, stdout } = await cli(
      ['simulate', 'groceries=700', 'dining=300', 'other=800'],
      noWallet,
    )
    expect(code).toBe(0)
    expect(stdout).toMatch(/^A year of this spending: \$21,600\.$/m)
    expect(stdout).toMatch(/^Best single cards/m)
    expect(stdout).toMatch(/^Best two-card pairs:$/m)
    expect(stdout).toMatch(
      /Supermarkets.* → American Express Blue Cash Preferred Card/,
    )
  })

  test('simulate --wallet ranks what a card would add', async () => {
    const { code, stdout } = await cli([
      'simulate',
      'dining=400',
      'other=1000',
      '--wallet',
    ])
    expect(code).toBe(0)
    expect(stdout).toMatch(/^Your wallet earns about \$[\d,]+ a year/)
  })

  test("best for a kind of travel names each card's travel site and the best card booked direct", async () => {
    const { stdout } = await cli(['best', 'hotels'], noWallet)
    expect(stdout).toMatch(
      /^ 1\. .+\n {4}Only for (prepaid )?hotels booked through [^\n]+\.$/m,
    )
    expect(stdout).toMatch(
      /\n\nBooked direct or at the hotel: [^\n]+, \d+(\.\d+)?%\.\n/,
    )
    expect((await cli(['best', 'marriott'], noWallet)).stdout).toMatch(
      /^(Booked|Prepaid) through .+ instead, .+ earns \d+(\.\d+)?%\.$/m,
    )
  })

  test('simulate names the travel site a card takes flights or hotels through', async () => {
    const { stdout } = await cli(['simulate'], noWallet)
    expect(stdout).toMatch(/(Flights|Hotels) \(through [^)]+\)[^\n]* → /)
  })

  test('bad input is a usage error', async () => {
    expect((await cli(['best'], noWallet)).code).toBe(2)
    expect(
      (await cli(['best', 'gas', '--cash', '--points'], noWallet)).code,
    ).toBe(2)
    expect(
      (await cli(['best', 'gas', '--issuer', 'nope'], noWallet)).stderr,
    ).toMatch(/Unknown bank "nope"/)
    expect((await cli(['simulate', 'groceries'], noWallet)).stderr).toMatch(
      /isn't <what>=<dollars a month>/,
    )
    expect((await cli(['simulate', 'zzzshop=50'], noWallet)).stderr).toMatch(
      /Not a category or a store earnrate knows: "zzzshop"/,
    )
  })

  test('best states the merchant code it assumes, like a recommendation', async () => {
    expect((await cli(['best', 'expedia'], noWallet)).stdout).toMatch(
      /Assumes Expedia counts as travel; for [^]*Bank of America names it as one\.\n[^]*Category code: usually 4722\./,
    )
  })

  test('a store named after a command answers for the store', async () => {
    expect((await cli(['best', 'buy', '4000'])).stdout).toMatch(
      /^Best Buy · \$4,000\n/,
    )
    expect((await cli(['best', 'buy', '4000'], noWallet)).stdout).toMatch(
      /^Best cards for Best Buy\n[^]*\$\d+\.\d{2}/,
    )
    expect(
      (await cli(['best', 'western', 'plus', '200'], noWallet)).stdout,
    ).toMatch(/^Best cards for Best Western\n/)
    expect(
      (
        await cli(
          ['best', 'buy', '--cards', 'citi-double-cash', '4000'],
          noWallet,
        )
      ).stdout,
    ).toMatch(/^Best Buy · \$4,000\n\nUse Citi Double Cash Card/)
  })

  test('best still ranks every card for a store named after it', async () => {
    expect((await cli(['best', 'best', 'buy'])).stdout).toMatch(
      /^Best cards for Best Buy\n/,
    )
    expect((await cli(['best', 'buy', '--no-fee'])).stdout).toMatch(
      /^Best cards for Best Buy\n/,
    )
    expect((await cli(['best', 'zzzshop'], noWallet)).stdout).toMatch(
      /^Best cards for "zzzshop"\n/,
    )
  })

  test('only best starts a known store name', async () => {
    const catalog = await loadCatalog()
    const commands = [
      ...Object.keys(WALLET_HELP),
      ...['import', 'offers', 'cheatsheet', 'todo', 'missed', 'simulate'],
      'ports',
      'mcp',
    ]
    const names = [...catalog.merchants.seed, ...catalog.merchants.overrides]
      .flatMap((m) => [m.name, ...m.aliases])
      .map(normalizeMerchantName)
    expect(
      names.filter((n) => commands.includes(n.split(' ')[0] ?? '')),
    ).toEqual([])
  })

  test('flags are checked the same way in every subcommand', async () => {
    for (const argv of [
      ['cheatsheet', '--date', '2026-13-45'],
      ['best', 'groceries', '--date', 'soon'],
      ['simulate', 'groceries=600', '--start', '2026-02-30'],
    ])
      expect((await cli(argv, noWallet)).stderr).toMatch(/isn't a date/)
    for (const argv of [
      ['amazon', '--member', 'amazon-prme'],
      ['cheatsheet', '--member', 'amazon-prme'],
      ['best', 'amazon', '--member', 'amazon-prme'],
    ])
      expect((await cli(argv, noWallet)).stderr).toMatch(
        /Unknown membership "amazon-prme"/,
      )
    const best = await cli(['best', 'amazon', '1,200', '--json'], noWallet)
    const top = (JSON.parse(best.stdout) as { ranked: { earned: number }[] })
      .ranked[0]
    expect(top?.earned).toBeGreaterThan(12)
    expect(
      (await cli(['cheatsheet', '--cards', 'amex-gold,'], noWallet)).code,
    ).toBe(0)
  })
})

test('a future cheat sheet checks activation on the day asked', async () => {
  const args = ['cheatsheet', '--date', '2026-12-20']
  const sheet = (scope: string[]) =>
    cli([...args, ...scope], EXAMPLE_WALLET, '2026-12-10')
  const every = await sheet(['--every-card'])
  expect(every.stdout).toMatch(/Dining +Chase Freedom Flex +7%/)
  const held = await sheet(['--cards', 'chase-freedom-flex'])
  expect(held.stdout).toContain('by Dec 14, 2026 to earn 7%')
})

test('cheatsheet prints the best card per category', async () => {
  const { code, stdout } = await cli(['cheatsheet'])
  expect(code).toBe(0)
  expect(stdout).toMatch(/^Your cheat sheet for Q4 2026$/m)
  expect(stdout).toMatch(/^ {2}Groceries +Blue Cash Preferred +6%$/m)
  expect((await cli(['cheatsheet', '--date', 'soon'])).code).toBe(2)
})

describe('no wallet needed', () => {
  const noWallet = path.join(tmpdir(), 'earnrate-none', 'wallet.yaml')

  test('a store or category with no wallet ranks every card, with a hint', async () => {
    const { code, stdout, stderr } = await cli(['restaurants'], noWallet)
    expect(code).toBe(0)
    expect(stderr).toBe('')
    expect(stdout).toMatch(
      /^Best cards for restaurants\nRanks purchases at restaurants\.\n\n/,
    )
    expect(stdout).toMatch(/name them with --cards/)
  })

  test('--cards answers for just the cards named', async () => {
    const { stdout } = await cli(
      [
        'whole',
        'foods',
        '80',
        '--cards',
        'amex-gold,chase-prime-visa',
        '--member',
        'amazon-prime',
      ],
      noWallet,
    )
    expect(stdout).toMatch(/Use Prime Visa: 5% back, about \$4\.00/)
    expect((await cli(['costco', '--cards', 'nope'], noWallet)).code).toBe(1)
  })

  test('--cards uses the saved memberships and point values unless --member is given', async () => {
    const saved = await walletFile(
      (await readFile(EXAMPLE_WALLET, 'utf8')).replace(
        'valuations:\n',
        'valuations:\n  UR: 2\n',
      ),
    )
    const cards = ['--cards', 'chase-prime-visa,chase-sapphire-preferred']
    expect((await cli(['amazon', '100', ...cards], saved)).stdout).toMatch(
      /Use Prime Visa: 5% back/,
    )
    expect(
      (await cli(['amazon', '100', ...cards, '--member', 'costco'], saved))
        .stdout,
    ).toMatch(/Use Prime Visa: 3% back/)
    expect((await cli(['dining', '100', ...cards], saved)).stdout).toMatch(
      /Use Chase Sapphire Preferred Card: 6% back/,
    )
  })

  test('a category word with a wallet reads as a category, not an unknown store', async () => {
    const { stdout } = await cli(['dining'])
    expect(stdout).toMatch(/^Dining\nRanks purchases at restaurants\.\n/)
    expect(stdout).not.toMatch(/store list/)
  })

  test.each([
    [
      'supermarkets',
      'Supermarkets',
      "at supermarkets; superstores and warehouse clubs don't count.",
    ],
    ['zoo', 'Zoos', 'at zoos.'],
    ['record store', 'Record stores', 'at record stores.'],
    ['bowling', 'Bowling', 'at bowling alleys.'],
  ])(
    '"%s" says what it ranks once, under its title',
    async (typed, title, scope) => {
      const { stdout } = await cli([typed])
      const line = `Ranks purchases ${scope}\n`
      expect(stdout.startsWith(`${title}\n${line}\n`)).toBe(true)
      expect(stdout.split(line)).toHaveLength(2)
    },
  )

  test('a store keeps its name and what it counts as', async () => {
    const { stdout } = await cli(['whole foods'])
    expect(stdout).toMatch(/^Whole Foods Market\n\n/)
  })

  test('todo lists what the cards need and can write a calendar file', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-todo-'))
    const ics = path.join(dir, 'earnrate.ics')
    const { code, stdout } = await cli([
      'todo',
      '--ics',
      ics,
      '--date',
      '2026-11-01',
    ])
    expect(code).toBe(0)
    expect(stdout).toMatch(
      /^- Activate Freedom Flex's bonus at grocery stores, restaurants and American Red Cross by Dec 14, 2026\.$/m,
    )
    expect(await readFile(ics, 'utf8')).toMatch(/^BEGIN:VCALENDAR/)
  })

  test('cheatsheet --every-card picks from every card with the saved memberships', async () => {
    const { stdout } = await cli(['cheatsheet', '--every-card'])
    expect(stdout).toMatch(/^ {2}Amazon +Prime Visa +5%$/m)
    expect(stdout).toMatch(/With your Amazon Prime\./)
    expect(stdout).not.toMatch(/name them with --cards/)
    expect(
      (await cli(['cheatsheet', '--every-card', '--cards', 'amex-gold'])).code,
    ).toBe(2)
  })

  test('cheatsheet, offers and simulate work without a wallet', async () => {
    const sheet = await cli(['cheatsheet'], noWallet)
    expect(sheet.code).toBe(0)
    expect(sheet.stdout).toMatch(/^The best card for each kind of purchase/)
    expect((await cli(['offers'], noWallet)).code).toBe(0)
    const offers = await cli(
      ['offers', '--cards', 'amex-platinum', '--all'],
      noWallet,
    )
    expect(offers.stdout).not.toMatch(/^ ?\d+\. The Platinum Card/m)
    expect(offers.stdout).toMatch(/Likely not eligible: you hold The Platinum/)
    const named = await cli(
      ['offers', '--compare', 'chase-sapphire-preferred,capital-one-venture-x'],
      noWallet,
    )
    expect(named.stdout.match(/^ ?\d+\. /gm)).toHaveLength(2)
    expect(named.stdout).toMatch(/Compares only the cards you named/)
    const unknown = await cli(
      ['offers', '--compare', 'chase-sapphire'],
      noWallet,
    )
    expect(unknown.code).toBe(2)
    expect(unknown.stderr).toMatch(/Closest: chase-sapphire-preferred/)
    const sim = await cli(['simulate'], noWallet)
    expect(sim.code).toBe(0)
    expect(sim.stdout).toMatch(/^No spending was given/)
    expect((await cli(['simulate', '--wallet'], noWallet)).stderr).toMatch(
      /No saved wallet yet/,
    )
  })
})

describe('paying abroad', () => {
  test('--country ranks after foreign transaction fees and checks the code', async () => {
    const home = await cli(['etsy', '100', '--online'])
    const abroad = await cli(['etsy', '100', '--online', '--country', 'gb'])
    expect(abroad.code).toBe(0)
    expect(abroad.stdout).toMatch(
      /Double Cash and Cash\+ charge a 3% foreign transaction fee and Blue Cash Preferred charges 2\.7% here, already subtracted/,
    )
    expect(abroad.stdout).toMatch(/purchase outside the U\.S\./)
    expect(home.stdout).not.toMatch(/foreign transaction fee/)
    expect(abroad.stdout).not.toMatch(/\bGB\b/)
    const bad = await cli(['etsy', '--country', 'GBR'])
    expect(bad.code).not.toBe(0)
    expect(bad.stderr).toMatch(/"GBR" isn't a country code/)
  })

  test('a web address in another country is ranked there unless --country is given', async () => {
    const line = 'Assumes amazon.co.uk charges in the U.K.\n'
    for (const ask of [['amazon.co.uk'], ['best', 'amazon.co.uk']]) {
      const assumed = await cli(ask)
      expect(assumed.stdout).toContain(line)
      expect(assumed.stdout).toMatch(/purchase outside the U\.S\./)
      const home = await cli([...ask, '--country', 'US'])
      expect(home.stdout).not.toContain(line)
      expect(home.stdout).not.toMatch(/foreign transaction fee/)
      const given = await cli([...ask, '--country', 'GB'])
      expect(given.stdout).not.toContain(line)
      expect(given.stdout).toMatch(/purchase outside the U\.S\./)
    }
  })

  test('--country takes UK as GB and refuses a code that is no country', async () => {
    expect(parseCliArgs(['etsy', '--country', 'uk'])).toMatchObject({
      options: { country: 'GB' },
    })
    for (const argv of [['etsy'], ['best', 'groceries']]) {
      const bad = await cli([...argv, '--country', 'XX'])
      expect(bad.code).toBe(2)
      expect(bad.stderr).toContain('"XX" isn\'t a country code')
    }
  })

  test('earnrate best --country and earnrate cards show the fee', async () => {
    const best = await cli(['best', 'groceries', '--country', 'JP', '--all'])
    expect(best.code).toBe(0)
    expect(best.stdout).toMatch(
      /Charges a 3% foreign transaction fee here, so it nets/,
    )
    const cards = await cli(['cards', 'freedom unlimited'])
    expect(cards.stdout).toMatch(/3% foreign transaction fee/)
    const gold = await cli(['cards', 'amex gold'])
    expect(gold.stdout).toMatch(/no foreign transaction fee/)
  }, 20_000)
})

describe('cruises', () => {
  const noWallet = path.join(tmpdir(), 'earnrate-none', 'wallet.yaml')

  test('ports prints each stop, the card for every port and the card to keep home', async () => {
    const { code, stdout, stderr } = await cli([
      'ports',
      'nassau',
      'cozumel',
      '--cards',
      'citi-costco-anywhere-visa,amex-blue-cash-preferred',
    ])
    expect(stderr).toBe('')
    expect(code).toBe(0)
    expect(stdout).toMatch(
      /^Port by port\n\nNassau, the Bahamas\n {2}Bahamian dollar · same as US\$1\n/,
    )
    expect(stdout).toContain('Cozumel, Mexico\n  Mexican peso · pay in pesos\n')
    expect(stdout).toContain(
      'If a card machine offers U.S. dollars, choose pesos.',
    )
    expect(stdout).toMatch(/Your card for every port: Costco Anywhere Visa/)
    expect(stdout).toMatch(
      /Keep for home: .*Blue Cash Preferred \(2\.7% foreign fee\)/,
    )
  })

  test('ports --search, --json and unknown ports', async () => {
    expect((await cli(['ports', '--search', 'coz'])).stdout).toMatch(
      /^cozumel +Cozumel, Mexico\n/,
    )
    const json = await cli(['ports', 'juneau', '--every-card', '--json'])
    const plan = JSON.parse(json.stdout) as {
      stops: { country: string; dollarIsLocal: boolean; tip: string | null }[]
    }
    expect(plan.stops).toEqual([
      expect.objectContaining({
        country: 'US',
        dollarIsLocal: true,
        tip: null,
      }),
    ])
    const bad = await cli(['ports', 'atlantis'])
    expect(bad.code).toBe(2)
    expect(bad.stderr).toMatch(/"atlantis" isn't a port earnrate knows/)
    expect((await cli(['ports'])).code).toBe(2)
  })

  test("--port answers as in that port's country", async () => {
    const { code, stdout } = await cli(['shore excursion', '--port', 'cozumel'])
    expect(code).toBe(0)
    expect(stdout).toMatch(/^Shore excursions\n/)
    expect(stdout).toContain(
      "Some card companies leave excursions out of travel, so only each card's everyday rate is counted.",
    )
    expect(stdout).toMatch(/purchase outside the U\.S\./)
    expect(argError(['etsy', '--port', 'cozumel', '--country', 'MX'])).toBe(
      'Pick --country or --port, not both.',
    )
    expect((await cli(['etsy', '--port', 'atlantis'])).stderr).toMatch(
      /"atlantis" isn't a port earnrate knows/,
    )
  })

  test('ports and --port say when purchases go on the cruise account', async () => {
    const { stdout } = await cli(['ports', 'nassau', 'cococay', '--every-card'])
    expect(stdout).toContain(
      `Perfect Day at CocoCay, the Bahamas\n  Bahamian dollar · same as US$1\n  ${PORT_TEXT.cruiseAccount}\n  ${COCOCAY_NOTE}\n\n`,
    )
  })

  test("ports gives an intro rate's line in place of the standard reason", async () => {
    const file = await walletFile(
      'cards:\n  - id: onepay-cashrewards-mastercard\n    opened: 2026-12-01\n',
    )
    const { stdout } = await cli(['ports', 'juneau'], file, '2026-12-17')
    expect(stdout).toContain(
      '  Bring OnePay CashRewards Mastercard: 3%\n  3% cash back in your first 90 days, through Feb 28, 2027; 1.5% cash back on everything else after that.\n',
    )
  })

  test('ports and --port say purchases may go on the cruise account at an island with no page on file', async () => {
    const cards = ['--cards', 'citi-double-cash,chase-sapphire-preferred']
    const { stdout } = await cli(['ports', 'half-moon-cay', ...cards])
    expect(stdout).toContain(
      `  This is a likely answer, not a sure one.\n  ${PORT_TEXT.maybeCruiseAccount}\n`,
    )
    const answer = await cli([
      'shore excursion',
      '100',
      '--port',
      'half-moon-cay',
      ...cards,
    ])
    expect(answer.stdout).toContain('Use Chase Sapphire Preferred Card')
    expect(answer.stdout).toContain('This is a likely answer, not a sure one.')
    expect(answer.stdout).toContain(PORT_TEXT.maybeCruiseAccount)
    const withCards = await cli([
      'shore excursion',
      '100',
      '--port',
      'half-moon-cay',
      '--json',
      ...cards,
    ])
    expect((JSON.parse(withCards.stdout) as { note: string }).note).toBe(
      PORT_TEXT.maybeCruiseAccount,
    )
    const every = await cli(
      ['shore excursion', '100', '--port', 'half-moon-cay', '--json'],
      noWallet,
    )
    expect((JSON.parse(every.stdout) as { note: string }).note).toBe(
      PORT_TEXT.maybeCruiseAccount,
    )
  })

  test('--port at a cruise-account stop ranks no card', async () => {
    const answer = await cli([
      'shore excursion',
      '100',
      '--port',
      'cococay',
      '--cards',
      'citi-double-cash,chase-sapphire-preferred',
    ])
    expect(answer.code).toBe(0)
    expect(answer.stdout).toBe(
      `${PORT_TEXT.onAccount('Perfect Day at CocoCay')}\n${COCOCAY_NOTE}\n`,
    )
    const json = await cli(['shore excursion', '--port', 'cococay', '--json'])
    expect(JSON.parse(json.stdout)).toEqual({
      port: 'cococay',
      note: PORT_TEXT.onAccount('Perfect Day at CocoCay'),
      portNote: COCOCAY_NOTE,
      paidOn: 'cruise-account',
    })
  })

  test("ports names a later stop's own assumptions", async () => {
    const { stdout } = await cli([
      'ports',
      'juneau',
      'cozumel',
      '--cards',
      'citi-double-cash,citi-costco-anywhere-visa',
    ])
    expect(stdout).toContain('\nRanks everyday purchases.\n')
    expect(stdout).toContain(
      '\nCozumel: Treats this as a purchase outside the U.S.: each card is ranked after its foreign transaction fee.\n',
    )
  })

  test('--port in a U.S. territory says a foreign fee only may apply', async () => {
    const { stdout } = await cli([
      'shore excursion',
      '--port',
      'san-juan',
      '--cards',
      'citi-double-cash',
    ])
    expect(stdout).toContain(
      'Its 3% foreign transaction fee may apply here. Counted, it costs 1%.',
    )
    expect(stdout).not.toMatch(/Charges a 3%|sure answer/)
    expect(stdout).toContain(PORT_TEXT.territoryFees)
    const every = await cli(['shore excursion', '--port', 'san-juan'], noWallet)
    expect(every.stdout).toContain(PORT_TEXT.territoryFees)
    const ports = await cli(['ports', 'san-juan', '--every-card'])
    expect(ports.stdout.split(PORT_TEXT.territoryFees)).toHaveLength(2)
  })

  test("earnrate ports shows each stop's reason, and its confidence when it isn't sure", async () => {
    const { stdout } = await cli([
      'ports',
      'san-juan',
      'cozumel',
      '--cards',
      'citi-double-cash,chase-sapphire-preferred',
    ])
    expect(stdout).toContain(
      'San Juan, Puerto Rico\n  U.S. dollar\n  Bring Chase Sapphire Preferred: 1% (1x Chase Ultimate Rewards on everything else)\n  This is a likely answer, not a sure one.\n\n',
    )
    expect(stdout).toContain(
      'Cozumel, Mexico\n  Mexican peso · pay in pesos\n  Bring Chase Sapphire Preferred: 1% (1x Chase Ultimate Rewards on everything else)\n  If a card machine',
    )
    const every = await cli(['ports', 'cozumel', '--every-card'])
    expect(every.stdout).toMatch(/\n {2}Bring [^\n]+: 2%\n/)
  })

  test('earnrate ports names the stops each fee summary is for', async () => {
    const { stdout } = await cli([
      'ports',
      'san-juan',
      'cozumel',
      '--cards',
      'citi-double-cash',
    ])
    expect(stdout).toMatch(/^San Juan: Every card here may charge/m)
    expect(stdout).toMatch(/^Cozumel: Every card here charges/m)
    const one = await cli(['ports', 'cozumel', '--cards', 'citi-double-cash'])
    expect(one.stdout).toMatch(/^Every card here charges/m)
  })

  test('a Costco Travel answer adds the Executive reward and the Shop Card', async () => {
    for (const wallet of [EXAMPLE_WALLET, noWallet]) {
      const { stdout } = await cli(
        ['royal caribbean through costco travel'],
        wallet,
      )
      expect(stdout).toContain(
        "Executive members also earn Costco's 2% reward on qualifying charges after the trip, up to $1,250 a year. Not on taxes, port charges, gratuities or some other charges.",
      )
      expect(stdout).toContain('Digital Costco Shop Card')
    }
    expect((await cli(['costco'])).stdout).not.toContain('Executive')
  })

  test('--member costco-executive counts with a saved wallet', async () => {
    const { stdout } = await cli([
      'costco travel',
      '--member',
      'costco-executive',
      '--json',
    ])
    const out = JSON.parse(stdout) as { costcoTravel?: { executive: boolean } }
    expect(out.costcoTravel?.executive).toBe(true)
  })
})

describe('named cards with credits and opening dates', () => {
  test('--skipped-credits leaves a credit out of the answer', async () => {
    const plain = await cli(['uber', '30', '--cards', 'amex-gold'])
    expect(plain.stdout).toMatch(/plus \$10 of your Uber Cash\./)
    const skipped = await cli([
      'uber',
      '30',
      '--cards',
      'amex-gold',
      '--skipped-credits',
      'amex-gold=uber-cash',
    ])
    expect(skipped.code).toBe(0)
    expect(skipped.stdout).not.toMatch(/credit|Uber Cash/)
    const wrong = await cli([
      'uber',
      '--cards',
      'amex-gold',
      '--skipped-credits',
      'amex-gold=lululemon',
    ])
    expect(wrong.stderr).toMatch(/amex-gold has no credit 'lululemon'/)
  })

  test('with no amount a card leads on its credit, showing what is left', async () => {
    const out = await cli([
      'uber',
      '--cards',
      'amex-platinum,amex-blue-cash-preferred',
    ])
    expect(out.stdout).toMatch(
      /Your Uber Cash covers up to (\$\d+) this month \(\1 from Amex Platinum\)\. Pay with Amex Blue Cash Preferred, also an Amex, for 3% on anything over\./,
    )
    expect(out.stdout).toMatch(
      /1\. American Express Blue Cash Preferred Card +\$\d+ Uber Cash left/,
    )
    const enroll = await cli([
      'lululemon',
      '--cards',
      'amex-platinum,citi-double-cash',
    ])
    expect(enroll.stdout).toMatch(
      /2% back\. earnrate knows Lululemon, so this is a sure answer\.\nOr Amex Platinum, if you've enrolled its Lululemon credit: \$75 left this quarter\./,
    )
  })

  test('--enrolled counts a credit and --opened a first-year rate', async () => {
    const plain = await cli(['lululemon', '100', '--cards', 'amex-platinum'])
    expect(plain.stdout).not.toMatch(/back from its Lululemon credit/)
    const enrolled = await cli([
      'lululemon',
      '100',
      '--cards',
      'amex-platinum',
      '--enrolled',
      'amex-platinum=lululemon',
    ])
    expect(enrolled.code).toBe(0)
    expect(enrolled.stdout).toMatch(/\$75 back from its Lululemon credit/)
    const opened = await cli([
      'chipotle',
      '--cards',
      'discover-it-cash-back',
      '--opened',
      'discover-it-cash-back=2026-03-04',
    ])
    expect(opened.stdout).toMatch(/in your first year/)
    const stray = await cli([
      'chipotle',
      '--cards',
      'amex-gold',
      '--opened',
      'discover-it-cash-back=2026-03-04',
    ])
    expect(stray.code).toBe(2)
    expect(stray.stderr).toMatch(/isn't one/)
  })
})

describe('issuers left out of next-card answers', () => {
  test('skip-issuers saves the list in the file, keeping comments, and offers leaves them out', async () => {
    const file = await walletFile(
      '# my cards\ncards:\n  - id: citi-double-cash # daily\n',
    )
    const set = await cli(['skip-issuers', 'chase'], file)
    expect(set.code).toBe(0)
    expect(set.stdout).toMatch(
      /Next-card answers now leave out Chase \(chase\)/,
    )
    const text = await readFile(file, 'utf8')
    expect(text).toContain('skipped_issuers: [chase]\n')
    expect(text).toContain('# my cards')
    expect(text).toContain('citi-double-cash # daily')
    const shown = await cli(['skip-issuers'], file)
    expect(shown.stdout).toMatch(/^Left out: Chase \(chase\)/)
    const offers = await cli(['offers', '--all'], file)
    expect(offers.stdout).not.toMatch(/Chase Sapphire/)
    expect(offers.stdout).toMatch(/Leaves out cards from Chase, as you asked\./)
    const cleared = await cli(['skip-issuers', '--none'], file)
    expect(cleared.code).toBe(0)
    expect(await readFile(file, 'utf8')).not.toContain('skipped_issuers')
    const wrong = await cli(['offers', '--skip-issuer', 'chse'], file)
    expect(wrong.code).not.toBe(0)
    expect(wrong.stderr).toMatch(/No card earnrate knows is from 'chse'/)
  })
})

describe('saved card history with named cards', () => {
  test('offers --cards says when the saved card history counts', async () => {
    const had = await walletFile(
      'cards: []\npast_cards:\n  - id: chase-sapphire-preferred\n    opened: 2025-01\n',
    )
    const named = await cli(['offers', '--cards', 'amex-gold'], had)
    expect(named.stdout).toMatch(/^Using your saved card history\.\n/)
    const fromWallet = await cli(['offers'], had)
    expect(fromWallet.stdout).not.toMatch(/saved card history/)
    const none = await cli(
      ['offers', '--cards', 'amex-gold'],
      await walletFile('cards: []\n'),
    )
    expect(none.stdout).not.toMatch(/saved card history/)
  })
})

import { beforeAll, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { answer, useCatalog } from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'

const today = '2026-12-15'
const wallet = {
  cards: [{ id: 'amex-blue-cash-preferred' }, { id: 'amex-gold' }],
}
const bonus = {
  cards: [
    {
      id: 'chase-sapphire-preferred',
      bonus: { opened: '2026-11-01', spent: 0 },
    },
    { id: 'citi-double-cash' },
  ],
}
const swift = (file: string) =>
  readFileSync(
    new URL(`../ios/earnrate/earnrate/${file}.swift`, import.meta.url),
    'utf8',
  )

beforeAll(async () => {
  useCatalog(await loadCatalog())
})

test('a saved pick and its rule, cap, confidence, and quote stay together', () => {
  const pick = answer({ query: 'Whole Foods', today, wallet }).pick
  expect(pick?.cardId).toBe('amex-blue-cash-preferred')
  expect(pick?.compact?.conditions).toEqual([
    'Up to $6,000 of spending a calendar year.',
  ])
  expect(pick?.compact?.explanation.title).toBe('How this is worked out')
  expect(pick?.compact?.explanation.confidence).toContain('sure answer')
  expect(pick?.compact?.explanation.rule.join(' ')).toContain('6% cash back')
  expect(pick?.compact?.explanation.evidence?.quote).toContain('$6,000')
  expect(pick?.compact?.explanation.evidence?.url).toMatch(/^https:/)
})

test('the compact bonus pick names the regular alternative', () => {
  const pick = answer({ query: 'Home Depot', today, wallet: bonus }).pick
  expect(pick?.compact?.bonusLead).toMatch(
    /\$5,000 more by Feb 1, 2027.*worth about \$750/,
  )
  expect(pick?.compact?.bonusLead).toContain(
    'Citi Double Cash at 2% vs. 1% here',
  )
})

test('the answer has one card hero between its choices and optional controls', () => {
  const screen = swift('AnswerScreen')
  expect(screen.match(/\bAnswerHero\(/g)).toHaveLength(1)
  expect(screen).toMatch(
    /KindsAsk\([\s\S]*?purchaseHints[\s\S]*?if !pairing, let pick = answer\.pick \{[\s\S]*?AnswerHero\(pick: pick[\s\S]*?else if !pairing, let verdict = answer\.verdict[\s\S]*?purchaseControls/,
  )
  const hero = swift('Deck').split('struct AnswerHero: View')[1]
  expect(hero).toContain('CardArtView(art: pick.art')
  expect(hero).toContain('WholeWords(pick.name')
  expect(hero).toContain('pick.compact?.conditions')
  expect(hero).toContain('pick.compact?.bonusLead ?? pick.because')
  expect(hero).toContain('UsedButton(')
  expect(hero).not.toMatch(/CardFace|\bbehind\b/)
})

test('callouts stay visible above the pick with the explanation closed', () => {
  const screen = swift('AnswerScreen')
  expect(screen).toMatch(
    /if !pairing \{\s*purchaseHints[\s\S]*?ForEach\(answer\.callouts,[\s\S]*?Color\.caution[\s\S]*?if !pairing, let pick = answer\.pick \{\s*AnswerHero\(/,
  )
  expect(screen).not.toContain('notes: answer.callouts')
})

test('the hero shows site and conditions before deadlines and reasons', () => {
  const conditions = swift('Deck')
    .split('let conditions =')[1]
    ?.split('if !conditions')[0]
  expect(conditions).toMatch(
    /pick\.site\b[\s\S]*?pick\.compact\?\.conditions[\s\S]*?pick\.ends[\s\S]*?pick\.because/,
  )
})

test('travel site alternatives stay in the hero outside the disclosure', () => {
  const hero = swift('Deck').split('struct AnswerHero: View')[1]
  expect(hero).toMatch(
    /pick\.compact\?\.conditions[\s\S]*?pick\.siteLines[\s\S]*?pick\.ends/,
  )
  expect(swift('AnswerScreen')).not.toContain('pick.siteLines')
})

test('multiline purchase hints use a rounded rectangle at accessibility sizes', () => {
  const hints = swift('AnswerScreen')
    .split('var purchaseHints: some View')[1]
    ?.split('var scopePicker')[0]
  expect(hints).toContain('.buttonBorderShape(.roundedRectangle)')
})

test('the AX3 register example has both a payment choice and a warning above the pick', () => {
  const example = answer({
    query: 'Kroger',
    today,
    wallet: {
      cards: [
        { id: 'apple-card' },
        { id: 'chase-freedom-unlimited' },
        { id: 'citi-custom-cash' },
      ],
    },
  })
  expect(example.pick).toBeTruthy()
  expect(example.purchase.hints.map((hint) => hint.payment)).toContain(
    'apple-pay',
  )
  expect(example.callouts.length).toBeGreaterThan(0)
})

test('the ranking header uses the title for the current scope', () => {
  expect(swift('AnswerScreen')).toMatch(
    /if let title = answer\.rankingTitle \{\s*SectionTitle\(title\)/,
  )
})

test('both hero backgrounds have continuous corners', () => {
  const hero = swift('Deck').split('struct AnswerHero: View')[1]
  for (const radius of ['12', '22']) {
    expect(hero).toContain(
      `RoundedRectangle(cornerRadius: ${radius}, style: .continuous)`,
    )
  }
})

test('the hero puts the dollar estimate below the rate in smaller type', () => {
  const hero = swift('Deck').split('struct AnswerHero: View')[1]
  expect(hero).toContain('pick.detail.split(separator: ", ", maxSplits: 1)')
  expect(hero).toContain('parts[1].hasPrefix("about $")')
  expect(hero).toMatch(
    /WholeWords\(hasAmount \? String\(parts\[0\]\) : pick\.detail\)\s*\.font\(\.figure\(\.title\)\)[\s\S]*?if hasAmount \{\s*WholeWords\(String\(parts\[1\]\)\)\s*\.font\(\.figure\(\.subheadline/,
  )
})

test('the personal answer folds its rule, assumptions, confidence and evidence by default', () => {
  const disclosure = swift('AnswerScreen')
    .split('struct AnswerExplanation: View')[1]
    ?.split('\n}\n')[0]
  expect(disclosure).toContain('@State private var open = false')
  expect(disclosure).toContain('DisclosureGroup(isExpanded: $open)')
  for (const field of ['rule', 'bonus', 'confidence', 'evidence']) {
    expect(disclosure).toContain(`explanation?.${field}`)
  }
  expect(disclosure).toContain('assumptions')
})

test('ranking and membership rows keep 28-point card art at all text sizes', () => {
  const screen = swift('AnswerScreen')
  expect(screen).toMatch(/ForEach\(answer\.rows\) \{ row in\s*RankRow\(/)
  for (const name of ['RankRow', 'MemberRowView']) {
    const row = (screen.split(`struct ${name}: View`)[1] ?? '').split(
      '\n}\n',
    )[0]
    expect(row).toMatch(
      /(?:layout|HStack[^\n]*) \{\s*CardArtView\(art: row\.card\.art, width: 28, scales: false\)/,
    )
  }
})

test.each([
  ['Whole Foods', 'amex-gold', '4x Amex Membership Rewards at supermarkets'],
  [
    'Home Depot',
    'chase-sapphire-preferred',
    '1x Chase Ultimate Rewards on everything else',
  ],
])('%s keeps the ordinary points wording for %s', (query, id, reason) => {
  const pick = answer({ query, today, wallet: { cards: [{ id }] } }).pick
  expect(pick).toMatchObject({ cardId: id, reason, compact: null })
})

test('issuer notes folded for explicitly named earners contain only merchant exclusions', async () => {
  const catalog = await loadCatalog()
  const notes = catalog.cards.flatMap((card) =>
    card.rules.flatMap((rule) =>
      rule.note &&
      rule.named?.earning?.length &&
      rule.named.not_earning?.length &&
      rule.exclude?.categories?.length
        ? [rule.note]
        : [],
    ),
  )
  expect(new Set(notes)).toEqual(
    new Set([
      'Superstores, convenience stores, warehouse clubs and meal-kit delivery services are not supermarkets.',
      'Not superstores or warehouse clubs.',
      'Groceries at superstores, warehouse clubs and convenience stores, and meal-kit delivery services, earn the 3x base rate.',
    ]),
  )
})

test.each([
  'hotels',
  'Hilton through Chase Travel',
  'flights',
  'car rentals',
  'Verizon',
  'taxes',
  'Uber Eats',
])('%s keeps the existing pick presentation in both scopes', (query) => {
  for (const cards of [wallet, undefined]) {
    expect(answer({ query, today, wallet: cards }).pick).toMatchObject({
      compact: null,
    })
  }
})

import { expect, test } from 'vitest'
import { answer, lockPick, useCatalog, watch } from '../ios/engine/entry.ts'
import { PICK_LINE_MAX } from '../ios/engine/pick-terms.ts'
import { loadCatalog } from '../src/data/load.ts'
import { membershipName } from '../src/engine/memberships.ts'
import { plainRuleNote } from '../src/engine/plain-notes.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { placeKinds } from '../site/app/place-kinds.ts'

const catalog = await loadCatalog()
useCatalog(catalog)
const TODAY = '2026-12-06'
const NOW = Date.parse('2026-12-06T18:00:00Z')
const COMMON = [
  'Whole Foods Market',
  'Target',
  'Shell',
  'Starbucks',
  'CVS',
  'Costco',
  "Lowe's",
  'Avis',
]
const labels = new Map(
  [...placeKinds(catalog).quick, ...placeKinds(catalog).more].map((k) => [
    k.key,
    k.label,
  ]),
)
const names = new Map(catalog.merchants.seed.map((m) => [m.id, m.name]))

// What the phone's answer may say beside a pick the glance shows: ties,
// which network a store takes and the cards it turns away, a cap nearly
// used, and a category the store may also count as that picks the same
// card.
const ALLOWED = [
  /also earns? .* here\./,
  /wins the tie/,
  /^Not every business takes /,
  /Can't use: /,
  /, and the pick is the same either way\.$/,
  /^Only \$[\d,.]+ left of the /,
]
const allowed = (line: string) => ALLOWED.some((re) => re.test(line))

function checkPick(
  wallet: object,
  phone: ReturnType<typeof answer>,
  cardId: string,
  what: string,
) {
  expect(phone.pick?.cardId, what).toBe(cardId)
  expect(phone.perks, what).toEqual([])
  expect(phone.protections, what).toEqual([])
  expect(phone.enroll, what).toEqual([])
  expect(phone.pick?.site ?? null, what).toBeNull()
  expect(phone.pick?.siteLines ?? [], what).toEqual([])
  for (const line of [...(phone.pick?.warnings ?? []), ...phone.callouts])
    expect(allowed(line), `${what}: ${line}`).toBe(true)
  for (const line of phone.footer)
    expect(line, what).not.toMatch(/^With .+, .+ would earn /)
  const card = catalog.cards.find((c) => c.id === cardId)
  const held = (wallet as { cards: { id: string }[] }).cards.some(
    (h) => h.id === cardId,
  )
  expect(card && held, what).toBeTruthy()
}

function checkRule(
  cardId: string,
  ruleId: string | null,
  what: string,
  lockScreen = false,
) {
  const card = catalog.cards.find((c) => c.id === cardId)
  const rule = card?.rules.find((r) => r.id === ruleId)
  expect(rule?.requires?.membership, what).toBeUndefined()
  expect(rule?.requires?.payment, what).toBeUndefined()
  expect(rule?.min_amount, what).toBeUndefined()
  expect(['any', 'in_store', undefined], what).toContain(rule?.channel)
  if (lockScreen && card?.only_at && rule?.note)
    expect(plainRuleNote(catalog, cardId, rule), what).toBe(true)
}

test('Watch and Lock Screen picks keep their structured holds across the catalog', () => {
  let shown = 0
  let held = 0
  for (const card of catalog.cards) {
    const wallet = {
      cards: [
        {
          id: card.id,
          enrolled: card.credits.filter((c) => c.enroll).map((c) => c.id),
        },
        ...(card.id === 'citi-double-cash' ? [] : [{ id: 'citi-double-cash' }]),
      ],
    }
    const own = [
      ...card.rules.flatMap((r) => r.match.merchants ?? []).slice(0, 2),
      ...card.credits.flatMap((c) => c.match?.merchants ?? []).slice(0, 2),
    ].flatMap((id) => names.get(id) ?? [])
    for (const store of [...new Set([...own, ...COMMON])]) {
      const phone = answer({ query: store, wallet, today: TODAY, whole: true })
      const lock = lockPick({ query: store, wallet, today: TODAY })
      const here = watch({
        wallet,
        today: TODAY,
        now: NOW,
        store: { query: store, seen: NOW },
      }).here
      const what = `${card.id} at ${store}`
      const picks: { cardId: string; ruleId: string | null }[] = [
        ...(lock.pick ? [{ ...lock.pick, ruleId: lock.pick.keys.ruleId }] : []),
        ...(here?.pick ? [{ ...here.pick, ruleId: here.detail.ruleId }] : []),
      ]
      for (const { cardId, ruleId } of picks) {
        shown += 1
        checkPick(wallet, phone, cardId, what)
        expect(phone.taxFee, what).toBeNull()
        checkRule(cardId, ruleId, what)
      }
      if (lock.pick)
        checkRule(lock.pick.cardId, lock.pick.keys.ruleId, what, true)
      if (lock.pick?.limit)
        expect(lock.pick.limit.length, what).toBeLessThanOrEqual(PICK_LINE_MAX)
      const credit = here?.detail.credit
      if (credit && here.pick) {
        const terms = card.credits.find((c) => c.id === credit.id)?.note
        if (terms) {
          expect(terms.length, what).toBeLessThanOrEqual(PICK_LINE_MAX)
          expect(here.pick.conditions, what).toContain(terms)
        }
      }
      if (!lock.pick) held += 1
      if (here && !here.pick && here.open === null)
        expect(phone.pick, `${card.id} at ${store}`).toBeNull()
    }
    const { everyday, kinds } = watch({ wallet, today: TODAY, now: NOW })
    for (const row of everyday) {
      if (!row.pick) continue
      const what = `${card.id} on ${row.id}`
      shown += 1
      checkRule(row.pick.cardId, row.detail.ruleId, what)
      const member = catalog.cards.find(
        (c) => c.id === row.pick?.cardId,
      )?.requires_membership
      // Holding a members-only card says the person is a member.
      const holding =
        member === undefined
          ? null
          : `Requires ${membershipName(catalog, member)}.`
      for (const line of row.pick.conditions.filter((l) => l !== holding))
        expect(line, what).not.toMatch(
          /^Requires (?!activation)|^Pay with|^Only (online|in-store|for|when)|^Spend at least|^Booked direct|booked through/,
        )
    }
    for (const row of kinds) {
      if (!row.pick) continue
      const key = row.id.slice('kind:'.length)
      const phone = answer({
        query: labels.get(key) ?? key,
        kind: key,
        kindFrom: 'picked',
        wallet,
        today: TODAY,
      })
      shown += 1
      checkPick(wallet, phone, row.pick.cardId, `${card.id} at ${row.id}`)
      checkRule(row.pick.cardId, row.detail.ruleId, `${card.id} at ${row.id}`)
    }
  }
  expect(shown).toBeGreaterThan(1000)
  expect(held).toBeGreaterThan(100)
}, 120_000)

test('a long rule note keeps the rate on the Lock Screen and stays in Watch details', () => {
  const gold = {
    cards: [{ id: 'amex-gold' }, { id: 'citi-double-cash' }],
  }
  const glance = () => ({
    lock: lockPick({ query: 'Whole Foods Market', wallet: gold, today: TODAY }),
    here: watch({
      wallet: gold,
      today: TODAY,
      now: NOW,
      store: { query: 'Whole Foods Market', seen: NOW },
    }).here,
  })
  const listed = glance()
  expect(listed.lock.pick?.keys.ruleId).toBe('us-supermarkets')
  expect(listed.here?.pick?.cardId).toBe('amex-gold')

  const note =
    'Supermarket purchases exclude superstores, warehouse clubs, convenience stores and meal-kit delivery services.'
  const changed: Catalog = {
    ...catalog,
    cards: catalog.cards.map((card) =>
      card.id === 'amex-gold'
        ? {
            ...card,
            rules: card.rules.map((r) =>
              r.id === 'us-supermarkets' ? { ...r, note } : r,
            ),
          }
        : card,
    ),
  }
  useCatalog(changed)
  try {
    const after = glance()
    expect(after.lock).toEqual(listed.lock)
    expect(after.here?.pick?.cardId).toBe('amex-gold')
    expect(after.here?.open).toBeNull()
    expect(after.here?.detail.conditions.join(' ')).toContain(note)
  } finally {
    useCatalog(catalog)
  }
})

test('Watch dining keeps the pick with either a long or short unapproved rule note', () => {
  const gold = { cards: [{ id: 'amex-gold' }] }
  const dining = () =>
    watch({ wallet: gold, today: TODAY, now: NOW }).kinds.find(
      (r) => r.id === 'kind:dining',
    )
  const expected = {
    pick: {
      cardId: 'amex-gold',
      name: 'Amex Gold',
      rate: '4x Amex Membership Rewards',
    },
    open: null,
    reason: null,
  }
  expect(dining()).toMatchObject(expected)
  expect(dining()?.detail.conditions.join(' ')).toMatch(/third-party delivery/i)

  const short = 'Paid in the app only.'
  useCatalog({
    ...catalog,
    cards: catalog.cards.map((card) =>
      card.id === 'amex-gold'
        ? {
            ...card,
            rules: card.rules.map((r) =>
              r.id === 'restaurants' ? { ...r, note: short } : r,
            ),
          }
        : card,
    ),
  })
  try {
    expect(dining()).toMatchObject(expected)
    expect(dining()?.detail.conditions).toContain(short)
  } finally {
    useCatalog(catalog)
  }
})

test('a pick an opening date could flip opens on the phone', () => {
  const wallet = {
    cards: [{ id: 'discover-it-miles' }, { id: 'citi-double-cash' }],
  }
  const phone = answer({ query: 'Target', wallet, today: TODAY, whole: true })
  expect(phone.pick?.cardId).toBe('citi-double-cash')
  expect(phone.assumes.join(' ')).toMatch(
    /rate may apply on Discover it Miles: .* Give the card's opening date/,
  )
  expect(lockPick({ query: 'Target', wallet, today: TODAY })).toEqual({
    pick: null,
    withheld: 'condition',
  })
  const here = watch({
    wallet,
    today: TODAY,
    now: NOW,
    store: { query: 'Target', seen: NOW },
  }).here
  expect(here?.pick).toBeNull()
  expect(here?.open).toBe('phone')

  const opened = {
    cards: [
      { id: 'discover-it-miles', opened: '2024-01-15' },
      { id: 'citi-double-cash' },
    ],
  }
  expect(
    lockPick({ query: 'Target', wallet: opened, today: TODAY }).pick?.cardId,
  ).toBe('citi-double-cash')
})

test('a pick a purchase minimum could flip opens on the phone', () => {
  const wallet = {
    cards: [
      { id: 'amex-business-platinum' },
      { id: 'chase-freedom-unlimited' },
    ],
  }
  const phone = answer({ query: 'Target', wallet, today: TODAY, whole: true })
  expect(phone.pick?.cardId).toBe('chase-freedom-unlimited')
  expect(phone.assumes).toContainEqual(
    expect.stringMatching(
      /^On a purchase of \$5,000 or more, Amex Business Platinum would earn /,
    ),
  )
  expect(lockPick({ query: 'Target', wallet, today: TODAY })).toEqual({
    pick: null,
    withheld: 'condition',
  })
  const here = watch({
    wallet,
    today: TODAY,
    now: NOW,
    store: { query: 'Target', seen: NOW },
  }).here
  expect(here?.pick).toBeNull()
  expect(here?.open).toBe('phone')

  const alone = { cards: [{ id: 'amex-business-platinum' }] }
  expect(
    lockPick({ query: 'Target', wallet: alone, today: TODAY }).pick?.cardId,
  ).toBe('amex-business-platinum')
})

test('a pick led by a ready credit stays when another card may earn more', () => {
  const wallet = {
    cards: [
      { id: 'chase-sapphire-reserve', enrolled: ['stubhub'] },
      { id: 'discover-it-miles' },
    ],
  }
  const phone = answer({ query: 'StubHub', wallet, today: TODAY, whole: true })
  expect(phone.pick?.cardId).toBe('chase-sapphire-reserve')
  expect(phone.assumes.join(' ')).toMatch(
    /rate may apply on Discover it Miles: .* Give the card's opening date/,
  )
  expect(
    lockPick({ query: 'StubHub', wallet, today: TODAY }).pick?.cardId,
  ).toBe('chase-sapphire-reserve')
  const here = watch({
    wallet,
    today: TODAY,
    now: NOW,
    store: { query: 'StubHub', seen: NOW },
  }).here
  expect(here?.pick?.cardId).toBe('chase-sapphire-reserve')
})

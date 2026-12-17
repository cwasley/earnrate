import { beforeAll, describe, expect, test } from 'vitest'
import { loadApplePoi, loadCatalog, loadPlaceWords } from '../src/data/load.ts'
import { bookPurchase } from '../src/engine/record.ts'
import { purchaseUndo, undoPurchase } from '../src/engine/purchase-undo.ts'
import {
  matchWalletCard,
  walletCardName,
} from '../src/engine/wallet-card-name.ts'
import type { Catalog } from '../src/schema/catalog.ts'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'
import {
  home,
  logPurchase,
  matchCard,
  nearby,
  recordPurchase,
  undoLogged,
  useApplePoi,
  useCatalog,
  usePlaceWords,
} from '../ios/engine/entry.ts'

const today = '2026-11-19'

let catalog: Catalog

beforeAll(async () => {
  catalog = await loadCatalog()
  useCatalog(catalog)
  useApplePoi(await loadApplePoi(undefined, catalog))
  usePlaceWords(await loadPlaceWords(undefined, catalog))
})

const walletOf = (cards: unknown[]): Wallet =>
  WalletSchema.parse({ version: 1, valuations: {}, memberships: [], cards })

const ids = (list: string[]) => walletOf(list.map((id) => ({ id })))

describe('Apple Wallet card names', () => {
  const match = (held: string[], name: string) =>
    matchWalletCard(catalog, ids(held), name).cardId

  test('a name that fits exactly one saved card is that card', () => {
    const held = [
      'amex-gold',
      'amex-delta-skymiles-gold',
      'chase-sapphire-preferred',
    ]
    expect(match(held, 'Gold Card')).toBe('amex-gold')
    expect(match(held, 'American Express® Gold Card')).toBe('amex-gold')
    expect(match(held, 'Amex Gold')).toBe('amex-gold')
    expect(match(held, 'Delta SkyMiles® Gold')).toBe('amex-delta-skymiles-gold')
    expect(match(held, 'Sapphire Preferred')).toBe('chase-sapphire-preferred')
    expect(match(held, 'CHASE SAPPHIRE PREFERRED VISA')).toBe(
      'chase-sapphire-preferred',
    )
    expect(match(['apple-card'], 'Apple Card')).toBe('apple-card')
  })

  test("the issuer's name for its card family is the one saved card of it", () => {
    expect(match(['discover-it-cash-back'], 'Discover it')).toBe(
      'discover-it-cash-back',
    )
    expect(match(['discover-it-cash-back', 'amex-gold'], 'DISCOVER IT')).toBe(
      'discover-it-cash-back',
    )
    expect(match(['discover-it-miles'], 'Discover it')).toBe(
      'discover-it-miles',
    )
    const two = ['discover-it-cash-back', 'discover-it-miles']
    expect(matchWalletCard(catalog, ids(two), 'Discover it')).toEqual({
      cardId: null,
      candidates: two,
    })
    expect(match(['discover-it-cash-back'], 'Discover')).toBeNull()
    expect(match(['discover-it-cash-back'], 'Discover Debit')).toBeNull()
    expect(
      match(['caltech-efcu-platinum-mastercard'], 'Caltech EFCU'),
    ).toBeNull()
  })

  test('an issuer alone, or two saved cards that fit, is never a guess', () => {
    const amex = ['amex-gold', 'amex-platinum']
    expect(matchWalletCard(catalog, ids(amex), 'American Express')).toEqual({
      cardId: null,
      candidates: amex,
    })
    expect(match(['amex-gold'], 'American Express')).toBeNull()
    expect(match(['amex-gold'], 'Chase')).toBeNull()
  })

  test("a card that isn't saved doesn't match a saved card it sounds like", () => {
    expect(match(['amex-business-gold'], 'Gold Card')).toBeNull()
    expect(match(['chase-sapphire-preferred'], 'Sapphire Reserve')).toBeNull()
    expect(
      match(['chase-sapphire-preferred'], 'Chase Total Checking'),
    ).toBeNull()
    expect(match(['chase-sapphire-preferred'], 'Debit Card')).toBeNull()
    expect(match([], 'Gold Card')).toBeNull()
    expect(match(['amex-gold'], '')).toBeNull()
  })

  test('a last four is dropped and a card number never kept', () => {
    expect(walletCardName('Gold Card •••• 1005')).toBe('Gold Card')
    expect(walletCardName(['4111', '1111', '1111', '1111'].join(' '))).toBe('')
    expect(match(['amex-gold'], 'Gold Card ••1005')).toBe('amex-gold')
    expect(
      matchCard({ wallet: ids(['amex-gold']), name: 'Gold Card 1005' }),
    ).toEqual({
      name: 'Gold Card',
      cardId: 'amex-gold',
      candidates: ['amex-gold'],
      ask: 'Which card is “Gold Card”?',
    })
  })
})

describe('taking a recorded purchase back out', () => {
  test('undo after later purchases takes out only this one', () => {
    const wallet = walletOf([{ id: 'amex-gold' }])
    const first = {
      cardId: 'amex-gold',
      merchant: 'Whole Foods',
      amount: 80,
      channel: null,
      date: today,
    }
    const booked = bookPurchase(catalog, wallet, first)
    const undo = purchaseUndo('amex-gold', booked, null)
    const later = bookPurchase(catalog, booked.wallet, { ...first, amount: 20 })
    const back = undoPurchase(catalog, later.wallet, undo)
    expect(back.cards[0]?.cap_usage).toEqual({
      'us-supermarkets': { period: '2026', spent: 20 },
    })
  })

  test('a period that has rolled over is left alone', () => {
    const wallet = walletOf([{ id: 'amex-gold' }])
    const booked = bookPurchase(catalog, wallet, {
      cardId: 'amex-gold',
      merchant: 'Whole Foods',
      amount: 80,
      channel: null,
      date: '2026-12-30',
    })
    const undo = purchaseUndo('amex-gold', booked, null)
    const next = walletOf([
      {
        id: 'amex-gold',
        cap_usage: { 'us-supermarkets': { period: '2027', spent: 50 } },
      },
    ])
    expect(undoPurchase(catalog, next, undo)).toEqual(next)
  })

  test('a welcome bonus the purchase reached is open again', () => {
    const wallet = walletOf([
      {
        id: 'chase-sapphire-preferred',
        bonus: { opened: '2026-11-01', spent: 4900 },
      },
    ])
    const booked = bookPurchase(catalog, wallet, {
      cardId: 'chase-sapphire-preferred',
      merchant: 'Dining',
      amount: 200,
      channel: null,
      date: today,
    })
    expect(booked.wallet.cards[0]?.bonus).toMatchObject({
      spent: 5100,
      met: '2026-11',
    })
    const back = undoPurchase(
      catalog,
      booked.wallet,
      purchaseUndo('chase-sapphire-preferred', booked, null),
    )
    expect(back.cards[0]?.bonus).toEqual({ opened: '2026-11-01', spent: 4900 })
  })
})

describe('the iPhone app logs an Apple Pay purchase', () => {
  test('it records as "I used it" does, with the same sentence', () => {
    const wallet = ids(['amex-gold', 'citi-double-cash'])
    const asked = { wallet, cardId: 'amex-gold', amount: 80, today }
    const logged = logPurchase({ ...asked, merchant: 'Whole Foods Market' })
    const used = recordPurchase({
      ...asked,
      query: 'Whole Foods Market',
      whole: true,
    })
    if (!used.ok) throw new Error(used.error)
    expect(logged).toMatchObject({
      status: 'recorded',
      store: 'Whole Foods Market',
      message: used.message,
      wallet: used.wallet,
      better: null,
    })
    expect(used.undo).toEqual(logged.undo)
    expect(used.tally).toEqual(logged.tally)
    expect(logged.undo).toEqual({
      cardId: 'amex-gold',
      cap: { key: 'us-supermarkets', period: '2026', amount: 80 },
      bonus: null,
      milestones: [],
      credits: [],
      enrolled: null,
    })
    if (logged.undo === null) throw new Error('no undo')
    const back = undoLogged({ wallet: logged.wallet, undo: logged.undo })
    expect(back.wallet?.cards[0]?.cap_usage).toEqual({
      'us-supermarkets': { period: '2026', spent: 0 },
    })
  })

  test('a routine receipt can omit the counter paragraph while preserving the full engine message', () => {
    const wallet = ids(['apple-card', 'chase-freedom-unlimited'])
    const cardId = 'apple-card'
    const amount = 10
    const tapped = logPurchase({
      wallet,
      cardId,
      amount,
      today,
      merchant: 'Target',
    })
    expect(tapped).toMatchObject({
      status: 'nothing',
      routineNoCounter: true,
      message: expect.stringMatching(/^Nothing to track:/),
    })
    expect(
      recordPurchase({ wallet, cardId, amount, today, query: 'Target 80' }),
    ).toMatchObject({
      ok: true,
      recorded: false,
      store: 'Target',
      tally: { spentCents: 1000, earnedCents: 10 },
      routineNoCounter: true,
    })
    const rolled = walletOf([
      {
        id: 'amex-gold',
        cap_usage: { 'us-supermarkets': { period: '2027', spent: 50 } },
      },
    ])
    expect(
      logPurchase({
        wallet: rolled,
        cardId: 'amex-gold',
        amount,
        today,
        merchant: 'Whole Foods',
      }),
    ).toMatchObject({
      status: 'nothing',
      routineNoCounter: false,
      message: expect.stringMatching(/already counting/),
    })
  })

  test('manual category evidence identifies guesses separately from explicit and curated choices', () => {
    const wallet = ids(['apple-card', 'amex-gold'])
    const request = {
      wallet,
      cardId: 'apple-card',
      amount: 20,
      today,
      query: 'Joe’s Bar & Grill',
      whole: true,
      kind: 'dining',
    }
    expect(recordPurchase({ ...request, kindFrom: 'guess' })).toMatchObject({
      tally: { skip: 'guess' },
      categoryEvidence: expect.stringMatching(/^Guessed from the name:/),
    })
    expect(recordPurchase({ ...request, kindFrom: 'picked' })).toMatchObject({
      tally: { skip: null },
      categoryEvidence: expect.stringMatching(/^You said/),
    })
    expect(recordPurchase({ ...request, kindFrom: 'apple' })).toMatchObject({
      tally: { skip: null },
      categoryEvidence: expect.stringMatching(/^Counted as/),
    })
    expect(
      recordPurchase({ ...request, kindFrom: 'guess', query: 'Target' }),
    ).toMatchObject({
      tally: { skip: null },
      categoryEvidence: null,
    })
  })

  test('a card that earned 1 point less than another saved card gets a note', () => {
    const wallet = ids(['amex-gold', 'citi-double-cash'])
    const logged = logPurchase({
      wallet,
      cardId: 'citi-double-cash',
      merchant: 'Whole Foods Market',
      amount: 60,
      today,
    })
    expect(logged.status).toBe('nothing')
    expect(logged.message).toMatch(/^Nothing to track: Citi Double Cash/)
    expect(logged.better).toMatch(
      /^Amex Gold would have earned 4x here: about \$[\d.]+ more\.$/,
    )
    expect(logged.storeKey).toBe('whole-foods')
  })

  test('an Uber ride logged abroad leaves Uber Cash alone', () => {
    const ride = {
      wallet: ids(['amex-gold']),
      cardId: 'amex-gold',
      merchant: 'Uber',
      amount: 10,
      today,
    }
    expect(logPurchase({ ...ride, abroad: true }).status).toBe('nothing')
    expect(logPurchase({ ...ride, merchant: 'Uber abroad' }).status).toBe(
      'nothing',
    )
    expect(logPurchase(ride)).toMatchObject({
      status: 'recorded',
      undo: { credits: [{ id: 'uber-cash', amount: 10 }] },
    })
  })

  test('no note when the purchase counted toward the welcome bonus on the card used', () => {
    const asked = {
      cardId: 'citi-double-cash',
      merchant: 'Whole Foods Market',
      amount: 60,
      today,
    }
    const plain = logPurchase({
      ...asked,
      wallet: ids(['amex-gold', 'citi-double-cash']),
    })
    expect(plain.better).not.toBeNull()
    const logged = logPurchase({
      ...asked,
      wallet: walletOf([
        { id: 'amex-gold' },
        { id: 'citi-double-cash', bonus: { opened: '2026-11-01', spent: 200 } },
      ]),
    })
    expect(logged.status).toBe('recorded')
    expect(logged.undo?.bonus).not.toBeNull()
    expect(logged.better).toBeNull()
  })

  test('no note when the gap is under a point', () => {
    const wallet = ids(['citi-double-cash', 'chase-freedom-unlimited'])
    const logged = logPurchase({
      wallet,
      cardId: 'citi-double-cash',
      merchant: 'Home Depot',
      amount: 100,
      today,
    })
    expect(logged.better).toBeNull()
  })

  test('a credit and a spend bonus are both taken back out by Undo', () => {
    const wallet = walletOf([{ id: 'amex-platinum', enrolled: ['lululemon'] }])
    const logged = logPurchase({
      wallet,
      cardId: 'amex-platinum',
      merchant: 'lululemon',
      amount: 50,
      today,
    })
    expect(logged.status).toBe('recorded')
    expect(logged.better).toBeNull()
    expect(logged.undo?.credits).toEqual([
      {
        cardId: 'amex-platinum',
        id: 'lululemon',
        period: '2026-Q4',
        amount: 50,
      },
    ])
    expect(logged.undo?.milestones.length).toBeGreaterThan(0)
    if (logged.undo === null) throw new Error('no undo')
    const back = undoLogged({ wallet: logged.wallet, undo: logged.undo })
    const card = back.wallet?.cards[0]
    expect(card?.credit_usage?.lululemon?.used).toBe(0)
    for (const usage of Object.values(card?.milestone_usage ?? {}))
      expect(usage.spent).toBe(0)
  })

  test('a store earnrate does not know asks what kind of place it is', () => {
    const wallet = ids(['amex-gold'])
    const asked = {
      wallet,
      cardId: 'amex-gold',
      merchant: 'Zyxwv Qrst',
      amount: 12,
      today,
    }
    const logged = logPurchase(asked)
    expect(logged.status).toBe('store')
    expect(logged.message).toBe('What kind of place is “Zyxwv Qrst”?')
    expect(logged.kinds?.quick.length).toBeGreaterThan(0)
    expect(logged.kinds?.other).toEqual({
      key: 'other',
      label: 'None of these',
    })
    const grocery = logPurchase({ ...asked, kind: 'grocery.supermarket' })
    expect(grocery.status).toBe('recorded')
    expect(grocery.store).toBe('Zyxwv Qrst')
    const other = logPurchase({ ...asked, kind: 'other' })
    expect(other.status).toBe('nothing')
  })

  test('a store guessed from its name counts as Card for here would take it, and says so', () => {
    const wallet = ids(['amex-gold', 'citi-double-cash'])
    const asked = { wallet, cardId: 'amex-gold', amount: 12, today }
    const logged = logPurchase({ ...asked, merchant: 'Joe’s Bar & Grill' })
    const here = nearby({
      places: [{ name: 'Joe’s Bar & Grill', category: null, meters: 10 }],
      wallet,
      today,
    }).rows[0]
    expect(here?.kindFrom).toBe('guess')
    expect(logged).toMatchObject({
      status: 'recorded',
      store: 'Joe’s Bar & Grill',
      kind: here?.kind,
      kindFrom: 'guess',
      tally: { skip: 'guess' },
      better: null,
    })
    expect(logged.message).toMatch(
      /^Guessed from the name: a restaurant\. Recorded \$12 on Amex Gold toward its restaurants cap/,
    )
    expect(logged.kinds?.quick.length).toBeGreaterThan(0)
    expect(logged.undo).not.toBeNull()
  })

  test("the person's own pick for a place by that name wins over a guess", () => {
    const wallet = ids(['amex-gold'])
    const asked = { wallet, cardId: 'amex-gold', amount: 12, today }
    const picked = logPurchase({
      ...asked,
      merchant: 'Zyxwv Qrst',
      picked: 'grocery.supermarket',
    })
    expect(picked).toMatchObject({
      status: 'recorded',
      kind: 'grocery.supermarket',
      kindFrom: 'picked',
    })
    expect(picked.kinds?.quick.length).toBeGreaterThan(0)
    expect(picked.message).toMatch(/^You said this is a supermarket\. /)
    const over = logPurchase({
      ...asked,
      merchant: 'Joe’s Bar & Grill',
      picked: 'grocery.supermarket',
    })
    expect(over.kindFrom).toBe('picked')
    expect(
      logPurchase({ ...asked, merchant: 'Zyxwv Qrst', picked: 'nope' }),
    ).toMatchObject({ status: 'store', kindFrom: null })
    const known = logPurchase({
      ...asked,
      merchant: 'Whole Foods Market',
      picked: 'dining',
    })
    expect(known).toMatchObject({ kind: null, kindFrom: null })
    expect(known.undo?.cap?.key).toBe('us-supermarkets')
    const listed = logPurchase({
      ...asked,
      merchant: 'Joe’s Bar & Grill',
      kind: 'grocery.supermarket',
    })
    expect(listed).toMatchObject({ kindFrom: null, kinds: null })
    expect(listed.message).toMatch(/^Recorded /)
  })

  test('a store with no kind yet counts toward the welcome bonus right away', () => {
    const wallet = walletOf([
      { id: 'amex-gold' },
      {
        id: 'chase-sapphire-preferred',
        bonus: { opened: '2026-11-01', spent: 200 },
      },
    ])
    const asked = {
      wallet,
      cardId: 'chase-sapphire-preferred',
      merchant: 'Zyxwv Qrst',
      amount: 20,
      today,
    }
    const waiting = logPurchase(asked)
    expect(waiting).toMatchObject({
      status: 'store',
      tally: { kind: 'unknown', spentCents: 2000 },
      message: 'What kind of place is “Zyxwv Qrst”?',
      better: null,
    })
    expect(waiting.kinds?.quick.length).toBeGreaterThan(0)
    expect(waiting.counted).toMatch(
      /^Welcome bonus on Chase Sapphire Preferred: \$220 of \$[\d,]+ spent/,
    )
    const held = (w: Wallet | null) =>
      w?.cards.find((h) => h.id === 'chase-sapphire-preferred')
    expect(held(waiting.wallet)?.bonus?.spent).toBe(220)
    expect(waiting.undo?.cap).toBeNull()

    // Picking the kind takes the early count back out and counts it whole.
    if (waiting.undo === null) throw new Error('no undo')
    const back = undoLogged({ wallet: waiting.wallet, undo: waiting.undo })
    expect(held(back.wallet)?.bonus?.spent).toBe(200)
    const whole = logPurchase({
      ...asked,
      wallet: back.wallet,
      kind: 'dining',
    })
    expect(whole.status).toBe('recorded')
    expect(held(whole.wallet)?.bonus?.spent).toBe(220)

    const nothing = logPurchase({ ...asked, cardId: 'amex-gold' })
    expect(nothing).toMatchObject({
      status: 'store',
      wallet: null,
      undo: null,
      counted: null,
      tally: { kind: 'unknown', spentCents: 2000 },
    })
  })

  test('editing an earlier provisional purchase reconciles a later bonus crossing', () => {
    const cardId = 'chase-sapphire-preferred'
    const asked = { cardId, merchant: 'Zyxwv Qrst', today, amount: 60 }
    const bonus = { opened: '2026-11-01', spent: 4900 }
    const first = logPurchase({
      ...asked,
      wallet: walletOf([{ id: cardId, bonus }]),
    })
    expect(first.status).toBe('store')
    const later = logPurchase({
      ...asked,
      wallet: first.wallet,
      merchant: 'Whole Foods',
      amount: 50,
    })
    expect(later.wallet?.cards[0]?.bonus?.met).toBe('2026-11')
    let wallet = later.wallet
    let undo = first.undo
    for (const kind of ['dining', 'other']) {
      if (!undo) throw new Error('no undo')
      wallet = undoLogged({ wallet, undo }).wallet
      expect(wallet?.cards[0]?.bonus).toEqual({ ...bonus, spent: 4950 })
      const edited = logPurchase({ ...asked, wallet, kind })
      wallet = edited.wallet
      undo = edited.undo
      expect(wallet?.cards[0]?.bonus).toEqual({
        ...bonus,
        spent: 5010,
        met: '2026-11',
      })
    }
  })

  test.each([
    [4900, 4960, '2026-11', '2026-11'],
    [4900, 4961, '2026-11', '2026-11'],
    [5100, 5101, '2026-10', undefined],
    [4900, 4960, undefined, undefined],
    [undefined, 5000, '2026-11', undefined],
    [undefined, 5000, '2026-10', '2026-10'],
  ] as const)(
    'goal %s, spent %s, month %s becomes %s after Undo',
    (spend, spent, met, expected) => {
      const id =
        spend === undefined ? 'no-longer-listed' : 'chase-sapphire-preferred'
      const bonus = {
        opened: '2026-10-01',
        by: '2027-01-01',
        dollars: 500,
        spend,
        spent,
        met,
      }
      const wallet = walletOf([{ id, bonus }])
      const undo = {
        cardId: id,
        cap: null,
        bonus: { amount: 60, met: '2026-11' },
        milestones: [],
        credits: [],
        enrolled: null,
      }
      expect(undoLogged({ wallet, undo }).wallet?.cards[0]?.bonus).toEqual({
        ...bonus,
        spent: spent - 60,
        met: expected,
      })
    },
  )

  test('a card no longer saved is not counted', () => {
    const logged = logPurchase({
      wallet: ids(['amex-gold']),
      cardId: 'citi-double-cash',
      merchant: 'Whole Foods',
      amount: 10,
      today,
    })
    expect(logged).toMatchObject({
      status: 'failed',
      message: 'That card is no longer in My wallet.',
      wallet: null,
    })
  })

  test('the setup guide and list say it in plain words', () => {
    const text = home({ ios: 26 }).applePay
    expect(text.title).toBe('Log Apple Pay purchases')
    expect(text.steps.length).toBeLessThanOrEqual(6)
    for (const line of [...text.steps, ...text.limits, text.lead, text.privacy])
      expect(line).toMatch(/[.!?]$/)
  })

  test("the setup steps follow the phone's iOS version", () => {
    const before = home({ ios: 26 }).applePay
    expect(before.steps[1]).toBe('Tap +, then Transaction.')
    expect(before.steps.join(' ')).toContain('Shortcut Input')
    expect(before.steps.join(' ')).toContain('Run Immediately')

    for (const ios of [27, 28]) {
      const text = home({ ios }).applePay
      expect(text.steps).toEqual([
        'Open Shortcuts and go back to Library. Tap Automation.',
        'Tap +. If a “describe a shortcut” box appears, tap Edit.',
        'At the bottom, tap Automation. Scroll to Wallet and tap it. Leave it on Any Card.',
        'Search for earnrate and tap Log a Purchase.',
        'Tap Amount, then Select Variable, then Transaction. Tap that Transaction and choose Amount.',
        'Do the same for Store (choose Merchant) and Card (choose Card or Pass).',
        'Go back to Automation. It saves itself, switched on.',
      ])
      for (const line of text.steps) expect(line).toMatch(/[.!?]$/)
      expect({ ...text, steps: before.steps, shortcut: null }).toEqual(before)
    }
    expect(home().applePay.steps).toEqual(home({ ios: 27 }).applePay.steps)
  })
})

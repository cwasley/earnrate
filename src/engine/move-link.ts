// A wallet moved from earnrate.dev to the iPhone app, written into the
// address after the #, which browsers never send to a server:
// `m=<version>/<date>/<cards>/<memberships>/<point values>/<cards you've had>`.
// Cards, pick options, credits, activations, memberships and currencies go
// by /rate's short codes (link-codes.ts). After a card's code:
//   .p<option>  a category pick       .a<rule>  an activation
//   .u<credit>  a credit used         .x<credit>  a credit not used
//   .c<credit>~<dollars>~<period>     dollars of a credit used this period
//   .n<night>~<dollars>               what a free night is worth to them
//   .o<yyyymmdd>  opened              .r<mmdd>  renewal (anniversary)
//   .b<opened>~<spent>~<spend>~<by>~<points>~<dollars>~<met>  welcome bonus
//      Only v2 allows c before the dollars for a fixed statement credit.
//   .g<yyyymm>  the month a bonus posted (.g0: it never paid one)
// Dollars there write the decimal point as _. A card you've had is its code
// with .o, .c (closed), .g and .m (bonus spend reached), all months. The date is the day the link was made, so
// picks are filed under the period they were made in. The site writes the
// link and the app reads it, both with this code.
// Picks for a later period go in a part of their own, which readers from
// before it skip: `&n=<cards>`, each a card's code with .q<period>, then
// .p<option> for each pick and .s<choice>~<yyyymmdd> for the day a choice's
// picks start.
import {
  WalletCardSchema,
  WalletSchema,
  type Wallet,
  type WalletCard,
} from '../schema/wallet.ts'
import type { Catalog } from '../schema/catalog.ts'
import {
  activationByCode,
  choiceByCode,
  codeTables,
  creditByCode,
  creditIds,
  currentPicks,
  liveActivations,
  optionByCode,
  optionKey,
  pickPeriod,
  realDate,
  shortCode,
} from './link-codes.ts'
import { num } from './text.ts'

export const MOVE_VERSION = '2'
// earnrate.dev's address for a move link. www, not the bare domain: Safari
// opens a link in the app only when it leads to another domain than the
// page it's on, and the button is on earnrate.dev itself.
export const MOVE_ORIGIN = 'https://www.earnrate.dev'

export const MOVE_MAX_CARDS = 40
export const MOVE_MAX_PAST = 60
// Far past any real wallet's link; a longer one isn't read at all.
export const MOVE_MAX_LENGTH = 8000

export type MoveLink = {
  made: string
  wallet: Wallet
  // Cards the link names that this copy of earnrate doesn't know yet.
  unknown: number
}

export type DecodedMove =
  { ok: true; link: MoveLink } | { ok: false; message: string }

export const MOVE_DAMAGED =
  "This link is damaged or cut short, so its cards can't be added. Make the link again."
export const MOVE_NEWER =
  'This link was made by a newer version of earnrate. Update the app, then open the link again.'
export const MOVE_EMPTY =
  'This link has no cards earnrate knows yet. Update the app, then open the link again.'

class Refused extends Error {}

const compactDay = (d: string) => d.replaceAll('-', '')
const compactMonth = (m: string) => m.replace('-', '')
const dayOf = (s: string) => {
  const d = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`
  if (!/^\d{8}$/.test(s) || !realDate(d)) throw new Refused(MOVE_DAMAGED)
  return d
}
const monthOf = (s: string) => {
  if (!/^\d{4}(0[1-9]|1[0-2])$/.test(s)) throw new Refused(MOVE_DAMAGED)
  return `${s.slice(0, 4)}-${s.slice(4, 6)}`
}
// Dollars inside a card's segments, with _ for the decimal point, since a
// dot starts the next segment: 1234_5 is $1,234.50.
const money = (n: number) => num(n).replace('.', '_')
const DOLLARS = /^\d{1,7}(?:_\d{1,2})?$/
const dollarsOf = (s: string) => {
  if (!DOLLARS.test(s)) throw new Refused(MOVE_DAMAGED)
  return Number(s.replace('_', '.'))
}
const CODE = /^[0-9a-z]{4}$/
const PERIOD = /^\d{4}(-Q[1-4]|-H[12]|-(0[1-9]|1[0-2]))?$/

const valueOf = (v: Wallet['valuations'][string]) =>
  typeof v === 'number' ? v : v.value

function cardToken(catalog: Catalog, held: WalletCard, made: string): string {
  const card = catalog.cards.find((c) => c.id === held.id)
  if (!card) return ''
  const known = creditIds(card)
  const picks = currentPicks(card, held, made)
  const credit = (id: string) => shortCode('credit', id)
  const parts = [
    shortCode('card', held.id),
    ...card.choices.flatMap((choice) =>
      (picks[choice.id] ?? []).map(
        (o) => `p${shortCode('option', optionKey(choice.id, o))}`,
      ),
    ),
    ...liveActivations(card, held, made).map(
      (id) => `a${shortCode('activation', id)}`,
    ),
    ...(held.enrolled ?? [])
      .filter((id) => known.includes(id))
      .map((id) => `u${credit(id)}`),
    ...(held.skipped_credits ?? [])
      .filter((id) => known.includes(id))
      .map((id) => `x${credit(id)}`),
    ...Object.entries(held.credit_usage ?? {})
      .filter(([id, u]) => known.includes(id) && u.used > 0)
      .map(([id, u]) => `c${credit(id)}~${money(u.used)}~${u.period}`),
    ...Object.entries(held.night_values ?? {})
      .filter(([id]) => known.includes(id))
      .map(([id, dollars]) => `n${credit(id)}~${money(dollars)}`),
    ...(held.opened ? [`o${compactDay(held.opened)}`] : []),
    ...(held.anniversary ? [`r${held.anniversary.replace('-', '')}`] : []),
  ]
  const b = held.bonus
  if (b) {
    const fields = [
      compactDay(b.opened),
      b.spent > 0 ? money(b.spent) : '',
      b.spend === undefined ? '' : money(b.spend),
      b.by === undefined ? '' : compactDay(b.by),
      b.points === undefined ? '' : String(Math.round(b.points)),
      b.dollars === undefined
        ? ''
        : `${b.statement_credit ? 'c' : ''}${money(b.dollars)}`,
      b.met === undefined ? '' : compactMonth(b.met),
    ]
    while (fields.at(-1) === '') fields.pop()
    parts.push(`b${fields.join('~')}`)
  }
  if (held.bonus_received !== undefined)
    parts.push(
      `g${held.bonus_received === false ? '0' : compactMonth(held.bonus_received)}`,
    )
  return parts.join('.')
}

// Only what the card lists, which is all a reader keeps and what bounds the
// link's length. An older set goes only with the newer picks, since alone it
// would stand as the latest.
function nextToken(catalog: Catalog, held: WalletCard, made: string): string[] {
  const card = catalog.cards.find((c) => c.id === held.id)
  const next = held.next_chosen
  if (!card || !next) return []
  if (
    held.chosen &&
    next.period < held.chosen.period &&
    Object.keys(currentPicks(card, held, made)).length === 0
  )
    return []
  const picks = card.choices.flatMap((choice) =>
    (next.picks[choice.id] ?? [])
      .filter((o) => o in choice.options)
      .map((o) => `p${shortCode('option', optionKey(choice.id, o))}`),
  )
  if (picks.length === 0) return []
  return [
    [
      shortCode('card', held.id),
      `q${next.period}`,
      ...picks,
      ...card.choices.flatMap(({ id }) => {
        const day = next.starts?.[id]
        return day ? [`s${shortCode('choice', id)}~${compactDay(day)}`] : []
      }),
    ].join('.'),
  ]
}

// Whether a wallet can be moved by link: some card earnrate knows, and not
// more than a link holds.
export function movable(catalog: Catalog, wallet: Wallet): boolean {
  const known = wallet.cards.filter((c) =>
    catalog.cards.some((x) => x.id === c.id),
  )
  return known.length > 0 && known.length <= MOVE_MAX_CARDS
}

// The fragment (without the #) for `wallet`, made on `made`.
export function encodeMove(
  catalog: Catalog,
  wallet: Wallet,
  made: string,
): string {
  const knownCard = (id: string) => catalog.cards.some((c) => c.id === id)
  const past = (wallet.past_cards ?? [])
    .filter((p) => knownCard(p.id))
    .slice(0, MOVE_MAX_PAST)
    .map((p) =>
      [
        shortCode('card', p.id),
        ...(p.opened ? [`o${compactMonth(p.opened)}`] : []),
        ...(p.closed ? [`c${compactMonth(p.closed)}`] : []),
        ...(p.bonus_received === undefined
          ? []
          : [
              `g${p.bonus_received === false ? '0' : compactMonth(p.bonus_received)}`,
            ]),
        ...(p.bonus_met ? [`m${compactMonth(p.bonus_met)}`] : []),
      ].join('.'),
    )
  const cards = wallet.cards
    .filter((h) => knownCard(h.id))
    .slice(0, MOVE_MAX_CARDS)
  const version = cards.some((h) => h.bonus?.statement_credit)
    ? MOVE_VERSION
    : '1'
  const sections = [
    made,
    cards.map((h) => cardToken(catalog, h, made)).join(','),
    wallet.memberships
      .filter((m) => catalog.memberships.some((x) => x.id === m))
      .map((m) => shortCode('membership', m))
      .join(','),
    Object.entries(wallet.valuations)
      .flatMap(([id, v]) => {
        const cents = valueOf(v)
        return cents === undefined ||
          !catalog.currencies.some((c) => c.id === id)
          ? []
          : [`${shortCode('currency', id)}:${num(cents)}`]
      })
      .join(','),
    past.join(','),
  ]
  while (sections.at(-1) === '') sections.pop()
  const next = cards.flatMap((h) => nextToken(catalog, h, made))
  return `m=${[version, ...sections].join('/')}${next.length > 0 ? `&n=${next.join(',')}` : ''}`
}

export const moveUrl = (catalog: Catalog, wallet: Wallet, made: string) =>
  `${MOVE_ORIGIN}/move#${encodeMove(catalog, wallet, made)}`

// The `m=` part of a fragment ("#m=1/…" or "m=1/…"), or null without one.
export const movePart = (fragment: string) => partOf(fragment, 'm')

function partOf(fragment: string, name: string): string | null {
  const text = fragment.replace(/^#/, '')
  for (const part of text.split('&'))
    if (part.startsWith(`${name}=`)) return part.slice(name.length + 1)
  return null
}

// Reads a move link. Anything malformed refuses the whole link; cards,
// picks, credits and memberships this copy of earnrate doesn't know yet
// (the site's card data can be newer than the app's) are left out.
export function decodeMove(catalog: Catalog, fragment: string): DecodedMove {
  const part = movePart(fragment)
  const next = partOf(fragment, 'n')
  if (part === null || part.length + (next?.length ?? 0) > MOVE_MAX_LENGTH)
    return { ok: false, message: MOVE_DAMAGED }
  try {
    const link = readMove(catalog, decodeURIComponent(part))
    if (next !== null) addNext(catalog, link.wallet, decodeURIComponent(next))
    return { ok: true, link }
  } catch (e) {
    return {
      ok: false,
      message: e instanceof Refused ? e.message : MOVE_DAMAGED,
    }
  }
}

// Puts the `n=` part's picks on the wallet's cards. Cards and options this
// copy doesn't know are left out, as in the rest of the link.
function addNext(catalog: Catalog, wallet: Wallet, text: string): void {
  const codes = codeTables(catalog).card
  const seen = new Set<string>()
  for (const token of text.split(',')) {
    const [cardCode = '', period = '', ...rest] = token.split('.')
    const at = rest.findIndex((s) => s.startsWith('s'))
    const days = (at === -1 ? [] : rest.splice(at)).map((s) => s.split('~'))
    if (
      !CODE.test(cardCode) ||
      seen.has(cardCode) ||
      !period.startsWith('q') ||
      !PERIOD.test(period.slice(1)) ||
      rest.length === 0 ||
      !rest.every((s) => s.startsWith('p') && CODE.test(s.slice(1))) ||
      !days.every(
        ([c = '', , ...more]) =>
          c.startsWith('s') && CODE.test(c.slice(1)) && more.length === 0,
      ) ||
      new Set(days.map(([c]) => c)).size !== days.length
    )
      throw new Refused(MOVE_DAMAGED)
    seen.add(cardCode)
    const from = days.map(([c = '', day = '']) => [c.slice(1), dayOf(day)])
    const id = codes.get(cardCode)
    const card = catalog.cards.find((c) => c.id === id)
    const held = wallet.cards.find((c) => c.id === id)
    if (!card || !held) continue
    const picks: Record<string, string[]> = {}
    for (const segment of rest) {
      const found = optionByCode(card, segment.slice(1))
      if (found) (picks[found.choice.id] ??= []).push(found.option)
    }
    if (Object.keys(picks).length === 0) continue
    const starts = Object.fromEntries(
      from.flatMap(([c = '', day]) => {
        const choice = choiceByCode(card, c)
        return choice !== null && choice in picks ? [[choice, day]] : []
      }),
    ) as Record<string, string>
    const parsed = WalletCardSchema.shape.next_chosen.safeParse({
      period: period.slice(1),
      picks,
      ...(Object.keys(starts).length > 0 ? { starts } : {}),
    })
    if (!parsed.success) throw new Refused(MOVE_DAMAGED)
    held.next_chosen = parsed.data
  }
}

function readMove(catalog: Catalog, text: string): MoveLink {
  const parts = text.split('/')
  const [
    version,
    made = '',
    cardPart = '',
    memberPart = '',
    valuePart = '',
    pastPart = '',
  ] = parts
  if (version !== '1' && version !== MOVE_VERSION) {
    if (
      version !== undefined &&
      /^\d+$/.test(version) &&
      Number(version) > Number(MOVE_VERSION)
    )
      throw new Refused(MOVE_NEWER)
    throw new Refused(MOVE_DAMAGED)
  }
  if (parts.length > 6 || !realDate(made)) throw new Refused(MOVE_DAMAGED)
  const tables = codeTables(catalog)
  const list = (s: string) => (s === '' ? [] : s.split(','))
  const code = (c: string) => {
    if (!/^[0-9a-z]{4}$/.test(c)) throw new Refused(MOVE_DAMAGED)
    return c
  }
  const lookup = (map: Map<string, string | null>, c: string) =>
    map.get(code(c)) ?? null

  const cardTokens = list(cardPart)
  if (cardTokens.length === 0 || cardTokens.length > MOVE_MAX_CARDS)
    throw new Refused(MOVE_DAMAGED)
  let unknown = 0
  const cards = cardTokens.flatMap((token): WalletCard[] => {
    const [cardCode = '', ...segments] = token.split('.')
    const id = lookup(tables.card, cardCode)
    const card =
      id === null ? undefined : catalog.cards.find((c) => c.id === id)
    const held = readCard(segments, card, made, version)
    if (!card || held === null) {
      unknown += 1
      return []
    }
    return [{ id: card.id, ...held }]
  })
  const ids = cards.map((c) => c.id)
  if (new Set(ids).size !== ids.length) throw new Refused(MOVE_DAMAGED)
  if (cards.length === 0) throw new Refused(MOVE_EMPTY)

  const memberships = list(memberPart).flatMap((c) => {
    const id = lookup(tables.membership, c)
    return id === null ? [] : [id]
  })
  if (new Set(memberships).size !== memberships.length)
    throw new Refused(MOVE_DAMAGED)

  const valuations: Record<string, number> = {}
  for (const token of list(valuePart)) {
    const m = /^([0-9a-z]{4}):(\d{1,3}(?:\.\d{1,4})?)$/.exec(token)
    if (!m) throw new Refused(MOVE_DAMAGED)
    const currency = lookup(tables.currency, m[1] ?? '')
    const cents = Number(m[2])
    if (!(cents > 0 && cents <= 100)) throw new Refused(MOVE_DAMAGED)
    if (currency === null) continue
    if (currency in valuations) throw new Refused(MOVE_DAMAGED)
    valuations[currency] = cents
  }

  const pastTokens = list(pastPart)
  if (pastTokens.length > MOVE_MAX_PAST) throw new Refused(MOVE_DAMAGED)
  const past_cards = pastTokens.flatMap((token) => {
    const [cardCode = '', ...segments] = token.split('.')
    const id = lookup(tables.card, cardCode)
    const entry: NonNullable<Wallet['past_cards']>[number] = { id: id ?? '' }
    for (const segment of segments) {
      const kind = segment.charAt(0)
      const rest = segment.slice(1)
      if (kind === 'o' && entry.opened === undefined)
        entry.opened = monthOf(rest)
      else if (kind === 'c' && entry.closed === undefined)
        entry.closed = monthOf(rest)
      else if (kind === 'g' && entry.bonus_received === undefined)
        entry.bonus_received = rest === '0' ? false : monthOf(rest)
      else if (kind === 'm' && entry.bonus_met === undefined)
        entry.bonus_met = monthOf(rest)
      else throw new Refused(MOVE_DAMAGED)
    }
    return id === null ? [] : [entry]
  })
  const pastIds = past_cards.map((p) => p.id)
  if (new Set(pastIds).size !== pastIds.length) throw new Refused(MOVE_DAMAGED)

  const parsed = WalletSchema.safeParse({
    version: 1,
    valuations,
    memberships,
    cards,
    ...(past_cards.length > 0 ? { past_cards } : {}),
  })
  if (!parsed.success) throw new Refused(MOVE_DAMAGED)
  return { made, wallet: parsed.data, unknown }
}

// One card's segments. Malformed ones refuse the link, even on a card this
// copy doesn't know; ones naming a pick, credit or activation it doesn't
// know are left out. Null for a card it doesn't know.
function readCard(
  segments: string[],
  card: Catalog['cards'][number] | undefined,
  made: string,
  version: string,
): Omit<WalletCard, 'id'> | null {
  const picks: Record<string, string[]> = {}
  const activated: string[] = []
  const enrolled: string[] = []
  const skipped: string[] = []
  const usage: NonNullable<WalletCard['credit_usage']> = {}
  const nights: Record<string, number> = {}
  const once = new Set<string>()
  let opened: string | undefined
  let anniversary: string | undefined
  let bonus: WalletCard['bonus']
  let received: WalletCard['bonus_received']
  const one = (kind: string) => {
    if (once.has(kind)) throw new Refused(MOVE_DAMAGED)
    once.add(kind)
  }
  const add = (into: string[], id: string | null) => {
    if (id === null) return
    if (into.includes(id)) throw new Refused(MOVE_DAMAGED)
    into.push(id)
  }
  for (const segment of segments) {
    const kind = segment.charAt(0)
    const rest = segment.slice(1)
    const short = /^[0-9a-z]{4}$/.test(rest)
    if (
      (kind === 'p' || kind === 'a' || kind === 'u' || kind === 'x') &&
      !short
    )
      throw new Refused(MOVE_DAMAGED)
    switch (kind) {
      case 'p': {
        const found = card ? optionByCode(card, rest) : null
        if (!found) break
        const chosen = picks[found.choice.id] ?? []
        if (chosen.includes(found.option) || chosen.length >= found.choice.pick)
          throw new Refused(MOVE_DAMAGED)
        picks[found.choice.id] = [...chosen, found.option]
        break
      }
      case 'a':
        add(activated, card ? activationByCode(card, rest) : null)
        break
      case 'u':
        add(enrolled, card ? creditByCode(card, rest) : null)
        break
      case 'x':
        add(skipped, card ? creditByCode(card, rest) : null)
        break
      case 'c': {
        const [c = '', dollars = '', period = '', ...more] = rest.split('~')
        if (more.length > 0 || !/^[0-9a-z]{4}$/.test(c) || !PERIOD.test(period))
          throw new Refused(MOVE_DAMAGED)
        const used = dollarsOf(dollars)
        const id = card ? creditByCode(card, c) : null
        if (id === null) break
        if (id in usage) throw new Refused(MOVE_DAMAGED)
        usage[id] = { period, used }
        break
      }
      case 'n': {
        const [c = '', dollars = '', ...more] = rest.split('~')
        if (more.length > 0 || !/^[0-9a-z]{4}$/.test(c))
          throw new Refused(MOVE_DAMAGED)
        const worth = dollarsOf(dollars)
        if (worth <= 0) throw new Refused(MOVE_DAMAGED)
        const id = card ? creditByCode(card, c) : null
        if (id === null) break
        if (id in nights) throw new Refused(MOVE_DAMAGED)
        nights[id] = worth
        break
      }
      case 'o':
        one(kind)
        opened = dayOf(rest)
        break
      case 'r': {
        one(kind)
        const m = /^(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/.exec(rest)
        if (!m) throw new Refused(MOVE_DAMAGED)
        anniversary = `${m[1] ?? ''}-${m[2] ?? ''}`
        break
      }
      case 'b': {
        one(kind)
        const f = rest.split('~')
        if (f.length > 7) throw new Refused(MOVE_DAMAGED)
        const [
          on = '',
          spent = '',
          spend = '',
          by = '',
          points = '',
          dollars = '',
          met = '',
        ] = f
        if (points !== '' && !/^[1-9]\d{0,8}$/.test(points))
          throw new Refused(MOVE_DAMAGED)
        const fixed = dollars.startsWith('c')
        if (fixed && (version === '1' || points !== ''))
          throw new Refused(MOVE_DAMAGED)
        bonus = {
          opened: dayOf(on),
          spent: spent === '' ? 0 : dollarsOf(spent),
          ...(spend === '' ? {} : { spend: dollarsOf(spend) }),
          ...(by === '' ? {} : { by: dayOf(by) }),
          ...(points === '' ? {} : { points: Number(points) }),
          ...(fixed
            ? { dollars: dollarsOf(dollars.slice(1)), statement_credit: true }
            : dollars === ''
              ? {}
              : { dollars: dollarsOf(dollars) }),
          ...(met === '' ? {} : { met: monthOf(met) }),
        }
        if (bonus.dollars === 0) throw new Refused(MOVE_DAMAGED)
        break
      }
      case 'g':
        one(kind)
        received = rest === '0' ? false : monthOf(rest)
        break
      default:
        throw new Refused(MOVE_DAMAGED)
    }
  }
  if (!card) return null
  const period = pickPeriod(card, made)
  return {
    cap_usage: {},
    activated,
    ...(period !== null && Object.keys(picks).length > 0
      ? { chosen: { period, picks } }
      : {}),
    ...(enrolled.length > 0 ? { enrolled } : {}),
    ...(skipped.length > 0 ? { skipped_credits: skipped } : {}),
    ...(Object.keys(usage).length > 0 ? { credit_usage: usage } : {}),
    ...(Object.keys(nights).length > 0 ? { night_values: nights } : {}),
    ...(opened === undefined ? {} : { opened }),
    ...(anniversary === undefined ? {} : { anniversary }),
    ...(bonus === undefined ? {} : { bonus }),
    ...(received === undefined ? {} : { bonus_received: received }),
  }
}

// "Add these cards": the cards this wallet doesn't hold yet, memberships
// that don't clash with a tier it has, point values it hasn't set, and
// cards you've had it doesn't list. Where both have something, this
// wallet's stays, as the site's Combine does.
export function addMoved(
  catalog: Catalog,
  wallet: Wallet | null,
  moved: Wallet,
  today: string,
): Wallet {
  if (wallet === null) return replaceWithMoved(moved, today)
  const held = new Set(wallet.cards.map((c) => c.id))
  const groupOf = (id: string) =>
    catalog.memberships.find((m) => m.id === id)?.group
  const memberships = [...wallet.memberships]
  for (const m of moved.memberships) {
    const group = groupOf(m)
    const clashes =
      group !== undefined && memberships.some((x) => groupOf(x) === group)
    if (!memberships.includes(m) && !clashes) memberships.push(m)
  }
  const past = wallet.past_cards ?? []
  const pastAdded = (moved.past_cards ?? []).filter(
    (p) => !past.some((x) => x.id === p.id),
  )
  return {
    ...wallet,
    memberships,
    valuations: { ...moved.valuations, ...wallet.valuations },
    cards: [
      ...wallet.cards,
      ...moved.cards
        .filter((c) => !held.has(c.id))
        .map((c) => ({ ...c, added: today })),
    ],
    ...(past.length + pastAdded.length > 0
      ? { past_cards: [...past, ...pastAdded] }
      : {}),
  }
}

// "Replace my wallet": the link's wallet, each card added today.
export const replaceWithMoved = (moved: Wallet, today: string): Wallet => ({
  ...moved,
  version: 1,
  cards: moved.cards.map((c) => ({ ...c, added: today })),
})

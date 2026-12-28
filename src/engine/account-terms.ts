// Card terms that depend on when the account opened (`account_terms` in
// data/perks.yaml), and yearly amounts in a program's second currency
// (`side_currencies`). Read a card's credits through `creditsOn` and its
// perks through `namedPerks`, never `card.credits` or `card_perks`, wherever
// they're shown or counted. Node-free: earnrate.dev and the iPhone app run it.
import type { Card, Credit } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { AccountTerms, CardPerk, Perks } from '../schema/perks.ts'
import type { WalletCard } from '../schema/wallet.ts'
import { lastDay, standingUnder, type Standing } from './anniversary.ts'
import { openedOn } from './intro.ts'
import { addDays } from './periods.ts'
import { creditLabel, creditWhere } from './rule-text.ts'
import {
  ANNIVERSARY,
  creditBack,
  listed,
  possessive,
  shortCardName,
  shortDate,
  siteFirst,
  wholeDollars,
} from './text.ts'

// `started`: set by `catalogOn`.
type Terms = AccountTerms & { started?: true }

const termsOf = (catalog: Catalog, cardId: string): Terms | undefined =>
  catalog.perks?.account_terms?.cards.find((t) => t.card === cardId)

type SideCurrency = NonNullable<Perks['side_currencies']>[number]

const counts = (s: SideCurrency, date: string) =>
  s.worth !== undefined && (s.from === undefined || date >= s.from)

const started = new WeakMap<Catalog, Map<string, Catalog>>()

// The catalog an answer given on `today` reads, whatever day it counts from:
// terms that start later are left out, so a renewal after they start doesn't
// show them before their day, and those that have started hold for a renewal
// just before they did. Everything that counts from another day than the one
// it's asked on goes through it.
export function catalogOn(catalog: Catalog, today: string): Catalog {
  const { perks } = catalog
  const terms = perks?.account_terms
  if (!perks || !terms) return catalog
  const cards = terms.cards
    .filter((t) => t.from <= today)
    .map((t: Terms) => (t.started ? t : { ...t, started: true as const }))
  const sides = perks.side_currencies?.map((s) =>
    s.worth === undefined || s.from === undefined
      ? s
      : counts(s, today)
        ? { ...s, from: undefined }
        : { ...s, worth: undefined },
  )
  if (
    cards.length === terms.cards.length &&
    cards.every((t, i) => t === terms.cards[i]) &&
    (sides ?? []).every((s, i) => s === perks.side_currencies?.[i])
  )
    return catalog
  const key = [
    ...cards.map((t) => t.card),
    ...(sides ?? []).filter((s) => s.worth !== undefined).map((s) => s.name),
  ].join()
  const kept = started.get(catalog) ?? new Map<string, Catalog>()
  started.set(catalog, kept)
  const found = kept.get(key) ?? {
    ...catalog,
    perks: {
      ...perks,
      account_terms: { ...terms, cards },
      ...(sides ? { side_currencies: sides } : {}),
    },
  }
  kept.set(key, found)
  return found
}

export type OpeningFacts = Pick<
  WalletCard,
  'opened' | 'anniversary' | 'credit_usage'
>

// The saved facts `standing` reads, for an answer worked out from less than
// the wallet; null for a card whose terms don't depend on them on `today`.
export function openingFacts(
  catalog: Catalog,
  held: WalletCard,
  today: string,
): OpeningFacts | null {
  const terms = termsOf(catalog, held.id)
  if (!terms || today < terms.from) return null
  const opened = openedOn(held)
  return {
    ...(opened === null ? {} : { opened }),
    ...(held.anniversary === undefined
      ? {}
      : { anniversary: held.anniversary }),
    ...(held.credit_usage === undefined
      ? {}
      : { credit_usage: held.credit_usage }),
  }
}

// Which of a card's terms someone has on `date`: `held` null for a card they
// don't have, which would open on the new ones. Null for a card with one set
// of terms, and before the new ones start.
function standing(
  catalog: Catalog,
  card: Pick<Card, 'id' | 'credits'>,
  held: WalletCard | null,
  date: string,
): Standing | null {
  const terms = termsOf(catalog, card.id)
  if (!terms || (date < terms.from && !terms.started)) return null
  const day = date < terms.from ? terms.from : date
  return standingUnder(terms, card.credits, held, day)
}

// The held card for figures over the year from `date`: from the opening day's
// anniversary on, a year on the new terms, though the older ones can last
// into the next month.
export function yearAhead(
  catalog: Catalog,
  card: Pick<Card, 'id' | 'credits'>,
  held: WalletCard,
  date: string,
): WalletCard {
  const at = standing(catalog, card, held, date)
  return at?.on === 'earlier' &&
    at.sure !== undefined &&
    at.day !== null &&
    date >= at.day
    ? { ...held, anniversary: at.day.slice(5) }
    : held
}

const cardPerksOf = (perks: Perks | undefined, cardId: string) =>
  perks?.card_perks?.find((p) => p.card === cardId)?.perks ?? []

function perksFor(catalog: Catalog, cardId: string, terms?: AccountTerms) {
  const own = cardPerksOf(catalog.perks, cardId)
  if (!terms) return own
  const evidence = catalog.perks?.account_terms?.evidence ?? []
  const added = terms.perks.map((p): CardPerk => ({
    kind: 'special',
    ...p,
    evidence: evidence
      .filter((e) => e.rule === `${cardId}.perk.${String(p.order)}`)
      .map(({ url, quote }) => ({ url, quote })),
  }))
  return [
    ...own.filter((p) => !added.some((a) => a.order === p.order)),
    ...added,
  ]
}

const sideCurrency = (perks: Perks | undefined, perk: CardPerk) =>
  perk.kind === 'special' && perk.pays
    ? perks?.side_currencies?.find((s) => s.name === perk.pays?.in)
    : undefined

export const sideCreditId = (name: string) =>
  name.toLowerCase().replace(/[^a-z0-9]+/g, '-')

// `date` null: whatever day they count from.
function sideCredits(
  perks: Perks | undefined,
  from: CardPerk[],
  date: string | null,
): Credit[] {
  return from.flatMap((perk) => {
    const side = sideCurrency(perks, perk)
    return side?.worth === undefined ||
      (date !== null && !counts(side, date)) ||
      perk.kind !== 'special' ||
      perk.pays === undefined
      ? []
      : [
          {
            id: sideCreditId(side.name),
            listed: { name: side.name, on: side.on },
            amount: perk.pays.amount * side.worth,
            period: 'cardmember_year' as const,
            ...(side.note === undefined ? {} : { note: side.note }),
          },
        ]
  })
}

// The catalog with each second currency that has a `worth` among its cards'
// credits, so a wallet can mark it used by id. The same catalog while none
// has one. Whatever puts data/perks.yaml in a catalog calls it.
export function withSideCurrencies(catalog: Catalog): Catalog {
  const { perks } = catalog
  if (!perks?.side_currencies?.some((s) => s.worth !== undefined))
    return catalog
  return {
    ...catalog,
    cards: catalog.cards.map((card) => {
      const terms = termsOf(catalog, card.id)
      const [credit] = [
        ...sideCredits(perks, cardPerksOf(perks, card.id), null),
        ...sideCredits(perks, perksFor(catalog, card.id, terms), null),
      ]
      return credit && !card.credits.some((c) => c.id === credit.id)
        ? { ...card, credits: [...card.credits, credit] }
        : card
    }),
  }
}

// The second currency a credit is paid in, or null for a statement credit.
export const sideOf = (catalog: Catalog, credit: Pick<Credit, 'id'>) =>
  catalog.perks?.side_currencies?.find(
    (s) => sideCreditId(s.name) === credit.id,
  ) ?? null

// The card with every credit a wallet can mark on `date`, whoever holds it:
// a second currency isn't one before it counts.
export function cardOn(catalog: Catalog, card: Card, date: string): Card {
  const early = (c: Credit) => {
    const side = sideOf(catalog, c)
    return side !== null && !counts(side, date)
  }
  return card.credits.some(early)
    ? { ...card, credits: card.credits.filter((c) => !early(c)) }
    : card
}

// The catalog with the card on its new terms for everyone, for a page built
// ahead of knowing whose card it is; null while it has one set of terms.
export function onNewTerms(
  catalog: Catalog,
  cardId: string,
  today: string,
): Catalog | null {
  const { perks } = catalog
  const terms = termsOf(catalog, cardId)
  if (!perks?.account_terms || !terms || today < terms.from) return null
  return {
    ...catalog,
    cards: catalog.cards.map((c) =>
      c.id === cardId
        ? { ...c, credits: creditsOn(catalog, c, null, today) }
        : c,
    ),
    perks: {
      ...perks,
      card_perks: (perks.card_perks ?? []).map((p) =>
        p.card === cardId
          ? { ...p, perks: perksFor(catalog, cardId, terms) }
          : p,
      ),
      account_terms: {
        ...perks.account_terms,
        cards: perks.account_terms.cards.filter((t) => t.card !== cardId),
      },
    },
  }
}

// The perks a card's fee section names, for a person and a day as
// `creditsOn` takes them, less those counted as a credit.
export function namedPerks(
  catalog: Catalog,
  card: Pick<Card, 'id' | 'credits'>,
  held: WalletCard | null,
  date: string,
): CardPerk[] {
  const at = standing(catalog, card, held, date)
  return perksFor(
    catalog,
    card.id,
    at?.on === 'new' ? at.terms : undefined,
  ).filter((p) => {
    const side = sideCurrency(catalog.perks, p)
    return side === undefined || !counts(side, date)
  })
}

// The card's credits for a person on `date`, those past their own last day
// included: the held card's as saved, or null for a card not held. One the
// new terms end has its last day set where the wallet tells it.
export function creditsOn(
  catalog: Catalog,
  card: Pick<Card, 'id' | 'credits'>,
  held: WalletCard | null,
  date: string,
): Credit[] {
  const at = standing(catalog, card, held, date)
  const own = card.credits.filter((c) => sideOf(catalog, c) === null)
  if (at === null && own.length === card.credits.length) return card.credits
  // Past `day` it can end any day: only `date` itself is sure.
  const until =
    at?.on !== 'earlier' || at.day === null
      ? null
      : date < at.day
        ? addDays(at.day, -1)
        : date
  const kept =
    at === null
      ? own
      : at.on === 'new'
        ? own.filter((c) => !at.terms.ends.includes(c.id))
        : until === null
          ? own
          : own.map((c) =>
              at.terms.ends.includes(c.id) ? { ...c, valid_to: until } : c,
            )
  return [
    ...kept,
    ...sideCredits(
      catalog.perks,
      perksFor(catalog, card.id, at?.on === 'new' ? at.terms : undefined),
      date,
    ),
  ]
}

// "around Mar 15, 2027"; from the opening day alone "with your first
// statement after Mar 15, 2027"; with no date saved "at your first account
// anniversary in 2027".
const whenEnds = ({ terms, day, sure }: Standing) =>
  day !== null
    ? sure === undefined
      ? `around ${shortDate(day)}`
      : `with your first statement after ${shortDate(day)}`
    : `at your first ${ANNIVERSARY} ${terms.from.endsWith('-01-01') ? `in ${terms.from.slice(0, 4)}` : `after ${shortDate(terms.from)}`}`

// "$600 a year in Bilt Cash, not counted", or a new perk's own label.
const perkSaid = (
  perks: Perks | undefined,
  p: AccountTerms['perks'][number],
) =>
  p.pays === undefined
    ? p.label
    : `${wholeDollars(p.pays.amount)} a year in ${p.pays.in}${
        perks?.side_currencies?.find((s) => s.name === p.pays?.in)?.worth ===
        undefined
          ? ', not counted'
          : ''
      }`

// What to say beside a verdict of a second currency the card pays: its
// limits where it's counted ("Bilt Cash expires after 12 months and works
// only with Bilt and its partners."), or what the new terms pay that no
// figure counts: "$600 a year in Bilt Cash, not counted."
export function sideLine(
  catalog: Catalog,
  card: Pick<Card, 'id' | 'credits'>,
  held: WalletCard | null,
  date: string,
): string | null {
  const counted = creditsOn(catalog, card, held, date).flatMap(
    (c) => sideOf(catalog, c)?.note ?? [],
  )
  if (counted.length > 0) return counted.join(' ')
  const at = standing(catalog, card, held, date)
  if (at?.on !== 'new') return null
  const said = at.terms.perks
    .filter((p) => p.pays !== undefined)
    .map((p) => perkSaid(catalog.perks, p))
    .filter((s) => s.endsWith('not counted'))
  return said.length === 0 ? null : `${listed(said)}.`
}

const unless = (terms: AccountTerms, words: string) =>
  terms.opt_out ? `, unless you ${words}` : ''

// What a held card's credit depends on: "Ends around Mar 15, 2027, unless
// you opt out." Null for a credit that depends on nothing.
export function creditDepends(
  catalog: Catalog,
  card: Pick<Card, 'id' | 'credits'>,
  held: WalletCard,
  creditId: string,
  date: string,
): string | null {
  const at = standing(catalog, card, held, date)
  return at?.on !== 'earlier' || at.kept || !at.terms.ends.includes(creditId)
    ? null
    : `Ends ${whenEnds(at)}${unless(at.terms, 'opt out')}.${at.day === null ? " Save the card's opening or renewal date to see when." : ''}`
}

// When to use such a credit by, where no date says it: "before your 2027
// anniversary" with no date saved, and past the opening day's anniversary
// "before your first statement after Feb 7, 2027". Else null.
export function creditUseBy(
  catalog: Catalog,
  card: Pick<Card, 'id' | 'credits'>,
  held: WalletCard,
  creditId: string,
  date: string,
): string | null {
  const at = standing(catalog, card, held, date)
  if (at?.on !== 'earlier' || at.kept || !at.terms.ends.includes(creditId))
    return null
  const { from } = at.terms
  if (at.day === null)
    return from.endsWith('-01-01')
      ? `before your ${from.slice(0, 4)} anniversary`
      : `before your first anniversary after ${shortDate(from)}`
  return date < at.day ? null : `before ${whenEnds(at).replace('with ', '')}`
}

// The same about the card, before the change and after it: "Its Bilt Travel
// hotel credit ended around Mar 15, 2027, replaced by $600 Bilt Cash a year,
// unless you opted out." Null for a card whose terms depend on nothing,
// and for a credit the cardholder doesn't use.
// `date` is the day the figures beside it count from, `today` the day it's
// said on.
export function termsText(
  catalog: Catalog,
  card: Pick<Card, 'id' | 'credits'>,
  held: WalletCard,
  date: string,
  today = date,
): string | null {
  const at = standing(catalog, card, held, date)
  if (at === null || at.kept || (at.on === 'new' && !at.moved)) return null
  const { terms } = at
  const names = card.credits
    .filter(
      (c) => terms.ends.includes(c.id) && !held.skipped_credits?.includes(c.id),
    )
    .map((c) => siteFirst(creditLabel(catalog, c)))
  if (names.length === 0) return null
  const now = terms.perks.map((p) => perkSaid(catalog.perks, p))
  const last = at.sure ?? at.day
  const past = at.on === 'new' && (last === null || last <= today)
  const [ends, opt] = past
    ? ['ended', 'opted out']
    : [names.length === 1 ? 'ends' : 'end', 'opt out']
  return `Its ${listed(names)} ${names.length === 1 ? 'credit' : 'credits'} ${ends} ${whenEnds(at)}${now.length === 0 ? '' : `, replaced by ${listed(now)}`}${unless(terms, opt)}.`
}

// Which terms a report opened from a link counts, since a link never says when
// an account opened: "Counts Bilt Palladium's older terms, from before Jan 1,
// 2027." Null once they're the new ones, and with no such card.
export function linkTermsText(
  catalog: Catalog,
  cardIds: readonly string[],
  date: string,
): string | null {
  const older = catalog.cards.flatMap((card) => {
    if (!cardIds.includes(card.id)) return []
    const held = { id: card.id, cap_usage: {}, activated: [] }
    const at = standing(catalog, card, held, date)
    return at?.on === 'earlier'
      ? [{ from: at.terms.from, name: possessive(shortCardName(card.name)) }]
      : []
  })
  const said = [...new Set(older.map((o) => o.from))]
    .sort()
    .map(
      (from) =>
        `Counts ${listed(older.filter((o) => o.from === from).map((o) => o.name))} older terms, from before ${shortDate(from)}.`,
    )
  return said.length === 0 ? null : said.join(' ')
}

// Whether a credit the new terms ended would have paid for `covers`.
export const endedCredit = (
  catalog: Catalog,
  card: Pick<Card, 'id' | 'credits'>,
  held: WalletCard,
  date: string,
  covers: (credit: Credit) => boolean,
): boolean => {
  const at = standing(catalog, card, held, date)
  return (
    at?.moved === true &&
    card.credits.some((c) => at.terms.ends.includes(c.id) && covers(c))
  )
}

// `termsText` once a held card has lost a credit, else null.
export const endedText = (
  catalog: Catalog,
  card: Pick<Card, 'id' | 'credits'>,
  held: WalletCard,
  date: string,
): string | null =>
  endedCredit(catalog, card, held, date, () => true)
    ? termsText(catalog, card, held, date)
    : null

// For a card's own page and search result, while some accounts are still on
// the older terms: "Opened before Jan 1, 2027: $200 back each half year at
// hotels through Bilt Travel until the first anniversary after that, or
// longer by opting out."
export function earlierAccountsText(
  catalog: Catalog,
  card: Pick<Card, 'id' | 'credits'>,
  date: string,
): string | null {
  const at = standing(catalog, card, null, date)
  if (!at || date > lastDay(at.terms)) return null
  const { terms } = at
  const credits = listed(
    card.credits
      .filter((c) => terms.ends.includes(c.id))
      .map((c) => `${creditBack(c)} ${creditWhere(catalog, c)}`),
  )
  return `Opened before ${shortDate(terms.from)}: ${credits} until the first anniversary after that${terms.opt_out ? ', or longer by opting out' : ''}.`
}

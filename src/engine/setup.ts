import type { Card, Credit, Milestone } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { activationGroup, isActivated, pickedCategories } from './evaluate.ts'
import {
  effectiveMemberships,
  membership,
  membershipName,
  pickRate,
  sameGroup,
  tierGroups,
} from './memberships.ts'
import { milestoneStarts, milestoneWhat } from './milestones.ts'
import { daysBetween } from './periods.ts'
import { rotationGap, rotationGapText } from './rotation.ts'
import { currencyValuation } from './valuation.ts'
import { creditName, introWhat, pickName, ruleParts } from './rule-text.ts'
import { nightStates } from './credits.ts'
import {
  issuerMatcher,
  networkNames,
  otherNamesMatch,
  typedIssuerPhrases,
} from './card-search.ts'
import {
  brandCloseness,
  brandSays,
  brandTyped,
  isOtherNameWord,
  otherNameTyped,
  shortFormTyped,
  tellingWord,
  withoutFiller,
} from './other-names.ts'
import {
  cardPerks,
  checkoutOf,
  creditSetup,
  creditSummary,
  perkSummary,
} from './checkout.ts'
import {
  choicePhrase,
  pickCalled,
  type IdGroup,
  currencyLabel,
  currencyName,
  ANNIVERSARY,
  setUpFirst,
  listedCreditText,
  freeNightText,
  NIGHT_NO_CAP,
  NIGHT_UNVALUED_SHORT,
  nightWorthText,
  listed,
  optionList,
  possessive,
  quarterName,
  roundCents,
  shortCardName,
  shortDate,
  withArticle,
} from './text.ts'
import {
  creditDepends,
  creditsOn,
  earlierAccountsText,
  endedText,
  sideLine,
  sideOf,
} from './account-terms.ts'
import { cardLimits } from './card-pills.ts'
import { QUICK_CARDS } from './quick-cards.ts'
import { yearlyPointsLine } from './yearly-points.ts'
import { heldOn, picksWaiting } from './wallet-on.ts'

export type CardChoiceInfo = {
  id: string
  pick: number // how many options the cardholder picks
  period: Card['choices'][number]['period']
  automatic: boolean // the bank applies it to the most-spent options
  options: string[]
  default: string[] | null
}

export type CardInfo = {
  id: string
  name: string
  issuer: string
  network: Card['network']
  currency: string
  annualFee: number | null
  firstYearFee: number | null // when it differs from annualFee
  foreignTransactionFee: number | null // percent; 0 when none, null when unknown
  business: boolean
  onlyAt: string[] | null
  ratesNote: string | null // how its rates are counted, when it needs saying
  held: boolean
  choices: CardChoiceInfo[]
  memberships: string[] // memberships some of its rules need
  // A paid membership the card itself needs (Costco Anywhere).
  requiresMembership: { id: string; name: string; annualFee: number } | null
  activation: string[] // rules that need activating, current or starting soon
  activationOpens: Record<string, string> // of those, ones the bank opens later
  needsAnniversary: boolean
  // Spend milestones: "$15,000 calendar-year spend for 10,000 bonus points".
  milestones: {
    id: string
    spend: number
    period: Milestone['period']
    points: number | null
    rewards: string[]
    text: string
  }[]
  // Rates for a stretch after opening, which need the opening date.
  introRates: { id: string; days: number; text: string }[]
  // Statement credits: "$75 back each quarter at Lululemon".
  credits: {
    id: string
    name: string
    amount: number
    period: Credit['period']
    enroll: boolean
    listed: boolean // never counted toward a purchase
    checkout: boolean // taken off at checkout (Uber Cash), not a statement credit
    // Paid in a program's second currency (Bilt Cash), not a statement credit.
    currency?: string
    text: string
  }[]
  // What accounts opened before the card's terms changed still have, or for
  // a held card, what it no longer does.
  accountTerms?: string
  // One a year each, after the account anniversary: "an anniversary free
  // night each year, up to 50,000 IHG One Rewards points (up to $250 at
  // 0.5¢ a point)". Marked used or not like a credit, by id.
  // Memberships it includes at a store (DashPass at DoorDash), worth no set
  // dollars: never counted, only listed.
  perks: {
    id: string
    name: string
    at: string[] // merchant ids
    activateBy: string
    text: string
  }[]
  freeNights: {
    id: string
    points: number | null // in the card's currency; null without a cap
    value: number | null // dollars at the wallet's point value, "up to"
    ownValue: number | null // what the user says it's worth, on a card they hold
    text: string
  }[]
  // Points it adds every cardmember year with nothing to enroll in: "10,000
  // Capital One miles every year (about $100 at 1¢ a point)". Counted in
  // yearly figures, never in a purchase's.
  yearlyPoints: {
    id: string
    points: number | null // a fixed amount, in the card's currency
    percent: number | null // or this percent of the year's purchases or points
    of: 'purchases' | 'points' | null
    value: number | null // the fixed amount in dollars, at the point value
    text: string
  }[]
}

export type CardSearch = {
  // `matched`: the other name that found the card, when its own names don't
  // hold what was typed ("formerly Alaska Airlines Visa").
  cards: (CardInfo & { matched?: string })[]
  exact: boolean // false: nothing matched every word, these are the closest
  named: boolean // the first card is the one the query names by id or name
}

export type SetupNote = {
  kind: 'pick' | 'membership' | 'activation' | 'anniversary' | 'rotation'
  text: string // in words
  ids?: IdGroup[] // what the agent sets it with, for the reply's ids line
}

// Rules that start, or open for activation, within this many days are worth
// a reminder now.
const ACTIVATION_LOOKAHEAD_DAYS = 45

const searchWords = (s: string) =>
  s
    .toLowerCase()
    .replace(/\+/g, ' plus ')
    .replace(/&/g, ' and ')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 0)

function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0] ?? 0
    row[0] = i
    for (let j = 1; j <= b.length; j++) {
      const above = row[j] ?? 0
      row[j] = Math.min(
        above + 1,
        (row[j - 1] ?? 0) + 1,
        diagonal + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
      diagonal = above
    }
  }
  return row[b.length] ?? 0
}

// A typo or two in a long word.
const nearly = (word: string, typed: string) =>
  typed.length >= 5 && editDistance(word, typed) <= (typed.length >= 8 ? 2 : 1)

const matchers = new WeakMap<
  Catalog,
  WeakMap<Card, ReturnType<typeof buildMatcher>>
>()

function matcher(catalog: Catalog, card: Card) {
  let index = matchers.get(catalog)
  if (!index) {
    index = new WeakMap()
    matchers.set(catalog, index)
  }
  const cached = index.get(card)
  if (cached) return cached
  const built = buildMatcher(catalog, card)
  index.set(card, built)
  return built
}

function buildMatcher(catalog: Catalog, card: Card) {
  const haystack = [
    ...searchWords(card.id),
    ...searchWords(card.name),
    ...searchWords(card.issuer),
    ...(
      catalog.issuers.find((i) => i.id === card.issuer)?.search ?? []
    ).flatMap(searchWords),
  ]
  const network = networkNames(card).flatMap(searchWords)
  const compact = haystack.join('')
  const matches = (token: string) =>
    network.includes(token) ||
    haystack.some((w) => w.startsWith(token)) ||
    // Across two words only when it's no card's other name: "redcard" is
    // Target's, not the end of "Preferred Card".
    (token.length >= 4 &&
      (haystack.some((w) => w.includes(token)) ||
        (compact.includes(token) && !isOtherNameWord(catalog, token)))) ||
    haystack.some((w) => nearly(w, token))
  const byPhrase = issuerMatcher(card, [
    card.id,
    card.name,
    ...(card.short_name ? [card.short_name] : []),
  ])
  return { matches, byPhrase }
}

export function needsAnniversary(card: Card): boolean {
  return (
    card.caps.some((c) => c.period === 'cardmember_year') ||
    card.rules.some(
      (r) => typeof r.cap === 'object' && r.cap.period === 'cardmember_year',
    ) ||
    card.milestones.some((m) => m.period === 'cardmember_year')
  )
}

// A bonus activated with the issuer, by its group (one activation covers a
// quarter's categories): "Q4 2026 (grocery stores, restaurants and American
// Red Cross)", or its categories alone when it isn't dated.
export function activationName(
  catalog: Catalog,
  card: Card,
  ruleId: string,
): string {
  const group = activationGroup(card, ruleId)
  const rules = card.rules.filter((r) => group.includes(r.id))
  const first = rules[0]
  const what = listed([
    ...new Set(rules.flatMap((r) => ruleParts(catalog, r, card))),
  ])
  const from = first?.valid_from
  const to = first?.valid_to
  const when =
    from === undefined || to === undefined
      ? null
      : (quarterName(from, to) ?? `${shortDate(from)} to ${shortDate(to)}`)
  return when === null ? what : `${when} (${what})`
}

// Rules to activate in words, one per activation group, and when activation
// opens, where it's later: "Q4 2026 (grocery stores and restaurants)". The ids
// update_card takes go on an ids line.
export function activationList(
  catalog: Catalog,
  card: Card,
  ids: string[],
  opens: Record<string, string> = {},
): string {
  const groups = new Map<string, string[]>()
  for (const id of ids) {
    const name = activationName(catalog, card, id)
    groups.set(name, [...(groups.get(name) ?? []), id])
  }
  return [...groups]
    .map(([name, group]) => {
      const from = group.map((id) => opens[id]).find((d) => d !== undefined)
      return `${name}${from === undefined ? '' : `, opens ${shortDate(from)}`}`
    })
    .join('; ')
}

// What a card's anniversary starts each year for, in words: "cap", "spend
// bonuses", "statement credit", "free night".
export function anniversaryUses(card: Card): {
  words: string[]
  many: boolean
} {
  const counts: [number, string, string][] = [
    [
      card.caps.filter((c) => c.period === 'cardmember_year').length +
        card.rules.filter(
          (r) =>
            typeof r.cap === 'object' && r.cap.period === 'cardmember_year',
        ).length,
      'cap',
      'caps',
    ],
    [
      card.milestones.filter((m) => m.period === 'cardmember_year').length,
      'spend bonus',
      'spend bonuses',
    ],
    [
      card.credits.filter((c) => c.period === 'cardmember_year').length,
      'statement credit',
      'statement credits',
    ],
    [card.free_nights.length, 'free night', 'free nights'],
  ]
  const used = counts.filter(([n]) => n > 0)
  return {
    words: used.map(([n, one, more]) => (n === 1 ? one : more)),
    many: used.length > 1 || used.some(([n]) => n > 1),
  }
}

// "its spend bonuses reset on the card's anniversary"
export function anniversaryText(card: Card, owner: string): string {
  const { words, many } = anniversaryUses(card)
  return `${owner} ${listed(words)} ${many ? 'reset' : 'resets'} on the card's anniversary`
}

export function activationRules(card: Card, today: string): string[] {
  return card.rules
    .filter(
      (r) =>
        r.requires?.activation === true &&
        (r.valid_to === undefined || r.valid_to >= today) &&
        (r.activate_by === undefined || r.activate_by >= today) &&
        (r.valid_from === undefined ||
          daysBetween(today, r.valid_from) <= ACTIVATION_LOOKAHEAD_DAYS ||
          (r.activate_from !== undefined &&
            daysBetween(today, r.activate_from) <= ACTIVATION_LOOKAHEAD_DAYS)),
    )
    .map((r) => r.id)
}

export function membershipsUsed(card: Card): string[] {
  return [
    ...new Set(
      card.rules.flatMap((r) =>
        r.requires?.membership === undefined ? [] : [r.requires.membership],
      ),
    ),
  ]
}

// Memberships that matter to a card: ones its rates need, and one the card
// itself needs (a Costco membership for Costco Anywhere).
export function membershipsFor(card: Card): string[] {
  return [
    ...membershipsUsed(card),
    ...(card.requires_membership ? [card.requires_membership] : []),
  ]
}

export function knownMemberships(catalog: Catalog): string[] {
  return catalog.memberships.map((m) => m.id).sort()
}

export function cardInfo(
  catalog: Catalog,
  card: Card,
  wallet: Wallet | null,
  today: string,
): CardInfo {
  const heldCard = wallet?.cards.find((c) => c.id === card.id) ?? null
  const earlier =
    heldCard === null
      ? earlierAccountsText(catalog, card, today)
      : endedText(catalog, card, heldCard, today)
  const side = sideLine(catalog, card, heldCard, today)
  // `endedText` says itself what isn't counted.
  const repeats = heldCard !== null && side?.endsWith('not counted.') === true
  const accountTerms = [
    earlier !== null && repeats ? null : side,
    earlier,
  ].filter((t) => t !== null)
  return {
    id: card.id,
    name: card.name,
    issuer: card.issuer,
    network: card.network,
    currency: card.currency,
    annualFee: card.annual_fee ?? null,
    firstYearFee:
      card.first_year_fee !== undefined &&
      card.first_year_fee !== card.annual_fee
        ? card.first_year_fee
        : null,
    foreignTransactionFee: card.foreign_transaction_fee,
    business: card.business,
    onlyAt: card.only_at ?? null,
    ratesNote: card.rates_note ?? null,
    held: wallet?.cards.some((c) => c.id === card.id) ?? false,
    choices: card.choices.map((c) => ({
      id: c.id,
      pick: c.pick,
      period: c.period,
      automatic: c.automatic === true,
      options: Object.keys(c.options),
      default: c.default ?? null,
    })),
    memberships: membershipsUsed(card),
    requiresMembership:
      card.requires_membership === undefined
        ? null
        : {
            id: card.requires_membership,
            name: membershipName(catalog, card.requires_membership),
            annualFee:
              membership(catalog, card.requires_membership)?.annual_fee ?? 0,
          },
    activation: activationRules(card, today),
    activationOpens: Object.fromEntries(
      card.rules.flatMap((r) =>
        r.activate_from !== undefined &&
        r.activate_from > today &&
        activationRules(card, today).includes(r.id)
          ? [[r.id, r.activate_from]]
          : [],
      ),
    ),
    needsAnniversary: needsAnniversary(card),
    milestones: card.milestones.map((m) => ({
      id: m.id,
      spend: m.spend,
      period: m.period,
      points: m.points ?? null,
      rewards: m.rewards ?? [],
      text: `${milestoneWhat(m).replace(/^the /, '')}${milestoneStarts(m, today)}`,
    })),
    introRates: card.intro_rates.map((i) => ({
      id: i.id,
      days: i.days,
      text: introWhat(catalog, card, i),
    })),
    credits: creditsOn(catalog, card, heldCard, today).map((c) => {
      const name = creditName(catalog, c)
      const side = sideOf(catalog, c)
      const depends =
        heldCard && creditDepends(catalog, card, heldCard, c.id, today)
      return {
        id: c.id,
        name,
        amount: c.amount,
        period: c.period,
        enroll: c.enroll === true,
        listed: c.listed !== undefined,
        checkout: checkoutOf(catalog, card.id, c.id) !== undefined,
        ...(side === null ? {} : { currency: side.name }),
        text: `${creditSummary(catalog, card, depends ? { ...c, valid_to: undefined } : c, c.enroll === true)}${c.enroll ? `: ${setUpFirst(creditSetup(catalog, card.id, c.id))}` : ''}${c.listed ? `; ${listedCreditText(card)}` : ''}${depends ? `. ${depends.replace(/\.$/, '')}` : ''}`,
      }
    }),
    ...(accountTerms.length === 0
      ? {}
      : { accountTerms: accountTerms.join(' ') }),
    perks: cardPerks(catalog, card.id).map(({ perk, card: part }) => ({
      id: perk.id,
      name: perk.name,
      at: perk.at,
      activateBy: part.activate_by,
      text: perkSummary(catalog, perk, part),
    })),
    freeNights: nightStates(
      catalog,
      wallet?.valuations ?? {},
      card,
      heldCard,
    ).map((n) => {
      const { centsPerUnit } = currencyValuation(
        catalog,
        { valuations: wallet?.valuations ?? {} },
        card.currency,
      )
      return {
        id: n.night.id,
        points: n.points,
        value: n.value,
        ownValue: n.own,
        text: `${freeNightText(n.points, currencyLabel(catalog, card.currency))} (${nightWorthText(n, centsPerUnit) ?? (heldCard ? NIGHT_UNVALUED_SHORT : NIGHT_NO_CAP)})`,
      }
    }),
    yearlyPoints: card.yearly_points.map((y) => {
      const { centsPerUnit } = currencyValuation(
        catalog,
        { valuations: wallet?.valuations ?? {} },
        card.currency,
      )
      return {
        id: y.id,
        points: y.points ?? null,
        percent: y.percent ?? null,
        of: y.of ?? null,
        value:
          y.points === undefined
            ? null
            : roundCents((y.points * centsPerUnit) / 100),
        text: yearlyPointsLine(
          y,
          currencyName(catalog, card.currency),
          centsPerUnit,
        ),
      }
    }),
  }
}

// Every word of the query has to match a word of the card's id, name or
// issuer (as a prefix, or with a typo or two in a long word). With no full
// match, the cards matching the most words come back instead. After an
// exact name, the common cards come first (`QUICK_CARDS`), then those with
// the fewest limits (`cardLimits`), then the shortest ids. An issuer's name
// typed in full keeps its cards, then those with the name in their own
// (`issuerMatcher`). Only when no card's own names match does it read what was
// typed without filler ("card"), then by the cards' other names
// (`other-names.ts`), so those never change a search that works without them,
// except that typing the name shown beside a card, or the start of it
// ("american"), lists that airline's, hotel's or store's cards before the rest
// found, and typing exactly a card's short form ("BA") lists it before them
// all. Cards closed to applications come after open ones, but for the common
// cards.
export function searchCards(
  catalog: Catalog,
  query: string,
  wallet: Wallet | null,
  today: string,
): CardSearch {
  const named = (text: string) =>
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
  const asked = named(query)
  // An exact id is that card alone. An exact name leads, and the other
  // cards with all its words follow ("Nordstrom" is also Nordstrom Visa).
  const byId = catalog.cards.filter((c) => c.id === query.trim().toLowerCase())
  if (byId.length === 1)
    return {
      cards: byId.map((c) => cardInfo(catalog, c, wallet, today)),
      exact: true,
      named: true,
    }
  const byName = catalog.cards.filter(
    (c) =>
      named(c.id) === asked ||
      named(c.name) === asked ||
      named(c.name).replace(/ (credit )?card$/, '') === asked ||
      (c.short_name !== undefined && named(c.short_name) === asked),
  )
  const lead = byName.length === 1 ? byName[0] : undefined
  // A "+" searching drops ("cash+") narrows to the names that have it.
  const literal = query.trim().toLowerCase()
  if (literal.includes('+') && literal.replace(/[^a-z0-9]/g, '') !== '') {
    const named = catalog.cards.filter((c) =>
      [c.name, c.short_name ?? ''].some((n) =>
        n.toLowerCase().includes(literal),
      ),
    )
    if (named.length > 0)
      return {
        cards: named.map((c) => cardInfo(catalog, c, wallet, today)),
        exact: true,
        named: false,
      }
  }
  // "U.S." is one word, as "us" is.
  const wordsOf = (text: string) =>
    searchWords(text.replace(/\b([a-z])\.([a-z])\b\.?/gi, '$1$2'))
  const tokens = wordsOf(query)
  const common = (c: Card) => {
    const i = QUICK_CARDS.indexOf(c.id)
    return i < 0 ? QUICK_CARDS.length : i
  }
  const byGeneral = (a: Card, b: Card) =>
    common(a) - common(b) ||
    Number(a.applications_closed !== undefined) -
      Number(b.applications_closed !== undefined) ||
    cardLimits(catalog, a) - cardLimits(catalog, b) ||
    searchWords(a.id).length - searchWords(b.id).length ||
    a.id.localeCompare(b.id)
  const issuerTyped = typedIssuerPhrases(catalog, query)
  const byPhrase = (card: Card) => matcher(catalog, card).byPhrase(issuerTyped)
  // The bank's name typed in full counts for its cards, whose own names may
  // leave part of it out ("PNC Bank").
  const inIssuer = (card: Card, word: string) =>
    issuerTyped.some(
      (p) => p.issuer === card.issuer && p.phrase.includes(` ${word} `),
    )
  const holding = (words: string[]) => {
    const all = catalog.cards
      .filter((c) =>
        words.every((t) => matcher(catalog, c).matches(t) || inIssuer(c, t)),
      )
      .sort(byGeneral)
    const ofIssuer = all.filter((c) => byPhrase(c) === 'issuer')
    return ofIssuer.length === 0
      ? all
      : [...ofIssuer, ...all.filter((c) => byPhrase(c) === 'name')]
  }
  const withReason = (card: Card, matched: string | undefined) => ({
    ...cardInfo(catalog, card, wallet, today),
    ...(matched === undefined ? {} : { matched }),
  })
  const found = (cards: Card[], exact: boolean, named: boolean) => {
    const others = (typed: typeof brandTyped, listed: Card[]) =>
      catalog.cards
        .filter((c) => !listed.includes(c) && typed(catalog, c, query))
        .sort(byGeneral)
    const first = others(shortFormTyped, cards)
    const shown = others(brandTyped, [...first, ...cards])
    // A card typed by its whole own name keeps its lead.
    const leading = named ? cards.slice(0, 1) : []
    const closeness = (c: Card) => brandCloseness(catalog, c, query) ?? Infinity
    const rest = [...cards.slice(leading.length), ...shown]
    const fitting = rest
      .filter((c) => closeness(c) < Infinity)
      .sort((a, b) => closeness(a) - closeness(b))
    return {
      cards: [
        ...first,
        ...leading,
        ...fitting,
        ...rest.filter((c) => !fitting.includes(c)),
      ].map((c) =>
        cards.includes(c)
          ? cardInfo(catalog, c, wallet, today)
          : withReason(c, brandSays(catalog, c, query)),
      ),
      exact,
      named,
    }
  }
  const full = holding(tokens)
  if (lead !== undefined)
    return found([lead, ...full.filter((c) => c !== lead)], true, true)
  if (full.length > 0) return found(full, true, false)

  const kept = holding(wordsOf(withoutFiller(query)))
  if (kept.length > 0) return found(kept, true, false)

  const starts = (word: string, typed: string) => word.startsWith(typed)
  for (const alike of [
    starts,
    (word: string, typed: string) => starts(word, typed) || nearly(word, typed),
  ]) {
    const others = catalog.cards.flatMap((card) => {
      const other = otherNameTyped(catalog, card, query, alike)
      return other !== null && otherNamesMatch(catalog, card, query, other.all)
        ? [{ card, name: other.name }]
        : []
    })
    if (others.length > 0)
      return {
        cards: others
          .sort(
            (a, b) =>
              Number(b.name.former) - Number(a.name.former) ||
              byGeneral(a.card, b.card),
          )
          .map((o) => withReason(o.card, o.name.says)),
        exact: true,
        named: false,
      }
  }

  // The closest: the cards with the most of the words, unless all they share
  // with what was typed is words like "card" and "Visa".
  const telling = tokens.some(tellingWord)
  const near = catalog.cards.map((card) => {
    const other = otherNameTyped(catalog, card, query)
    const own = tokens.filter((t) => matcher(catalog, card).matches(t))
    const words = tokens.filter(
      (t) => own.includes(t) || other?.words.includes(t),
    )
    return {
      card,
      score: words.length,
      told: !telling || words.some(tellingWord),
      says: words.length > own.length ? other?.name.says : undefined,
    }
  })
  const best = Math.max(0, ...near.filter((n) => n.told).map((n) => n.score))
  return {
    cards:
      best === 0
        ? []
        : near
            .filter((n) => n.told && n.score === best)
            .sort((a, b) => byGeneral(a.card, b.card))
            .slice(0, 5)
            .map((n) => withReason(n.card, n.says)),
    exact: false,
    named: false,
  }
}

// What a card in the wallet still needs before its answers are right.
export function setupNotes(
  catalog: Catalog,
  wallet: Wallet,
  saved: WalletCard,
  today: string,
): SetupNote[] {
  const card = catalog.cards.find((c) => c.id === saved.id)
  if (!card) return []
  const held = heldOn(card, saved, today)
  const notes: SetupNote[] = []
  const name = held.checkout_label ?? card.name

  const { picked, staleChoice } = pickedCategories(card, held, today)
  const waiting = picksWaiting(card, saved, today)
  const has = effectiveMemberships(
    catalog,
    wallet.memberships,
    wallet.cards.map((c) => c.id),
  )
  for (const choice of card.choices) {
    const current =
      held.chosen?.picks[choice.id] !== undefined &&
      (staleChoice === null || choice.period === 'until_changed')
    if (current || (waiting?.now && waiting.picks[choice.id])) continue
    const named = (ids: string[]) =>
      optionList(ids.map((o) => pickName(catalog, card, choice.id, o)))
    const options = named(Object.keys(choice.options))
    const { rate, withYour } = pickRate(catalog, card, choice.id, has, today)
    const which = `${pickCalled(rate)}${withYour === null ? '' : `, ${withYour},`}`
    notes.push({
      kind: 'pick',
      ids: [[`${choice.id} options`, Object.keys(choice.options)]],
      text:
        choice.default && picked.has(choice.id)
          ? `${possessive(name)} ${which} is assumed to be ${named(choice.default)}, the default. Set it if ${choice.automatic ? 'you expect a different one to have the most spending' : 'a different one was picked'} (${String(choice.pick)} of: ${options}).`
          : choice.automatic
            ? `${name} applies its bonus to ${choicePhrase(choice)}; set its ${which} to the one you expect (${String(choice.pick)} of: ${options}). Until then those categories earn the everyday rate.`
            : `${name} needs its ${which} for this period (${String(choice.pick)} of: ${options}). Until then those categories earn the everyday rate.`,
    })
  }

  // With one tier of a group saved, the others aren't missing.
  const missing = membershipsUsed(card).filter(
    (m) => !has.some((held) => held === m || sameGroup(catalog, held, m)),
  )
  if (missing.length > 0) {
    notes.push({
      kind: 'membership',
      ids: [['memberships', missing]],
      text: `Some of ${possessive(name)} rates need ${listed(
        missing.map((m) => membershipName(catalog, m)),
        'or',
      )}; they're counted without ${missing.length > 1 ? 'one' : 'it'}.`,
    })
  }

  // A quarter whose activation hasn't opened can't be marked yet; the to-do
  // says when it opens.
  const toActivate = activationRules(card, today).filter(
    (id) =>
      !isActivated(card, held, id) &&
      !((card.rules.find((r) => r.id === id)?.activate_from ?? '') > today),
  )
  if (toActivate.length > 0) {
    notes.push({
      kind: 'activation',
      ids: [['activations', toActivate]],
      text: `${name} has rates that apply only once activated with the bank: ${activationList(catalog, card, toActivate)}. Mark the ones already activated.`,
    })
  }

  if (needsAnniversary(card) && held.anniversary === undefined) {
    notes.push({
      kind: 'anniversary',
      text: `${anniversaryText(card, possessive(name))}. Add the card's ${ANNIVERSARY} so it can be tracked.`,
    })
  }

  const gap = rotationGap(card, today)
  if (gap !== null) {
    notes.push({
      kind: 'rotation',
      text: rotationGapText(
        name,
        gap,
        catalog.issuers.find((i) => i.id === card.issuer)?.name,
      ),
    })
  }
  return notes
}

// The cheat sheet's membership lines, one per membership (a group of tiers
// counts as one) with every card that needs it: the site and the Apple
// Wallet pass show these instead of a line per card.
export function membershipNotes(catalog: Catalog, wallet: Wallet): string[] {
  const has = effectiveMemberships(
    catalog,
    wallet.memberships,
    wallet.cards.map((c) => c.id),
  )
  const groups = tierGroups(catalog)
  const needs = new Map<
    string,
    { what: string; one: boolean; cards: Set<string> }
  >()
  for (const held of wallet.cards) {
    const card = catalog.cards.find((c) => c.id === held.id)
    if (!card) continue
    const missing = membershipsUsed(card).filter(
      (m) => !has.some((h) => h === m || sameGroup(catalog, h, m)),
    )
    if (missing.length === 0) continue
    const group = groups.find((g) =>
      missing.every((m) => membership(catalog, m)?.group === g.group),
    )
    const need =
      missing.length > 1 && group !== undefined
        ? { key: group.group, what: withArticle(group.label), one: true }
        : {
            key: missing.join(' '),
            what: listed(
              missing.map((m) => membershipName(catalog, m)),
              'or',
            ),
            one: missing.length > 1,
          }
    const entry = needs.get(need.key) ?? { ...need, cards: new Set<string>() }
    const short = shortCardName(card.name)
    entry.cards.add(
      held.checkout_label ??
        card.short_name ??
        (short.includes(' ') ? short : card.name),
    )
    needs.set(need.key, entry)
  }
  return [...needs.values()].map(
    ({ what, one, cards }) =>
      `Some of ${listed([...cards].map(possessive))} rates need ${what}; they're counted without ${one ? 'one' : 'it'}.`,
  )
}

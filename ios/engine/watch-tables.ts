import { walletProblems } from '../../src/data/integrity.ts'
import {
  findMerchant,
  normalizeMerchantName,
} from '../../src/merchants/resolve.ts'
import { walletSheetAnswers } from '../../src/engine/cheat-sheet.ts'
import {
  ABROAD,
  rowWording,
  ruleConfidence,
} from '../../src/engine/recommend.ts'
import {
  capitalize,
  channelWhere,
  confidenceText,
  creditLeadLine,
  creditLeftFigure,
  CREDITS_LEFT_OUT,
  earnText,
  FOR_WELCOME_BONUS,
  NONE_OF_YOURS,
  rankedFigure,
} from '../../src/engine/text.ts'
import type {
  Channel,
  RankedCard,
  Recommendation,
} from '../../src/engine/types.ts'
import { supportingQuote } from '../../src/engine/quotes.ts'
import { shortReason } from '../../src/engine/short-reason.ts'
import { cardText } from '../../src/format/card-text.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { IsoDate } from '../../src/schema/common.ts'
import { WalletSchema, type Wallet } from '../../src/schema/wallet.ts'
import { kindCategory, type PlaceKind } from '../../site/app/place-kinds.ts'
import type { Card } from '../../src/schema/card.ts'
import { bonusWidgetDays, type BonusWidgetRow } from './bonus-widget.ts'
import {
  creditTerms,
  DELIVERY_TERMS,
  pickBlocked,
  shortLine,
  type Blocked,
} from './pick-terms.ts'
import type { PhonePurchaseRequest } from './who-pays.ts'

export type WatchEverydayRow = {
  id: string
  label: string
  // With no pick: 'phone' when the phone's answer has a condition the Watch
  // can't carry, and `reason` says it (or why no card works) when it fits.
  open: 'phone' | null
  reason: string | null
  // A few words for the Watch's lists in the reason's place, when one says
  // it plainly; the reason stays for the row's own screen.
  tag: string | null
  pick: {
    cardId: string
    name: string
    rate: string
    conditions: string[]
    rule: string | null // the matched rule in a few words
    confidence: string | null
  } | null
  detail: {
    country: string
    merchantId: string | null
    category: string
    channel: Channel | null
    site: string | null
    ruleId: string | null
    rule: string[]
    evidence: { quote: string; url: string } | null
    confidence: string | null
    conditions: string[]
    assumptions: string[]
    noPick: string | null
  }
}

export type WatchTables = {
  state: 'empty' | 'invalid' | 'no-pick' | 'ready'
  day: string
  everyday: WatchEverydayRow[]
  bonuses: Omit<BonusWidgetRow<null>, 'art'>[]
}

// The person's own wallet, checked as the phone checks it, without the
// names they gave their cards: the Watch never answers from every card.
function personalWallet(
  catalog: Catalog,
  rawWallet: unknown,
  day: string,
): { wallet: Wallet } | { state: 'empty' | 'invalid' } {
  if (!IsoDate.safeParse(day).success) return { state: 'invalid' }
  const parsed = WalletSchema.safeParse(rawWallet ?? {})
  if (!parsed.success || walletProblems(parsed.data, catalog).length > 0)
    return { state: 'invalid' }
  if (parsed.data.cards.length === 0) return { state: 'empty' }
  return {
    wallet: {
      ...parsed.data,
      cards: parsed.data.cards.map(
        ({ checkout_label: _label, ...held }) => held,
      ),
    },
  }
}

export function watchTables(
  catalog: Catalog,
  rawWallet: unknown,
  day: string,
): WatchTables {
  const own = personalWallet(catalog, rawWallet, day)
  if ('state' in own)
    return { state: own.state, day, everyday: [], bonuses: [] }
  const { wallet } = own
  const names = cardText(catalog)
  const { answers } = walletSheetAnswers(catalog, wallet, day)
  const everyday = answers.flatMap((answer): WatchEverydayRow[] => {
    const { id, row, country, recommendation, winner } = answer
    if (!recommendation) return []
    const { merchant } = recommendation
    const why = winner && rowWording(catalog, merchant, winner)
    const card = row.cardId === null ? undefined : names.cards.get(row.cardId)
    const rule = card?.rules.find((r) => r.id === row.matchedRule)
    if (
      row.cardId !== null &&
      (winner?.cardId !== row.cardId ||
        winner.matchedRule !== row.matchedRule ||
        (row.matchedRule !== null && !rule) ||
        !card ||
        !why?.evidence ||
        why.rule.length === 0)
    )
      return []

    const blocked =
      winner && recommendation.decision
        ? pickBlocked({
            catalog,
            rec: recommendation,
            winner,
            counter: false,
            shown: { bonus: true, foreignFee: country === ABROAD },
          })
        : null
    const channel = merchant.channel
    const conditions = [
      ...new Set([
        ...(winner && recommendation.bonus?.cardId === winner.cardId
          ? [`${capitalize(FOR_WELCOME_BONUS)}.`]
          : []),
        ...(row.note ? [row.note] : []),
        ...(winner && channel && rule?.channel !== channel && !row.via
          ? [`Assumes an${channelWhere(channel)} purchase.`]
          : []),
        ...(rule?.geography === 'us_only' ? ['U.S. purchases only.'] : []),
        ...(rule?.geography === 'foreign_only'
          ? ['Purchases outside the U.S. only.']
          : []),
        ...(why?.conditions ?? []),
      ]),
    ]
    const noPick = recommendation.noneSpendable ?? null
    const reason = blocked
      ? (blocked.reason ?? shortLine(row.note) ?? blocked.fallback ?? null)
      : winner
        ? null
        : shortLine(noPick ?? conditions[0])
    return [
      {
        id,
        label: row.label,
        open: blocked ? 'phone' : null,
        reason,
        tag: blocked ? watchTag(recommendation, reason, blocked) : null,
        pick:
          winner && !blocked
            ? {
                cardId: winner.cardId,
                name: names.shortName(winner.cardId),
                rate:
                  winner.brandOnly || (country === ABROAD && winner.foreignFee)
                    ? rankedFigure(winner.effectiveReturnPct, winner.brandOnly)
                    : earnText(catalog, winner.rate, winner.currency),
                conditions,
                rule: card ? shortReason(catalog, card, winner, day) : null,
                confidence: watchConfidence(catalog, merchant, day, card, rule),
              }
            : null,
        detail: {
          country,
          merchantId: merchant.merchantId,
          category: merchant.category,
          channel,
          site: row.via ?? null,
          ruleId: row.matchedRule,
          rule: why?.rule ?? [],
          evidence: why?.evidence ?? null,
          confidence: card
            ? confidenceText(
                ruleConfidence(catalog, merchant, day, card, rule),
                merchant,
                catalog,
              )
            : null,
          conditions,
          assumptions: [CREDITS_LEFT_OUT, ...recommendation.assumptions],
          noPick,
        },
      },
    ]
  })

  const [bonusDay] = bonusWidgetDays(catalog, wallet, day, (cardId) => {
    const name = names.shortName(cardId)
    return { name, fullName: name, art: null }
  })
  const bonuses =
    bonusDay?.bonuses.map(({ art: _art, ...bonus }) => bonus) ?? []

  return {
    state: everyday.some((row) => row.pick !== null) ? 'ready' : 'no-pick',
    day,
    everyday,
    bonuses,
  }
}

// Kinds of place the Watch answers for without a store: the phone's quick
// kinds paid for at a counter. A rental counter's answer turns on its
// coverage, which a glance can't carry, so it stays on the phone.
export const WATCH_KINDS = [
  'grocery.supermarket',
  'dining',
  'dining.fast_food',
  'dining.fast_food|Coffee shop',
  'dining.bars',
  'gas',
  'drugstore',
]
export const WATCH_KINDS_MAX = 8
// Here names a store for this long after the phone saw the person there.
export const WATCH_HERE_MS = 5 * 60 * 1000
// Here's label when the store isn't sure: the name the phone searched never
// leaves the phone.
export const WATCH_HERE_UNSURE = 'This place'

export type WatchPlaceRow = {
  id: string
  label: string
  pick: WatchEverydayRow['pick']
  // In the pick's place when the match or what the pick needs isn't sure:
  // kinds of place to choose from, or the phone's whole answer.
  open: 'choice' | 'phone' | null
  reason: string | null
  tag: string | null
  // A kind's Apple Maps kinds of place, for the Watch's Smart Stack to
  // suggest it near one; each goes to one kind only. A kind names no chain.
  poi?: string[]
  detail: WatchEverydayRow['detail'] & {
    credit: { id: string; left: number; until: string } | null
  }
}

export type WatchHere = WatchPlaceRow & { expires: number }

export type WatchStore = {
  query: string // the place's name as the phone has it
  kind?: string | null
  kindFrom?: PhonePurchaseRequest['kindFrom']
  merchantId?: string | null // the store the phone matched, when it knows
  // false: Apple Maps' name for the place is only part of the store's
  // ("Target Optical" watched as Target), so it opens a choice.
  exact?: boolean | undefined
  seen: number // when the phone saw the person there, in ms
}

export type WatchPlaces = { kinds: WatchPlaceRow[]; here: WatchHere | null }

export type WatchPlaceDeps = {
  kinds: readonly PlaceKind[]
  // Apple Maps' kind of place to category id (data/apple-poi.yaml).
  poi?: Readonly<Record<string, string>>
  // The ranking the phone's answer shows from the person's own cards.
  personal: (wallet: Wallet, request: PhonePurchaseRequest) => Recommendation
}

export function watchPlaces(
  catalog: Catalog,
  rawWallet: unknown,
  day: string,
  request: {
    kinds?: readonly string[] | undefined
    store?: WatchStore | null | undefined
    now: number
    abroad?: boolean | undefined
  },
  deps: WatchPlaceDeps,
): WatchPlaces {
  const { kinds, heres } = watchPlacesEach(
    catalog,
    rawWallet,
    day,
    { ...request, stores: [request.store ?? null] },
    deps,
  )
  return { kinds, here: heres[0] ?? null }
}

// The kinds once, and Here for each store as `watchPlaces` gives it for
// that store alone.
export function watchPlacesEach(
  catalog: Catalog,
  rawWallet: unknown,
  day: string,
  request: {
    kinds?: readonly string[] | undefined
    stores: readonly (WatchStore | null)[]
    now: number
    abroad?: boolean | undefined
  },
  deps: WatchPlaceDeps,
): { kinds: WatchPlaceRow[]; heres: (WatchHere | null)[] } {
  const own = personalWallet(catalog, rawWallet, day)
  if ('state' in own)
    return { kinds: [], heres: request.stores.map(() => null) }
  const { wallet } = own
  const names = cardText(catalog)
  const abroad = request.abroad === true
  const country = abroad ? ABROAD : 'US'
  const asked = [...new Set(request.kinds ?? WATCH_KINDS)].slice(
    0,
    WATCH_KINDS_MAX,
  )
  const kinds = asked.flatMap((key): WatchPlaceRow[] => {
    const kind = deps.kinds.find((k) => k.key === key)
    if (!kind) return []
    const rec = deps.personal(wallet, {
      query: kind.label,
      kind: key,
      kindFrom: 'picked',
      abroad,
      today: day,
    })
    return [
      placeRow(catalog, names, `kind:${key}`, kind.label, rec, day, country),
    ]
  })
  return {
    kinds: withPoi(kinds, deps.poi ?? {}),
    heres: request.stores.map((store) =>
      abroad
        ? null
        : hereRow(
            catalog,
            names,
            wallet,
            day,
            { store, now: request.now },
            deps,
          ),
    ),
  }
}

// One fresh store the phone placed the person at, answered as Card for here
// answers it. A store matched only by the start of its name or watched
// from a place not named exactly, one the phone matched to another store,
// or a checkout that's online opens a choice or the phone instead.
function hereRow(
  catalog: Catalog,
  names: ReturnType<typeof cardText>,
  wallet: Wallet,
  day: string,
  request: { store?: WatchStore | null | undefined; now: number },
  deps: WatchPlaceDeps,
): WatchHere | null {
  const store = request.store
  if (!store || store.seen > request.now) return null
  const expires = store.seen + WATCH_HERE_MS
  if (request.now >= expires) return null
  const rec = deps.personal(wallet, {
    query: store.query,
    kind: store.kind ?? null,
    kindFrom: store.kindFrom ?? null,
    whole: true,
    today: day,
  })
  const { merchant } = rec
  if (merchant.place?.abroad) return null
  const unsure = (open: 'choice' | 'phone'): WatchHere => ({
    id: 'here',
    label: WATCH_HERE_UNSURE,
    pick: null,
    open,
    reason: null,
    tag: null,
    detail: { ...emptyDetail(rec, 'US'), merchantId: merchant.merchantId },
    expires,
  })
  const id = merchant.merchantId
  if (
    id === null ||
    (merchant.source !== 'seed' && merchant.source !== 'override')
  )
    return unsure('choice')
  if (store.exact === false) return unsure('choice')
  if (store.merchantId !== undefined && store.merchantId !== null)
    return store.merchantId === id ? row() : unsure('phone')
  return namedExactly(catalog, store.query, id) ? row() : unsure('choice')

  function row(): WatchHere {
    if (merchant.channel === 'online')
      return { ...unsure('phone'), label: merchant.resolvedName }
    return {
      ...placeRow(
        catalog,
        names,
        'here',
        merchant.resolvedName,
        rec,
        day,
        'US',
      ),
      expires,
    }
  }
}

// The place's name is the store's own name or one of its aliases, not
// just the start of it ("Target Optical" isn't Target).
export function namedExactly(
  catalog: Catalog,
  query: string,
  id: string,
): boolean {
  const found = findMerchant(catalog, id)
  const asked = normalizeMerchantName(query)
  return (
    found !== undefined &&
    [found.name, ...found.aliases].some(
      (name) => normalizeMerchantName(name) === asked,
    )
  )
}

function emptyDetail(
  rec: Recommendation,
  country: string,
): WatchPlaceRow['detail'] {
  return {
    country,
    merchantId: rec.merchant.merchantId,
    category: rec.merchant.category,
    channel: rec.merchant.channel,
    site: null,
    ruleId: null,
    rule: [],
    evidence: null,
    confidence: null,
    conditions: [],
    assumptions: rec.assumptions,
    noPick: null,
    credit: null,
  }
}

// A store's or a kind's row from the phone's own ranking, the credit that
// leads it included. Anything it can't say for sure opens the phone.
// Each Apple Maps kind of place goes to one kind row of its category: the
// one named for a place ("Coffee shop" for cafes) when its category names
// exactly one, otherwise the category's own.
function withPoi(
  kinds: WatchPlaceRow[],
  poi: Readonly<Record<string, string>>,
): WatchPlaceRow[] {
  const owner = (category: string) => {
    const same = kinds.filter((k) => kindCategory(kindKey(k.id)) === category)
    const named = same.filter((k) => kindKey(k.id).includes('|'))
    return named.length === 1
      ? named[0]
      : (same.find((k) => !kindKey(k.id).includes('|')) ?? same[0])
  }
  const found = new Map<string, string[]>()
  for (const [apple, category] of Object.entries(poi)) {
    const kind = owner(category)
    if (kind) found.set(kind.id, [...(found.get(kind.id) ?? []), apple])
  }
  return kinds.map((k) => {
    const apple = found.get(k.id)
    return apple ? { ...k, poi: apple } : k
  })
}

const kindKey = (id: string) => id.slice('kind:'.length)

function placeRow(
  catalog: Catalog,
  names: ReturnType<typeof cardText>,
  id: string,
  label: string,
  rec: Recommendation,
  day: string,
  country: string,
): WatchPlaceRow {
  const { merchant, decision } = rec
  const detail = emptyDetail(rec, country)
  const open = (
    to: 'choice' | 'phone',
    reason: string | null = null,
    blocked: Blocked | null = null,
  ): WatchPlaceRow => ({
    id,
    label,
    pick: null,
    open: to,
    reason,
    tag: watchTag(rec, reason, blocked),
    detail,
  })
  if (
    merchant.source === 'none' ||
    merchant.source === 'llm' ||
    decision?.confidence === 'low'
  )
    return open('choice')
  if (merchant.ambiguity !== null && decision?.confidence !== 'high')
    return open('phone')
  if (decision === null) {
    const why = [...new Set(rec.excluded.map((e) => e.reason))]
    const noPick =
      rec.noneSpendable ?? (rec.excluded.length > 0 ? NONE_OF_YOURS : null)
    return {
      id,
      label,
      pick: null,
      open: null,
      reason: shortLine(rec.noneSpendable ?? why[0] ?? noPick),
      tag: null,
      detail: { ...detail, conditions: why, noPick },
    }
  }
  const winner = rec.ranked.find((r) => r.cardId === decision.cardId)
  const card = names.cards.get(decision.cardId)
  const rule = card?.rules.find((r) => r.id === winner?.matchedRule)
  const why = winner && rowWording(catalog, merchant, winner)
  if (
    !winner ||
    !card ||
    (winner.matchedRule !== null && !rule) ||
    !why?.evidence ||
    why.rule.length === 0 ||
    (country === ABROAD && card.foreign_transaction_fee === null)
  )
    return open('phone')
  const blocked = pickBlocked({
    catalog,
    rec,
    winner,
    counter: true,
    shown: { taxNet: true, bonus: true, foreignFee: country === ABROAD },
  })
  if (blocked)
    return open('phone', blocked.reason ?? blocked.fallback ?? null, blocked)
  const lead = rec.creditLead?.cardId === winner.cardId ? rec.creditLead : null
  const credit =
    lead && winner.credit?.id === lead.creditId && winner.credit.until !== null
      ? { id: lead.creditId, left: lead.left, until: winner.credit.until }
      : null
  if (lead && !credit) return open('phone')
  const terms = lead && creditTerms(catalog, card.id, lead.creditId)
  if (terms && !terms.fits)
    return open(
      'phone',
      winner.credit ? shortLine(creditLeadLine(winner.credit)) : null,
    )
  const creditQuote =
    lead &&
    supportingQuote(catalog, card, lead.creditId, {
      merchantId: merchant.merchantId,
      category: merchant.category,
    })
  if (lead && !creditQuote) return open('phone')
  const creditLines =
    lead && winner.credit
      ? [creditLeadLine(winner.credit), ...(terms?.terms ? [terms.terms] : [])]
      : null
  const conditions = [
    ...new Set([
      ...(rec.bonus ? [`${capitalize(FOR_WELCOME_BONUS)}.`] : []),
      ...(terms?.terms ? [terms.terms] : []),
      ...(lead?.after ? [lead.after] : []),
      ...(rec.categoryNote ? [rec.categoryNote] : []),
      ...winner.warnings,
      ...placeConditions(rule, winner, merchant.channel),
      ...why.conditions.filter((l) => !lead || !winner.reasoning.includes(l)),
    ]),
  ]
  return {
    id,
    label,
    pick: {
      cardId: winner.cardId,
      name: names.shortName(winner.cardId),
      rate:
        credit && winner.credit
          ? creditLeftFigure(credit.left, winner.credit.called)
          : rec.taxNet
            ? rec.taxNet.headline
            : winner.brandOnly || (country === ABROAD && winner.foreignFee)
              ? rankedFigure(winner.effectiveReturnPct, winner.brandOnly)
              : earnText(catalog, winner.rate, winner.currency),
      conditions,
      rule:
        (creditLines && shortLine(creditLines[0])) ??
        shortReason(catalog, card, winner, day),
      confidence: watchConfidence(catalog, merchant, day, card, rule),
    },
    open: null,
    reason: null,
    tag: null,
    detail: {
      ...detail,
      site: winner.through?.site ?? null,
      ruleId: winner.matchedRule,
      rule: creditLines ?? why.rule,
      evidence: creditQuote
        ? { quote: creditQuote.quote, url: creditQuote.url }
        : why.evidence,
      confidence: confidenceText(
        ruleConfidence(catalog, merchant, day, card, rule),
        merchant,
        catalog,
      ),
      conditions: [...conditions, ...rec.ifEnrolled.map((e) => e.text)],
      credit,
    },
  }
}

// A hold before activation that can't be said in a few words isn't the activation.
export function watchTag(
  rec: Recommendation,
  reason: string | null,
  blocked: Blocked | null,
): string | null {
  if (reason === DELIVERY_TERMS) return 'Delivery terms'
  return reason !== null &&
    rec.activateFirst &&
    blocked?.first === rec.activateFirst.text &&
    shortLine(rec.activateFirst.text) === reason
    ? 'Activate first'
    : null
}

// The phone's confidence line without the store's name, which a Here row
// keeps only in its label.
function watchConfidence(
  catalog: Catalog,
  merchant: Recommendation['merchant'],
  day: string,
  card: Card | undefined,
  rule: Card['rules'][number] | undefined,
): string | null {
  return card
    ? confidenceText(ruleConfidence(catalog, merchant, day, card, rule), {
        source: 'category',
        resolvedName: merchant.resolvedName,
      })
    : null
}

function placeConditions(
  rule: Card['rules'][number] | undefined,
  winner: RankedCard,
  channel: Channel | null,
): string[] {
  return [
    ...(channel && rule?.channel !== channel && !winner.through
      ? [`Assumes an${channelWhere(channel)} purchase.`]
      : []),
    ...(rule?.geography === 'us_only' ? ['U.S. purchases only.'] : []),
    ...(rule?.geography === 'foreign_only'
      ? ['Purchases outside the U.S. only.']
      : []),
  ]
}

export type WatchCompactRow = {
  id: string
  label: string
  cardId: string | null
  name: string | null
  rate: string | null
  conditions: string[]
  rule: number | null // the pick's line in `rules`
  open: 'choice' | 'phone' | null
  reason: string | null
  tag: string | null
  poi?: string[]
}

export type WatchRule = { rule: string; confidence: string }

// What the Watch keeps: each row's card and rate with what it takes to use
// it, the rule it matched and how sure that is (each distinct pair once, in
// `rules`), each named card's color once (`cards`, for its plain swatch),
// and at most one fresh store. The rest of the explanation stays on the
// phone.
// Abroad, only the Abroad row: the others are priced for U.S. purchases.
export type WatchCompact = {
  day: string
  state: WatchTables['state']
  abroad: boolean
  everyday: WatchCompactRow[]
  kinds: WatchCompactRow[]
  // `store`: the store's id, as its Here token names it, so a nudge's I
  // used it opens Amount only at the store it named.
  here: (WatchCompactRow & { expires: number; store?: string }) | null
  bonuses: WatchTables['bonuses']
  rules: WatchRule[]
  // Card id to its color (src/format/card-art.ts), for the cards the kept
  // rows and bonuses name.
  cards: Record<string, string>
}

// Rows are compacted everyday, then kinds, then Here, the order the fit
// trims from the end, so a kept row's `rule` never changes.
function compactRows() {
  const rules: WatchRule[] = []
  const ruleOf = ({ rule, confidence }: WatchRule) => {
    const i = rules.findIndex(
      (r) => r.rule === rule && r.confidence === confidence,
    )
    return i >= 0 ? i : rules.push({ rule, confidence }) - 1
  }
  const row = (row: WatchEverydayRow | WatchPlaceRow): WatchCompactRow => ({
    id: row.id,
    label: row.label,
    cardId: row.pick?.cardId ?? null,
    name: row.pick?.name ?? null,
    rate: row.pick?.rate ?? null,
    conditions: row.pick?.conditions ?? [],
    rule:
      row.pick?.rule && row.pick.confidence
        ? ruleOf({ rule: row.pick.rule, confidence: row.pick.confidence })
        : null,
    open: row.open,
    reason: row.reason,
    tag: row.tag,
    ...('poi' in row ? { poi: row.poi } : {}),
  })
  return { rules, row }
}

export function watchCompact(
  table: WatchTables,
  places: WatchPlaces,
  abroad: boolean,
  now: number,
  color: (cardId: string) => string,
): WatchCompact {
  const here = places.here
  const compact = compactRows()
  const everyday = table.everyday
    .filter((row) => !abroad || row.detail.country !== 'US')
    .map(compact.row)
  const kinds = places.kinds.map(compact.row)
  const fresh =
    here && now < here.expires
      ? {
          ...compact.row(here),
          expires: here.expires,
          ...(here.pick === null || here.detail.merchantId === null
            ? {}
            : { store: here.detail.merchantId }),
        }
      : null
  const named = [
    ...everyday,
    ...kinds,
    ...(fresh ? [fresh] : []),
    ...table.bonuses,
  ].flatMap((row) => (row.cardId === null ? [] : [row.cardId]))
  return fitCompact({
    day: table.day,
    state: table.state,
    abroad,
    everyday,
    kinds,
    here: fresh,
    bonuses: table.bonuses,
    rules: compact.rules,
    cards: Object.fromEntries(named.map((id) => [id, color(id)])),
  })
}

// The most the Watch is sent, in JSON characters: WatchConnectivity's
// application context takes far more, but the Watch decodes it on every
// delivery. The largest wallets measured come to about 6,800, and 7,150
// with a store.
export const WATCH_COMPACT_MAX = 12_000

const withoutPick = (row: WatchCompactRow): WatchCompactRow => ({
  ...row,
  cardId: null,
  name: null,
  rate: null,
  conditions: [],
  rule: null,
  open: 'phone',
  reason: null,
  tag: null,
})

// Over the limit, kinds of place go first, last kind first; then everyday
// rows, from the last, keep their label and send the person to the phone;
// then bonuses, from the last. Never a pick without its conditions. A Here
// row that still doesn't fit points to the phone and the rest is fit again.
function fitCompact(compact: WatchCompact): WatchCompact {
  const fit = trimCompact(compact)
  if (!compact.here || JSON.stringify(fit).length <= WATCH_COMPACT_MAX)
    return fit
  const here = {
    ...withoutPick(compact.here),
    label: WATCH_HERE_UNSURE,
    expires: compact.here.expires,
  }
  return trimCompact({ ...compact, here })
}

function trimCompact(compact: WatchCompact): WatchCompact {
  const fit = { ...compact, kinds: [...compact.kinds] }
  const size = () => JSON.stringify(withState(fit)).length
  while (size() > WATCH_COMPACT_MAX && fit.kinds.length > 0) fit.kinds.pop()
  for (let i = fit.everyday.length - 1; i >= 0; i--) {
    if (size() <= WATCH_COMPACT_MAX) break
    fit.everyday = fit.everyday.map((row, j) =>
      j === i ? withoutPick(row) : row,
    )
  }
  while (size() > WATCH_COMPACT_MAX && fit.bonuses.length > 0)
    fit.bonuses = fit.bonuses.slice(0, -1)
  return withState(fit)
}

// Also drops the rule lines only trimmed rows had, from the end, and the
// colors of cards no kept row or bonus names.
function withState(compact: WatchCompact): WatchCompact {
  const rows = [
    ...compact.everyday,
    ...compact.kinds,
    ...(compact.here ? [compact.here] : []),
  ]
  const rules = compact.rules.slice(
    0,
    Math.max(-1, ...rows.map((row) => row.rule ?? -1)) + 1,
  )
  const named = new Set([...rows, ...compact.bonuses].map((row) => row.cardId))
  const cards = Object.fromEntries(
    Object.entries(compact.cards).filter(([id]) => named.has(id)),
  )
  if (compact.state === 'empty' || compact.state === 'invalid')
    return { ...compact, rules, cards }
  const picked = rows.some((row) => row.cardId !== null)
  return { ...compact, rules, cards, state: picked ? 'ready' : 'no-pick' }
}

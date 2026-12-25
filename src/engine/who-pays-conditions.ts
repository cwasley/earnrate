import type { Catalog } from '../schema/catalog.ts'
import type { Wallet } from '../schema/wallet.ts'
import { bonusStatus } from './bonus.ts'
import { EPSILON } from './compare.ts'
import { milestoneProgress } from './milestones.ts'
import { recommend } from './recommend.ts'
import {
  comparisonValues,
  type AssessedRecommendation,
  type SettlementCondition,
} from './settled.ts'
import { isFederalTax } from './federal-tax.ts'
import type { TaxNet } from './tax-payments.ts'
import { exactNum, roundCents } from './text.ts'
import type { Confidence, RankedCard, Recommendation } from './types.ts'
import type { WhoPaysBill, WhoPaysRow } from './who-pays.ts'

type Owner = WhoPaysRow['owner']
type Sides = Record<Owner, Wallet | null> & {
  saved: Wallet | null
  today: string
  // The same purchase in the other channel, when the channel was assumed.
  elsewhere?: WhoPaysBill | null
}
type Verdict = {
  outcome: Owner | 'either' | 'undecided'
  delta: number | null
}
type Figure = Pick<RankedCard, 'cardId' | 'effectiveReturnPct' | 'earned'>
// `flips`: who'd pay at this other point value, for a valuation; `shared`
// when that holds only with the value on both sides.
type OwnedCondition = SettlementCondition & {
  owner: Owner
  flips?: Exclude<Verdict['outcome'], 'undecided'>
  shared?: true
}
// Unknown settings are ranked at ordinary rates, so knowing them can only
// raise that side's figure, unless the pick earns a choice's default rate.
const UPSIDE = new Set<SettlementCondition['kind']>(['activation', 'choice'])
const passes = new Set<SettlementCondition['kind']>([
  'cap',
  'valuation',
  ...UPSIDE,
])
type CapBounds = {
  owner: Owner
  caps: { cardId: string; key: string; period: string | null }[]
  conditions: SettlementCondition[]
  upper: Figure | null
  lower: Figure | null
  mayChangePayer: boolean | null
}
type Benefit = 'credit' | 'checkout' | 'milestone' | 'welcome'
type Personal = {
  benefits: Benefit[]
  changesCard: boolean
  mayChangePayer: boolean
  showYourCards: true
}

export function ordinaryRecommendation(
  catalog: Catalog,
  bill: WhoPaysBill,
  wallet: Wallet,
  today: string,
) {
  return recommend(catalog, wallet, bill.purchase, bill.merchant, {
    credits: false,
    checkSettled: true,
    travelSites: bill.travelSites,
    today,
    zeroPick: true,
  })
}

const undecided = { outcome: 'undecided', delta: null } as const

function comparePicks(a: Figure, b: Figure, amount: number | null): Verdict {
  const rate = a.effectiveReturnPct - b.effectiveReturnPct
  if (!Number.isFinite(rate)) return undecided
  if (Math.abs(rate) <= EPSILON) return { outcome: 'either', delta: null }
  if (amount === null)
    return { outcome: rate > 0 ? 'local' : 'other', delta: null }
  if (a.earned === null || b.earned === null) return undecided
  const cents = Math.round(a.earned * 100) - Math.round(b.earned * 100)
  if (!Number.isSafeInteger(cents)) return undecided
  if (!cents) return { outcome: 'either', delta: null }
  return {
    outcome: cents > 0 ? 'local' : 'other',
    delta: Math.abs(cents) / 100,
  }
}

function endpoint(rec: AssessedRecommendation): Figure | null {
  const pick = rec.ranked.find((r) => r.cardId === rec.decision?.cardId)
  if (
    !pick ||
    rec.conditions.some((c) => c.kind !== 'cap' && c.kind !== 'valuation')
  )
    return null
  const { cardId, effectiveReturnPct, earned } = pick
  return { cardId, effectiveReturnPct, earned }
}

function capRange(
  catalog: Catalog,
  bill: WhoPaysBill,
  sides: Sides,
  row: WhoPaysRow,
): CapBounds | null {
  const { owner } = row
  let wallet = sides[owner]
  let rec = row.recommendation
  if (!wallet || !rec || !rec.conditions.some((c) => c.kind === 'cap'))
    return null
  const upper = endpoint(rec)
  const caps: CapBounds['caps'] = []
  const conditions: SettlementCondition[] = []
  let lower: Figure | null = null
  // A replacement winner may depend on another unknown cap. Exhaust only
  // those exposed by successive decisions, leaving known partial usage intact.
  for (;;) {
    const condition = rec.conditions.find((c) => c.kind === 'cap')
    if (!condition) {
      lower = endpoint(rec)
      break
    }
    const {
      cardId,
      evidence: { key, period, cap },
    } = condition
    caps.push({ cardId, key, period })
    if (!period) break
    wallet = {
      ...wallet,
      cards: wallet.cards.map((held) =>
        held.id !== cardId
          ? held
          : {
              ...held,
              cap_usage: {
                ...held.cap_usage,
                [key]: { period, spent: cap.amount },
              },
            },
      ),
    }
    rec = ordinaryRecommendation(catalog, bill, wallet, sides.today)
    conditions.push(
      ...rec.conditions.filter(
        (c) => c.kind !== 'cap' && c.kind !== 'valuation',
      ),
    )
  }
  return {
    owner,
    caps,
    conditions,
    upper,
    lower: upper && lower,
    mayChangePayer: null,
  }
}

function selected(rec: Recommendation) {
  return rec.ranked.find((r) => r.cardId === rec.decision?.cardId) ?? null
}

function rankedRow(owner: Owner, recommendation: AssessedRecommendation) {
  const pick = selected(recommendation)
  return { owner, status: 'ranked', recommendation, pick } as const
}

function personalAmounts(
  catalog: Catalog,
  saved: Wallet,
  date: string,
  rec: Recommendation,
) {
  const amounts = new Set<number>()
  for (const row of rec.ranked) {
    const held = saved.cards.find((c) => c.id === row.cardId)
    const card = catalog.cards.find((c) => c.id === row.cardId)
    if (!held || !card) continue
    const { credit } = row
    const usable = credit?.enrolled && (credit.left ?? 0) > 0
    const offset = usable && credit.checkout ? (credit.left ?? 0) : 0
    if (usable) {
      const minimum = card.credits.find((c) => c.id === credit.id)?.min_amount
      if (minimum) amounts.add(minimum)
    }
    const offer = bonusStatus(catalog, saved, held, date)
    if (offer?.state === 'open' && offer.opened <= date && offer.remaining)
      amounts.add(roundCents(offer.remaining + offset))
    for (const { milestone, tracked, period, spent } of milestoneProgress(
      card,
      held,
      date,
    ))
      if (tracked && period && spent < milestone.spend)
        amounts.add(roundCents(milestone.spend - spent + offset))
  }
  return amounts
}

function benefitAt(
  catalog: Catalog,
  saved: Wallet,
  purchase: WhoPaysBill['purchase'],
  rec: Recommendation,
  local: RankedCard | null,
  peer: RankedCard | null,
): Personal | null {
  const pick = selected(rec)
  if (!pick) return null
  const benefits: Benefit[] = []
  const credit = pick.credit?.dollars ?? 0
  const milestone = pick.milestoneBonus?.dollars ?? 0
  if (credit > 0 || rec.creditLead)
    benefits.push(pick.credit?.checkout ? 'checkout' : 'credit')
  if (pick.milestoneBonus) benefits.push('milestone')
  const held = saved.cards.find((c) => c.id === pick.cardId)
  const offer = held?.bonus && bonusStatus(catalog, saved, held, purchase.date)
  const ordinary =
    local && peer && comparePicks(local, peer, purchase.amount).outcome
  // An on-pace offer can break a tie or finish on the ordinary pick
  // without deciding the personal recommendation.
  const welcome =
    offer?.state === 'open' &&
    offer.remaining !== null &&
    offer.opened <= purchase.date &&
    (pick.charged === null || pick.charged > 0) &&
    (rec.bonus !== null ||
      ordinary === 'either' ||
      (pick.charged !== null && pick.charged >= offer.remaining))
  if (welcome) benefits.push('welcome')
  if (!benefits.length) return null
  const changesCard = pick.cardId !== local?.cardId
  const mayChangePayer =
    !!peer &&
    ordinary !== 'local' &&
    (pick.milestoneBonus?.points === 0 ||
      pick.earned === null ||
      peer.earned === null ||
      (welcome && offer.value === null) ||
      roundCents(
        pick.earned + credit + milestone + (welcome ? (offer.value ?? 0) : 0),
      ) >= peer.earned)
  if (!changesCard && !mayChangePayer) return null
  return { benefits, changesCard, mayChangePayer, showYourCards: true }
}

function personalException(
  catalog: Catalog,
  bill: WhoPaysBill,
  sides: Sides,
  a: WhoPaysRow,
  b: WhoPaysRow,
): Personal | null {
  const { saved, today, local, other } = sides
  if (!saved || !local || !a.recommendation) return null
  const { merchant, travelSites } = bill
  const options = { today, travelSites, zeroPick: true }
  const base = recommend(catalog, saved, bill.purchase, merchant, options)
  // Thresholds are private probes. Return only the action they change,
  // never a trial amount, a personal recommendation or a reward balance.
  const amounts =
    bill.purchase.amount === null
      ? personalAmounts(catalog, saved, bill.purchase.date, base)
      : []
  let exception: Personal | null = null
  for (const amount of [bill.purchase.amount, ...amounts]) {
    const purchase = { ...bill.purchase, amount }
    const original = amount === bill.purchase.amount
    const ordinary = (wallet: Wallet) =>
      selected(
        recommend(catalog, wallet, purchase, merchant, {
          ...options,
          credits: false,
        }),
      )
    const mine = original ? a.pick : ordinary(local)
    const peer =
      original || !b.recommendation || !other ? b.pick : ordinary(other)
    const rec = original
      ? base
      : recommend(catalog, saved, purchase, merchant, options)
    const result = benefitAt(catalog, saved, purchase, rec, mine, peer)
    if (result && (!exception || result.mayChangePayer)) exception = result
    if (result?.mayChangePayer) return exception
  }
  return exception
}

export function comparisonConditions(
  catalog: Catalog,
  bill: WhoPaysBill,
  sides: Sides,
  rows: [WhoPaysRow, WhoPaysRow],
  named = true,
): Verdict & {
  conditions: OwnedCondition[]
  capBounds: CapBounds[]
  personal: Personal | null
  taxNet: [TaxNet | null, TaxNet | null] | null
  confidence: Confidence | null
} {
  const [a, b] = rows
  const { local, other } = sides
  const { amount } = bill.purchase
  const conditions: OwnedCondition[] = rows.flatMap(
    ({ owner, recommendation }) =>
      (recommendation?.conditions ?? []).map((condition) => ({
        owner,
        ...condition,
      })),
  )
  const capBounds = rows
    .map((row) => capRange(catalog, bill, sides, row))
    .filter((b) => b !== null)
  for (const bounds of capBounds) {
    const opposite = bounds.owner === 'local' ? b : a
    const peer = opposite.recommendation && endpoint(opposite.recommendation)
    const { upper, lower } = bounds
    if (!upper || !lower || !peer) continue
    const peerRange = capBounds.find((r) => r.owner === opposite.owner)
    const peerFloor = peerRange ? peerRange.lower : peer
    if (!peerFloor) continue
    const best = comparePicks(upper, peerFloor, amount).outcome
    const worst = comparePicks(lower, peer, amount).outcome
    if (best !== 'undecided' && worst !== 'undecided')
      bounds.mayChangePayer =
        best !== worst &&
        comparePicks(upper, lower, amount).outcome !== 'either'
  }
  const personal = personalException(catalog, bill, sides, a, b)
  const tax = isFederalTax(bill.merchant)
  // A cap is taken to have room unless tracked spending says otherwise, and
  // another point value only adds a note, so neither holds the verdict back.
  const ready = (row: WhoPaysRow) =>
    row.pick !== null &&
    row.recommendation?.conditions.every((c) => passes.has(c.kind)) === true
  const refused = ({ status, pick, recommendation: rec }: WhoPaysRow) =>
    status === 'ranked' && !pick && !!rec?.excluded.length && !rec.ranked.length
  const open = () =>
    personal?.mayChangePayer ||
    tax ||
    conditions.some((c) => !passes.has(c.kind))
  // Where the channel was only assumed, one side's cards being refused
  // decides it only if the other channel gives the same payer, personal
  // bonuses included. Otherwise: the card that side could use there, if any.
  const holdsElsewhere = (
    only: WhoPaysRow,
    out: WhoPaysRow,
  ): true | RankedCard | null => {
    const { elsewhere } = sides
    if (!elsewhere) return true
    const there = (owner: Owner): WhoPaysRow | undefined => {
      const wallet = sides[owner]
      return wallet
        ? rankedRow(
            owner,
            ordinaryRecommendation(catalog, elsewhere, wallet, sides.today),
          )
        : undefined
    }
    const settled = (row: WhoPaysRow) =>
      !!row.recommendation?.conditions.every(
        (c) => c.kind === 'cap' || c.kind === 'valuation',
      )
    const mine = there(only.owner)
    const theirs = there(out.owner)
    if (!mine?.pick || !theirs) return null
    if (!theirs.pick)
      return (settled(mine) && settled(theirs) && refused(theirs)) || null
    const [x, y] = only.owner === 'local' ? [mine, theirs] : [theirs, mine]
    if (
      !x.pick ||
      !y.pick ||
      !settled(x) ||
      !settled(y) ||
      personalException(catalog, elsewhere, sides, x, y)?.mayChangePayer
    )
      return theirs.pick
    const { outcome } = comparePicks(x.pick, y.pick, elsewhere.purchase.amount)
    return outcome === only.owner || theirs.pick
  }
  let verdict: Verdict = undecided
  if (local && other && a.pick && b.pick && ready(a) && ready(b)) {
    const [mine, theirs] = [a.pick, b.pick]
    const base = comparePicks(mine, theirs, amount)
    const lowers = (c: OwnedCondition) => {
      if (c.kind !== 'choice') return false
      const pick = (c.owner === 'local' ? a : b).pick
      if (pick?.cardId !== c.cardId) return false
      const card = catalog.cards.find((x) => x.id === c.cardId)
      const rule = card?.rules.find((r) => r.id === pick.matchedRule)
      return rule?.match.choice === c.evidence.choiceId
    }
    const lifts = conditions.some(
      (c) => UPSIDE.has(c.kind) && (c.owner !== base.outcome || lowers(c)),
    )
    const quiet = (bounds: CapBounds[]) =>
      bounds.every((r) => r.mayChangePayer === false)
    // A point value names a payer only if the whole comparison, reranked at
    // it, settles on another payer with no cap that could change either one.
    // A value both sides could hold is tried on both at once, or the same
    // card on each side would name each side.
    const flipsAt = (
      owners: Owner[],
      currency: string,
      centsPerUnit: number,
    ) => {
      if (exactNum(centsPerUnit) === null) return null
      const at = (w: Wallet) => ({
        ...w,
        valuations: { ...w.valuations, [currency]: centsPerUnit },
      })
      const valued = { ...sides }
      const reranked: [WhoPaysRow, WhoPaysRow] = [a, b]
      for (const owner of owners) {
        const wallet = sides[owner]
        if (!wallet) return null
        valued[owner] = at(wallet)
        if (owner === 'local' && sides.saved) valued.saved = at(sides.saved)
        reranked[owner === 'local' ? 0 : 1] = rankedRow(
          owner,
          ordinaryRecommendation(catalog, bill, at(wallet), sides.today),
        )
      }
      const there = comparisonConditions(catalog, bill, valued, reranked, false)
      const { outcome } = there
      return outcome !== 'undecided' &&
        outcome !== base.outcome &&
        quiet(there.capBounds)
        ? outcome
        : null
    }
    if (!open() && !lifts && base.outcome !== 'undecided') {
      verdict = base
      if (named && quiet(capBounds)) {
        type Valued = Extract<OwnedCondition, { kind: 'valuation' }>
        const held: Valued[] = conditions.filter(
          (c): c is Valued => c.kind === 'valuation',
        )
        const found: Valued[] = []
        for (const [owner, wallet, pick] of [
          ['local', local, mine],
          ['other', other, theirs],
        ] as const)
          for (const { condition } of comparisonValues(catalog, wallet, pick)) {
            const { currency, centsPerUnit } = condition.evidence
            const known = held.some(
              (c) =>
                c.owner === owner &&
                c.evidence.currency === currency &&
                c.evidence.centsPerUnit === centsPerUnit,
            )
            if (!known) found.push({ owner, ...condition })
          }
        const every = [...held, ...found]
        for (const c of every) {
          const { currency, centsPerUnit } = c.evidence
          const both = every.some(
            (x) =>
              x.owner !== c.owner &&
              x.evidence.currency === currency &&
              x.evidence.centsPerUnit === centsPerUnit,
          )
          const owners: Owner[] = both ? ['local', 'other'] : [c.owner]
          const flips = flipsAt(owners, currency, centsPerUnit)
          if (flips) c.flips = flips
          if (flips && both) c.shared = true
        }
        for (const c of found) if (c.flips) conditions.push(c)
      }
    }
  } else if (local && other && !open()) {
    const [only, ...more] = rows.filter(ready)
    const out = rows.find(refused)
    const online = only && out && !more.length && holdsElsewhere(only, out)
    if (online === true) verdict = { outcome: only.owner, delta: null }
    else if (online) {
      const { cardId, effectiveReturnPct } = online
      conditions.push({
        owner: out.owner,
        kind: 'channel',
        cardId,
        evidence: { channel: 'online', effectiveReturnPct },
      })
    }
  }
  const levels = rows.map((row) => row.recommendation?.decision?.confidence)
  const confidence = !levels.some(Boolean)
    ? null
    : // A payment like sending money is only as sure as the card's own terms.
      (bill.merchant.confidence === 'low' && !bill.merchant.cashLike) ||
        levels.includes('low')
      ? 'low'
      : conditions.some((c) => c.kind !== 'cap') ||
          capBounds.some((r) => r.mayChangePayer !== false) ||
          personal?.mayChangePayer ||
          (a.pick && b.pick && verdict.outcome === 'undecided') ||
          levels.includes('medium')
        ? 'medium'
        : 'high'
  return {
    ...verdict,
    conditions,
    capBounds,
    personal,
    confidence,
    taxNet: tax
      ? [a.recommendation?.taxNet ?? null, b.recommendation?.taxNet ?? null]
      : null,
  }
}

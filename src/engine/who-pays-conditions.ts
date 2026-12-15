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
import { isTaxPayment, type TaxNet } from './tax-payments.ts'
import { roundCents } from './text.ts'
import type { Confidence, RankedCard, Recommendation } from './types.ts'
import type { WhoPaysBill, WhoPaysRow } from './who-pays.ts'

type Owner = WhoPaysRow['owner']
type Sides = Record<Owner, Wallet | null> & {
  saved: Wallet | null
  today: string
}
type Verdict = {
  outcome: Owner | 'either' | 'undecided'
  delta: number | null
}
type Figure = Pick<RankedCard, 'cardId' | 'effectiveReturnPct' | 'earned'>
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

function endpoint(
  catalog: Catalog,
  wallet: Wallet,
  rec: AssessedRecommendation,
): Figure | null {
  const pick = rec.ranked.find((r) => r.cardId === rec.decision?.cardId)
  if (
    !pick ||
    rec.conditions.some((c) => c.kind !== 'cap') ||
    comparisonValues(catalog, wallet, pick).length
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
  const upper = endpoint(catalog, wallet, rec)
  const caps: CapBounds['caps'] = []
  const conditions: SettlementCondition[] = []
  let lower: Figure | null = null
  // A replacement winner may depend on another unknown cap. Exhaust only
  // those exposed by successive decisions, leaving known partial usage intact.
  for (;;) {
    const condition = rec.conditions.find((c) => c.kind === 'cap')
    if (!condition) {
      lower = endpoint(catalog, wallet, rec)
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
    conditions.push(...rec.conditions.filter((c) => c.kind !== 'cap'))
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
  openCap: boolean,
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
    offer.opened <= purchase.date &&
    (pick.charged === null || pick.charged > 0) &&
    (rec.bonus !== null ||
      ordinary === 'either' ||
      (offer.remaining !== null &&
        pick.charged !== null &&
        pick.charged >= offer.remaining))
  if (welcome) benefits.push('welcome')
  if (!benefits.length) return null
  const changesCard = pick.cardId !== local?.cardId
  const mayChangePayer =
    !!peer &&
    (ordinary !== 'local' || openCap) &&
    (openCap ||
      pick.milestoneBonus?.points === 0 ||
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
  openCap: boolean,
): Personal | null {
  const { saved, today, local, other } = sides
  if (!saved || !local || !a.recommendation) return null
  const { merchant, travelSites } = bill
  const options = { today, travelSites }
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
    const check = (
      wallet: Wallet,
      rec: Recommendation,
      peer: RankedCard | null,
    ) => {
      const result = benefitAt(
        catalog,
        wallet,
        purchase,
        rec,
        mine,
        peer,
        openCap,
      )
      if (result && (!exception || result.mayChangePayer)) exception = result
      return result?.mayChangePayer
    }
    if (check(saved, rec, peer)) return exception
    if (!peer || !other || amount === null) continue
    const candidates = rec.ranked.filter(
      (r) =>
        r.credit?.dollars ||
        r.milestoneBonus ||
        saved.cards.some((c) => c.id === r.cardId && c.bonus),
    )
    if (!candidates.length) continue
    for (const alt of comparisonValues(catalog, other, peer))
      if (check(saved, rec, alt.pick)) return exception
    for (const row of candidates) {
      for (const { condition } of comparisonValues(catalog, saved, row)) {
        const { currency, centsPerUnit } = condition.evidence
        const wallet = {
          ...saved,
          valuations: {
            ...saved.valuations,
            [currency]: centsPerUnit,
          },
        }
        if (
          check(
            wallet,
            recommend(catalog, wallet, purchase, merchant, options),
            peer,
          )
        )
          return exception
      }
    }
  }
  return exception
}

export function comparisonConditions(
  catalog: Catalog,
  bill: WhoPaysBill,
  sides: Sides,
  rows: [WhoPaysRow, WhoPaysRow],
): Verdict & {
  conditions: (SettlementCondition & { owner: Owner })[]
  capBounds: CapBounds[]
  personal: Personal | null
  taxNet: [TaxNet | null, TaxNet | null] | null
  confidence: Confidence | null
} {
  const [a, b] = rows
  const { local, other } = sides
  const { amount } = bill.purchase
  const conditions = rows.flatMap(({ owner, recommendation }) =>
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
    const wallet = sides[opposite.owner]
    const peer =
      opposite.recommendation &&
      wallet &&
      endpoint(catalog, wallet, opposite.recommendation)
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
  const personal = personalException(
    catalog,
    bill,
    sides,
    a,
    b,
    capBounds.some((r) => r.mayChangePayer === true),
  )
  const tax = isTaxPayment(bill.merchant.category)
  let verdict: Verdict = undecided
  if (
    local &&
    other &&
    a.pick &&
    b.pick &&
    a.recommendation?.settled &&
    b.recommendation?.settled
  ) {
    const base = comparePicks(a.pick, b.pick, amount)
    const left = comparisonValues(catalog, local, a.pick)
    const right = comparisonValues(catalog, other, b.pick)
    for (const x of left)
      if (
        [b.pick, ...right.map((y) => y.pick)].some(
          (p) => comparePicks(x.pick, p, amount).outcome !== base.outcome,
        )
      )
        conditions.push({ owner: 'local', ...x.condition })
    for (const y of right)
      if (
        [a.pick, ...left.map((x) => x.pick)].some(
          (p) => comparePicks(p, y.pick, amount).outcome !== base.outcome,
        )
      )
        conditions.push({ owner: 'other', ...y.condition })
    if (!conditions.length && !personal?.mayChangePayer && !tax) verdict = base
  }
  const levels = rows.map((row) => row.recommendation?.decision?.confidence)
  const confidence = !levels.some(Boolean)
    ? null
    : bill.merchant.confidence === 'low' || levels.includes('low')
      ? 'low'
      : conditions.length ||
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

import type { Catalog } from '../schema/catalog.ts'
import type { Wallet } from '../schema/wallet.ts'
import { addMonths, offerDays } from './bonus.ts'
import { paidMembershipFor } from './checkout.ts'
import {
  creditChoices,
  creditPaysIn,
  creditStates,
  creditTiles,
} from './credits.ts'
import { addDays, inEffect } from './periods.ts'
import { creditWhere } from './rule-text.ts'
import {
  capitalize,
  listedCreditText,
  NETWORK_SHORT,
  roundCents,
} from './text.ts'

const totalYearly = (tiles: { yearly: number | null }[]) =>
  roundCents(tiles.reduce((sum, t) => sum + (t.yearly ?? 0), 0))

export function dayOne(
  catalog: Catalog,
  wallet: Wallet | null,
  cardId: string,
  today: string,
) {
  const card = catalog.cards.find((c) => c.id === cardId)
  const held = wallet?.cards.find((c) => c.id === cardId)
  if (!card || (wallet && !held))
    return {
      tiles: [],
      yearly: null,
      pendingIds: [],
      progress: { done: 0, total: 0 },
    }

  const issuer = catalog.issuers.find((i) => i.id === card.issuer)?.name ?? null
  const states = new Map(
    creditStates(catalog, card, held ?? null, today).map((s) => [
      s.credit.id,
      s,
    ]),
  )
  const choices =
    held && wallet
      ? creditChoices(catalog, card, held, today, wallet.valuations).filter(
          (c) => !c.night,
        )
      : creditTiles(catalog, card, today).map((t) => ({ ...t, answer: null }))
  const tiles = choices
    .flatMap(({ id, name, yearly, answer }) => {
      const state = states.get(id)
      if (!state) return []
      const {
        credit,
        period,
        periodAmount,
        used,
        minAmount,
        anyCard,
        checkout,
        called,
      } = state
      const setup = credit.enroll ? state.setup : null
      const listed = credit.listed !== undefined
      return [
        {
          id,
          name,
          yearly,
          period,
          periodAmount,
          used,
          minAmount,
          checkout,
          called,
          anyCard,
          answer: setup && answer === 'used' ? ('enrolled' as const) : answer,
          setup,
          action: !setup ? 'Use' : listed ? 'Set up' : capitalize(setup.verb),
          issuer,
          where: creditWhere(catalog, credit),
          listedLimit: listed ? listedCreditText(card) : null,
          sharedBalance: anyCard
            ? `You can spend the shared balance with any ${NETWORK_SHORT[anyCard] ?? anyCard} card.`
            : null,
          usOnly: !creditPaysIn(catalog, cardId, credit, 'ZZ'),
          paidMembership: paidMembershipFor(catalog, cardId, id),
          note: credit.note ?? null,
          validTo: state.by ? null : (credit.valid_to ?? null),
        },
      ]
    })
    .sort((a, b) => Number(a.answer !== null) - Number(b.answer !== null))
  const pendingIds = tiles.filter((t) => t.answer === null).map((t) => t.id)
  const saved = held?.bonus !== undefined
  return {
    tiles,
    yearly: tiles.some((t) => t.yearly !== null) ? totalYearly(tiles) : null,
    pendingIds,
    progress: {
      done: tiles.length - pendingIds.length + Number(saved),
      total:
        tiles.length +
        Number(
          saved ||
            // An offer paid on approval has nothing to track.
            (card.welcome_offer !== undefined &&
              (card.welcome_offer.spend > 0 ||
                offerDays(catalog, cardId, card.welcome_offer) !== undefined) &&
              inEffect(card.welcome_offer, today)),
        ),
    },
  }
}

type ReviewWindow = {
  // Only a successful local picker save supplies this, never the wallet itself.
  pickerAdded: string | null
  today: string
  through: string
  setupIds?: readonly string[]
}

export function enrollmentReview(
  catalog: Catalog,
  wallet: Wallet,
  cardId: string,
  { pickerAdded, today, through, setupIds }: ReviewWindow,
) {
  const held = wallet.cards.find((c) => c.id === cardId)
  if (!pickerAdded || held?.added !== pickerAdded || pickerAdded > today)
    return null
  const first = addDays(pickerAdded, 1)
  let date = first
  if (first < today) {
    const years = Number(today.slice(0, 4)) - Number(first.slice(0, 4))
    date = addMonths(first, years * 12)
    if (date < today) date = addMonths(first, (years + 1) * 12)
  }
  if (date > through) return null
  const pending = dayOne(catalog, wallet, cardId, date).tiles.filter(
    (t) =>
      t.setup !== null &&
      t.answer === null &&
      (!setupIds || setupIds.includes(t.id)) &&
      (date === first ||
        t.period === 'calendar_year' ||
        t.period === 'cardmember_year'),
  )
  const [head] = pending
  if (!head) return null
  return {
    date,
    ids: pending.map((t) => t.id),
    action: pending.every((t) => t.action === head.action)
      ? head.action
      : 'Set up',
    yearly: totalYearly(pending),
  }
}

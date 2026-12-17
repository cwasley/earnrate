import { walletProblems } from '../../src/data/integrity.ts'
import { walletSheetAnswers } from '../../src/engine/cheat-sheet.ts'
import {
  ABROAD,
  rowWording,
  ruleConfidence,
} from '../../src/engine/recommend.ts'
import {
  channelWhere,
  confidenceText,
  CREDITS_LEFT_OUT,
  earnText,
  rankedFigure,
} from '../../src/engine/text.ts'
import type { Channel } from '../../src/engine/types.ts'
import { cardText } from '../../src/format/card-text.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { IsoDate } from '../../src/schema/common.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'
import { bonusWidgetDays, type BonusWidgetRow } from './bonus-widget.ts'

type WatchEverydayRow = {
  id: string
  label: string
  pick: {
    cardId: string
    name: string
    rate: string
    conditions: string[]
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

type WatchTables = {
  state: 'empty' | 'invalid' | 'no-pick' | 'ready'
  day: string
  everyday: WatchEverydayRow[]
  bonuses: Omit<BonusWidgetRow<null>, 'art'>[]
}

export function watchTables(
  catalog: Catalog,
  rawWallet: unknown,
  day: string,
): WatchTables {
  if (!IsoDate.safeParse(day).success)
    return { state: 'invalid', day, everyday: [], bonuses: [] }

  const parsed = WalletSchema.safeParse(rawWallet ?? {})
  if (!parsed.success || walletProblems(parsed.data, catalog).length > 0)
    return { state: 'invalid', day, everyday: [], bonuses: [] }
  if (parsed.data.cards.length === 0)
    return { state: 'empty', day, everyday: [], bonuses: [] }

  const wallet = {
    ...parsed.data,
    cards: parsed.data.cards.map(({ checkout_label: _label, ...held }) => held),
  }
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

    const channel = merchant.channel
    const conditions = [
      ...new Set([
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
    return [
      {
        id,
        label: row.label,
        pick: winner
          ? {
              cardId: winner.cardId,
              name: names.shortName(winner.cardId),
              rate:
                winner.brandOnly || (country === ABROAD && winner.foreignFee)
                  ? rankedFigure(winner.effectiveReturnPct, winner.brandOnly)
                  : earnText(catalog, winner.rate, winner.currency),
              conditions,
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
          noPick: recommendation.noneSpendable ?? null,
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

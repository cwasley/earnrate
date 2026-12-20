import { z } from 'zod'
import { walletProblems } from '../../src/data/integrity.ts'
import {
  EVERYDAY_PURCHASES,
  quickPickText,
} from '../../src/engine/cheat-sheet.ts'
import { EPSILON } from '../../src/engine/compare.ts'
import type { EasyMapping } from '../../src/engine/easy-groups.ts'
import { easyMode, type EasyPlan } from '../../src/engine/easy-mode.ts'
import type { EasyBatch } from '../../src/engine/easy-preview.ts'
import type { Spending } from '../../src/engine/renewal.ts'
import {
  CAP_PERIODS,
  dateRange,
  dollarsAndCents,
  introPeriod,
  listed,
  lowerFirst,
  num,
  pct,
  shortCardName,
  shortDate,
  wholeDollars,
} from '../../src/engine/text.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { IsoDate } from '../../src/schema/common.ts'
import { WalletSchema } from '../../src/schema/wallet.ts'

export const Mapping = z.strictObject({
  defaultId: z.string().min(1),
  exception: z
    .strictObject({
      cardId: z.string().min(1),
      keys: z.array(z.string().min(1)).min(1).max(2),
    })
    .optional(),
})

type Request = {
  wallet: unknown
  today: string
  spending: Spending
  accepted?: unknown
  prior?: EasyBatch['prior']
} & Pick<
  Parameters<typeof easyMode>[2],
  'catalogVersion' | 'walletRevision' | 'selectionGeneration'
>

type Comparison = NonNullable<ReturnType<typeof easyMode>['comparison']>
type ComparedPlan = Comparison['best']

const BATCH_SIZE = 12
const previousChoice = 'Your saved rules are unavailable for this wallet.'
const cannotEstimate = 'There’s no Easy mode estimate for this spending.'
const messages = {
  'invalid-wallet': 'Your wallet couldn’t be read. Try again.',
  'invalid-day': 'The estimate date couldn’t be read. Try again.',
  'invalid-mapping': previousChoice,
  'missing-card': previousChoice,
  'duplicate-card': previousChoice,
  'invalid-default': previousChoice,
  'unfunded-default': previousChoice,
  'unsupported-exception': previousChoice,
  uncovered: previousChoice,
  'invalid-data': 'The card data couldn’t be read. Try again.',
  'invalid-batch': 'The preview changed. Start it again.',
  'empty-wallet': 'Add cards or start a catalog preview.',
  'empty-restriction': 'There are no cards to include in the estimate.',
  'missing-products': 'There are no cards to include in the estimate.',
  'no-counted-spend': cannotEstimate,
  'no-feasible-plan': cannotEstimate,
  'unknown-fees': 'Annual fees are unavailable for the cards in this preview.',
}

const unavailable = (reason: keyof typeof messages) => ({
  kind: 'unavailable' as const,
  reason,
  message: messages[reason],
})

function amount(units: number, precision: 1 | 100, raw = 0) {
  if (units === 0 && raw > 0 && raw < 0.01) {
    return { display: 'Less than 1 cent', spoken: 'Less than 1 cent' }
  }
  const absolute = Math.abs(units)
  const dollars = Math.floor(absolute / precision)
  const cents = precision === 100 ? absolute % 100 : 0
  const words = [
    ...(dollars || !cents
      ? [
          `${dollars.toLocaleString('en-US')} ${dollars === 1 ? 'dollar' : 'dollars'}`,
        ]
      : []),
    ...(cents ? [`${String(cents)} ${cents === 1 ? 'cent' : 'cents'}`] : []),
  ]
  return {
    display:
      precision === 100
        ? dollarsAndCents(absolute / precision)
        : wholeDollars(absolute),
    spoken: words.join(' and '),
  }
}

const cents = (earned: number) => Math.round((earned + EPSILON) * 100)
const precisionOf = (earned: number) =>
  earned > EPSILON && cents(earned) < 100 ? 100 : 1

const purchaseLabels = new Map(
  EVERYDAY_PURCHASES.map((item) => [
    'merchant' in item
      ? `merchant:${item.merchant}`
      : `category:${item.category}`,
    quickPickText(item),
  ]),
)

export function rules(catalog: Catalog, { defaultId, exception }: EasyMapping) {
  const name = (id: string) => {
    const card = catalog.cards.find((card) => card.id === id)
    return card
      ? (card.short_name ?? shortCardName(card.name))
      : 'Card unavailable'
  }
  const label = (key: string, later: boolean) => {
    const text = purchaseLabels.get(key) ?? 'Purchase unavailable'
    return later && key.startsWith('category:') ? lowerFirst(text) : text
  }
  return [
    ...(exception
      ? [
          {
            cardName: name(exception.cardId),
            purchase: exception.keys
              .map((key, i) => label(key, i > 0))
              .join(' & '),
          },
        ]
      : []),
    { cardName: name(defaultId), purchase: 'Everything else' },
  ]
}

// Whole units for each value, adding up to `total`: the largest
// remainders take what rounding left over, the smallest give it back.
function apportion(values: number[], total: number) {
  const parts = values.map((value) => {
    const units = Math.floor(value + EPSILON)
    return { units, remainder: value - units }
  })
  const order = parts
    .map((_, i) => i)
    .sort((a, b) => (parts[b]?.remainder ?? 0) - (parts[a]?.remainder ?? 0))
  let left = total - parts.reduce((sum, p) => sum + p.units, 0)
  for (let i = 0; left !== 0 && order.length; i++) {
    const step = left > 0 ? 1 : -1
    const at =
      order[left > 0 ? i % order.length : order.length - 1 - (i % order.length)]
    const part = at === undefined ? undefined : parts[at]
    if (part && part.units + step >= 0) {
      part.units += step
      left -= step
    }
  }
  return parts.map((p) => p.units)
}

type Lines = ReturnType<typeof easyMode>['lines']

// Each rate a card earned at, on which purchases and up to which cap:
// "Groceries: 6%, up to $6,000 a calendar year". The card for everything
// else says its base rate as "Everything else". A first-year rate says when
// it ends, and the rate it raised says "after that". A dated or activated
// rule keeps its dates and activation, so rules merge only when those match.
function rates(
  catalog: Catalog,
  plan: EasyPlan,
  lines: Lines,
  cardId: string,
  everythingElse: boolean,
) {
  const card = catalog.cards.find((c) => c.id === cardId)
  const groups = new Map<
    string,
    {
      rate: number
      base: boolean
      rule: string
      until: string | null
      days: number
      dates: string | null
      activated: boolean
      cap: string | null
      labels: { text: string; name: boolean }[]
    }
  >()
  for (const a of plan.allocations) {
    if (a.cardId !== cardId) continue
    const { rule, nominalRate: rate } = a.best
    const booking = rule && a.booking?.ruleId === rule.id ? a.booking : null
    const intro = a.best.intro[0] ?? null
    const from = rule?.valid_from
    const to = rule?.valid_to
    const dates =
      from && to
        ? dateRange(from, to)
        : to
          ? `through ${shortDate(to)}`
          : from
            ? `from ${shortDate(from)}`
            : null
    const activated = rule?.requires?.activation === true
    const id = `${rule ? 'bonus' : 'base'}|${String(rate)}|${booking?.capKey ?? ''}|${intro?.until ?? ''}|${dates ?? ''}|${String(activated)}`
    const group = groups.get(id) ?? {
      rate,
      base: rule === null,
      rule: rule?.id ?? '',
      until: intro?.until ?? null,
      days: intro?.intro.days ?? 0,
      dates,
      activated,
      cap: booking
        ? `up to ${wholeDollars(booking.capAmount)} ${CAP_PERIODS[booking.periodKind]}`
        : null,
      labels: [],
    }
    const entry = lines.find((l) => l.index === a.lineIndex)
    const known = entry?.key ? purchaseLabels.get(entry.key) : undefined
    const text = known ?? entry?.line.label ?? 'Purchase unavailable'
    if (!group.labels.some((l) => l.text === text))
      group.labels.push({
        text,
        name: entry?.key?.startsWith('merchant:') ?? false,
      })
    groups.set(id, group)
  }
  const raised = new Set(
    [...groups.values()].filter((g) => g.until).map((g) => g.rule),
  )
  return [...groups.values()]
    .sort((a, b) => b.rate - a.rate)
    .map(({ rate, base, rule, until, days, dates, activated, cap, labels }) => {
      const what =
        base && everythingElse
          ? 'Everything else'
          : listed(
              labels.map(({ text, name }, i) =>
                i && !name && /^.[a-z]/.test(text) ? lowerFirst(text) : text,
              ),
            )
      const earns = card?.currency === 'cash' ? pct(rate) : `${num(rate)}x`
      const when = until
        ? ` in your ${introPeriod(days)}, through ${shortDate(until)}`
        : raised.has(rule)
          ? ' after that'
          : ''
      const terms = [
        ...(dates ? [dates] : []),
        ...(activated ? ['once activated'] : []),
        ...(cap ? [cap] : []),
      ]
      return `${what}: ${earns}${when}${terms.map((t) => `, ${t}`).join('')}`
    })
}

function presentPlan(
  catalog: Catalog,
  plan: EasyPlan,
  lines: Lines,
  units: number,
  precision: 1 | 100,
) {
  const { defaultId, exception } = plan.mapping
  const ids = exception ? [exception.cardId, defaultId] : [defaultId]
  const earned = ids.map((id) =>
    plan.allocations
      .filter((a) => a.cardId === id)
      .reduce((sum, a) => sum + a.earned, 0),
  )
  const shares = apportion(
    earned.map((e) => e * precision),
    units,
  )
  return {
    mapping: plan.mapping,
    rules: rules(catalog, plan.mapping).map((rule, i) => ({
      ...rule,
      earned: amount(shares[i] ?? 0, precision, earned[i] ?? 0),
      rates: rates(
        catalog,
        plan,
        lines,
        ids[i] ?? defaultId,
        i === ids.length - 1,
      ),
    })),
    rewards: amount(units, precision, plan.earned),
  }
}

function groupCents(groups: ComparedPlan['groups'], gap: number) {
  const rounded = groups.map(({ difference }) => {
    const exact = difference * 100
    const units = Math.floor(exact)
    return { units, remainder: exact - units }
  })
  const left = gap - rounded.reduce((total, group) => total + group.units, 0)
  // Round only to adjacent cents so a displayed amount keeps its raw direction.
  const roundUp = rounded
    .filter(({ remainder }) => remainder > 0)
    .sort((a, b) => b.remainder - a.remainder)
    .slice(0, Math.max(0, left))
  for (const group of roundUp) group.units += 1
  return rounded.map(({ units }) => units)
}

function comparisonDetails(
  { method, reference }: Comparison,
  selected: ComparedPlan,
  precision: 1 | 100,
  gap: number,
) {
  const apportioned =
    precision === 100 ? groupCents(selected.groups, gap) : null
  const merged = new Map<
    string,
    { units: number; lines: { index: number; difference: number }[] }
  >()
  selected.groups.forEach((group, index) => {
    const label = purchaseLabels.get(group.key ?? '') ?? 'Everything else'
    const entry = merged.get(label) ?? { units: 0, lines: [] }
    entry.units += apportioned?.[index] ?? group.dollars
    entry.lines.push(
      ...group.lines.map(({ index, difference }) => ({ index, difference })),
    )
    merged.set(label, entry)
  })
  const groups = [...merged].map(([label, { units, lines }]) => ({
    label,
    direction:
      units < 0 ? ('less' as const) : units > 0 ? ('more' as const) : null,
    amount: units === 0 ? null : amount(units, precision),
    lines,
  }))
  const { dollars: _whole, ...run } = reference
  const sites = [
    ...new Set(
      reference.allocations.flatMap((a) =>
        a.through ? [a.through.site.site] : [],
      ),
    ),
  ]
  return {
    method,
    reference: run,
    confidence: selected.confidence,
    groups,
    sites,
  }
}

function held(
  catalog: Catalog,
  result: ReturnType<typeof easyMode>,
  best: EasyPlan,
  cards: number,
) {
  const saved =
    result.accepted?.status === 'valid' ? result.accepted.plan : null
  const active = saved ?? best
  const compared = result.comparison
  const selected = saved ? compared?.accepted : compared?.best
  const whole = selected?.dollars ?? Math.round(active.earned + EPSILON)
  const precision = compared
    ? precisionOf(compared.reference.earned)
    : precisionOf(active.earned)
  const units =
    precision === 1
      ? whole
      : cents(
          selected?.percent === 100 && compared
            ? compared.reference.earned
            : active.earned,
        )
  const referenceUnits = compared
    ? precision === 1
      ? compared.reference.dollars
      : cents(compared.reference.earned)
    : 0
  const gap = referenceUnits - units
  return {
    kind: 'held' as const,
    readOnly: cards < 2,
    plan: presentPlan(catalog, active, result.lines, units, precision),
    alternative:
      saved && best.earned > saved.earned + EPSILON ? best.mapping : null,
    comparison:
      selected && compared
        ? {
            reference: amount(
              referenceUnits,
              precision,
              compared.reference.earned,
            ),
            share: {
              display: pct(selected.percent),
              spoken: `${String(selected.percent)} percent`,
            },
            gap: gap > 0 ? amount(gap, precision) : null,
          }
        : null,
    details: {
      basis: result.basis,
      start: result.start,
      plan: active,
      skipped: result.skipped,
      memberships: result.memberships,
      comparison:
        selected && compared
          ? comparisonDetails(compared, selected, precision, gap)
          : null,
    },
  }
}

export function easyModeScreen(catalog: Catalog, request: Request) {
  const {
    today,
    spending,
    prior,
    catalogVersion,
    walletRevision,
    selectionGeneration,
  } = request
  if (!IsoDate.safeParse(today).success) return unavailable('invalid-day')
  const parsed = WalletSchema.safeParse(request.wallet ?? {})
  if (!parsed.success || walletProblems(parsed.data, catalog).length)
    return unavailable('invalid-wallet')
  const owner = parsed.data
  const accepted =
    request.accepted == null ? undefined : Mapping.safeParse(request.accepted)
  if (accepted && !accepted.success) return unavailable('invalid-mapping')
  const mapping = accepted?.data
  const catalogOnly = owner.cards.length === 0
  if (catalogOnly && mapping) return unavailable('missing-card')
  const from = prior?.next ?? 0
  const result = easyMode(
    catalog,
    owner,
    {
      start: today,
      lines: spending.lines,
      basis: spending.typical ? 'typical' : 'edited',
      ...(mapping
        ? {
            accepted: {
              defaultId: mapping.defaultId,
              ...(mapping.exception ? { exception: mapping.exception } : {}),
            },
          }
        : {}),
      ...(catalogVersion === undefined ? {} : { catalogVersion }),
      ...(walletRevision === undefined ? {} : { walletRevision }),
      ...(selectionGeneration === undefined ? {} : { selectionGeneration }),
    },
    catalogOnly
      ? { from, to: from + BATCH_SIZE, ...(prior ? { prior } : {}) }
      : undefined,
  )
  if (result.accepted?.status === 'invalid')
    return unavailable(result.accepted.reason)
  if (!catalogOnly)
    return result.best
      ? held(catalog, result, result.best, owner.cards.length)
      : unavailable(
          result.unavailable === 'no-counted-spend'
            ? 'no-counted-spend'
            : 'no-feasible-plan',
        )

  const preview = result.preview
  if (!preview) return unavailable('no-feasible-plan')
  if (preview.status === 'unavailable') return unavailable(preview.reason)
  if (preview.status === 'partial')
    return { kind: 'catalog-partial' as const, prior: preview }

  const { annualEstimate, fees, plan, unknownFees } = preview
  const figure = annualEstimate ?? plan.earned
  const precision = precisionOf(figure)
  const units = (value: number) =>
    precision === 100 ? cents(value) : Math.round(value + EPSILON)
  return {
    kind: 'catalog' as const,
    plan: presentPlan(
      catalog,
      plan,
      result.lines,
      units(plan.earned),
      precision,
    ),
    annual: {
      kind:
        annualEstimate === null
          ? ('before-fees' as const)
          : ('after-fees' as const),
      ...amount(units(figure), precision, figure),
    },
    details: {
      basis: result.basis,
      start: result.start,
      plan,
      skipped: result.skipped,
      memberships: result.memberships,
      fees: amount(units(fees), precision),
      unknownFeesCount: unknownFees.length,
    },
  }
}

export type EasyModeScreen = ReturnType<typeof easyModeScreen>

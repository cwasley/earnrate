import type { Catalog } from '../../src/schema/catalog.ts'
import {
  loggedSpending,
  type SpendingSuggestion,
} from '../../src/engine/logged-spending.ts'
import { addMonthsTo } from '../../src/engine/repeat-bonus.ts'
import { money, listed, shortMonth } from '../../src/engine/text.ts'

type Source = SpendingSuggestion & {
  asOf: string
  revision: string
  coverageGaps: string[]
}
export type ReviewRequest = {
  today: string
  totals?: unknown
  wallet?: unknown
  spending?: unknown
  copyOn?: boolean
  editedKeys?: string[]
  evidence?: Record<string, Source>
}
type Row = {
  what: string
  monthly: number
  typical: number
  saved: boolean
  label: string
}
export type ApplyRequest = ReviewRequest & {
  selected: string[]
  revision: string
  expanded?: boolean
  policy?: 'keep' | 'replace' | 'cancel'
}

export const spendingCopy = {
  purchases: 'Purchases',
  manual:
    'This purchase and its totals stay on this iPhone. If your iCloud copy is on, it includes your wallet progress.',
  same: 'Same purchase',
  separate: 'Separate purchases',
  setup: 'Log Apple Pay purchases',
  manage: 'Manage logged totals',
  clear: 'Clear logged totals',
  clearDetail:
    'Your purchase list, wallet progress and saved monthly amounts stay. Your logged totals and their spending history are cleared.',
  useAll: "Use what I've logged",
  reset: 'Back to typical',
  resetDetail:
    'Reset your monthly amounts to typical. Your purchases and logged totals stay.',
}

export function reviewSpending(
  c: Catalog,
  request: ReviewRequest,
  rows: Row[],
  maximum: number,
  hasCards: boolean,
) {
  const current = Object.fromEntries(rows.map((r) => [r.what, r.monthly]))
  const result = loggedSpending(c, request.totals, request.today, {
    current,
    maximum,
  })
  const generation: unknown =
    request.totals &&
    typeof request.totals === 'object' &&
    'generation' in request.totals
      ? request.totals.generation
      : null
  const before = rows.reduce((sum, r) => sum + r.monthly, 0)
  function source(
    s: SpendingSuggestion,
    asOf: string,
    coverageGaps: string[],
  ): Source {
    return {
      ...s,
      coverageGaps,
      asOf,
      revision: JSON.stringify([
        generation,
        s.key,
        s.amount,
        s.months.map((m) => [m.month, m.count, m.spentCents]),
        s.missingMonths,
        coverageGaps,
      ]),
    }
  }
  const sources = new Map(
    result.ok && hasCards
      ? result.suggestions.map((s) => [
          s.what,
          source(s, request.today, result.coverageGaps),
        ])
      : [],
  )
  const all = rows
    .flatMap((r) => {
      const s = sources.get(r.what)
      if (!s) return []
      return [
        {
          key: r.what,
          label: r.label,
          current: r.monthly,
          amount: s.amount,
          conflict: r.saved || !!request.editedKeys?.includes(r.what),
          action: 'Use ' + money(s.amount),
        },
      ]
    })
    .sort(
      (a, b) => Math.abs(b.amount - b.current) - Math.abs(a.amount - a.current),
    )
  const revision = JSON.stringify([
    before,
    all,
    [...sources.values()].map((s) => s.revision),
  ])
  const privacy =
    request.copyOn === false
      ? 'Your log and saved amounts stay on this iPhone.'
      : 'Your log stays on this iPhone. Saved amounts go to iCloud if your copy is on.'
  const after = all.reduce((sum, r) => sum + r.amount - r.current, before)
  const preview = {
    privacy,
    before,
    after,
    heading:
      all.length === 1 ? '1 suggestion' : `${String(all.length)} suggestions`,
    withAll:
      all.length >= 2
        ? `${money(after)}/mo with all ${String(all.length)}`
        : null,
    showAll: all.length > 3 ? `Show all ${String(all.length)}` : null,
    all,
    first: all.slice(0, 3),
    bulk: all.length >= 2,
    revision,
    problem: !result.ok && request.totals != null ? result.problem : null,
    copy: spendingCopy,
  }

  function validEvidence() {
    const valid: Record<string, Source> = {}
    const history = new Map<string, ReturnType<typeof loggedSpending>>()
    for (const row of rows) {
      const saved = request.evidence?.[row.what]
      if (
        !result.ok ||
        !saved ||
        saved.amount !== row.monthly ||
        request.editedKeys?.includes(row.what) ||
        typeof saved.asOf !== 'string' ||
        saved.asOf > request.today
      )
        continue
      let old = history.get(saved.asOf)
      if (!old) {
        old = loggedSpending(c, request.totals, saved.asOf, { maximum })
        history.set(saved.asOf, old)
      }
      const s = old.suggestions.find((s) => s.what === row.what)
      if (
        !old.ok ||
        !s ||
        s.months.some(
          (m) => m.month < addMonthsTo(request.today.slice(0, 7), -23),
        )
      )
        continue
      const verified = source(s, saved.asOf, old.coverageGaps)
      if (
        verified.revision === saved.revision &&
        verified.amount === row.monthly
      )
        valid[row.what] = verified
    }
    return valid
  }

  function apply(input: ApplyRequest) {
    const evidence = validEvidence()
    const overrides: Record<string, number> = Object.fromEntries(
      rows.filter((r) => r.saved).map((r) => [r.what, r.monthly]),
    )
    const selected = all.filter((r) => input.selected.includes(r.key))
    const conflicts = selected.filter((r) => r.conflict)
    const keep = selected.reduce(
      (sum, r) => sum + (r.conflict ? 0 : r.amount - r.current),
      before,
    )
    const replace = selected.reduce(
      (sum, r) => sum + r.amount - r.current,
      before,
    )
    const choices = [
      ...(selected.length > 1
        ? [{ policy: 'keep', label: 'Keep my edits', total: keep }]
        : []),
      { policy: 'replace', label: 'Replace', total: replace },
      { policy: 'cancel', label: 'Cancel', total: before },
    ].map((c) => ({ ...c, text: `${c.label} · ${money(c.total)}/mo` }))
    const changes = conflicts.map(
      (r) => `${r.label}: ${money(r.current)} to ${money(r.amount)}`,
    )
    const response = {
      preview,
      overrides,
      evidence,
      conflicts,
      changes,
      choices,
    }
    if (input.policy === 'cancel') return { ...response, status: 'canceled' }
    if (
      input.revision !== revision ||
      (!input.expanded && selected.some((r) => !preview.first.includes(r)))
    )
      return { ...response, status: 'review' }
    if (
      conflicts.length &&
      !(
        input.policy === 'replace' ||
        (input.policy === 'keep' && selected.length > 1)
      )
    )
      return { ...response, status: 'conflict' }
    let changed = false
    for (const row of selected) {
      const s = sources.get(row.key)
      if (!s || (row.conflict && input.policy === 'keep')) continue
      overrides[row.key] = s.amount
      evidence[row.key] = s
      changed = true
    }
    return { ...response, status: changed ? 'applied' : 'unchanged' }
  }

  function basis(keys?: string[]) {
    const evidence = validEvidence()
    const fallback = rows.every((r) => r.monthly === 0)
    const plain = (r: Row) =>
      fallback || (!evidence[r.what] && r.monthly === r.typical)
    // Asked for every row, typical ones are counted in one closing line.
    const typical = keys ? 0 : rows.filter(plain).length
    const lines = rows
      .filter((r) => (keys ? keys.includes(r.what) : !plain(r)))
      .map((r) => {
        const s = evidence[r.what]
        const value = fallback ? r.typical : r.monthly
        const lead = r.label + ' · ' + money(value) + ' a month.'
        if (!value) return lead + ' Excluded from this estimate.'
        if (!s || fallback)
          return (
            lead +
            (value === r.typical ? ' Typical amount.' : ' Your edited amount.')
          )
        const periods = listed(
          s.months.map(
            (m) =>
              shortMonth(m.month) +
              ' (' +
              String(m.count) +
              (m.count === 1 ? ' purchase)' : ' purchases)'),
          ),
        )
        return (
          lead +
          ' Based on ' +
          periods +
          '.' +
          (s.rawCents !== 100 * value
            ? ' Rounded from ' + money(s.rawCents / 100) + '.'
            : '') +
          (s.coverageGaps.length
            ? ' Tracking was incomplete for ' +
              listed(s.coverageGaps.map(shortMonth)) +
              '.'
            : '') +
          (s.missingMonths.length
            ? ' No qualifying purchases for this row in ' +
              listed(s.missingMonths.map(shortMonth)) +
              '.'
            : '') +
          ' One-off purchases can affect this amount.'
        )
      })
    if (typical === rows.length)
      lines.push(`All ${String(typical)} amounts are typical.`)
    else if (typical === 1) lines.push('The other amount is typical.')
    else if (typical)
      lines.push(`The other ${String(typical)} amounts are typical.`)
    let history: string | null = null
    if (result.ok && !result.eligibleMonths.length) {
      history = 'Suggestions need a full calendar month of tracking.'
      if (result.coverageStart) {
        const first = addMonthsTo(
          result.coverageStart.slice(0, 7),
          result.coverageStart.endsWith('-01') ? 0 : 1,
        )
        const available = addMonthsTo(first, 1)
        if (available > request.today.slice(0, 7))
          history +=
            ' ' +
            shortMonth(first) +
            ' can first be used in ' +
            shortMonth(available) +
            '.'
      }
    }
    if (result.ok && result.eligibleMonths.length && !all.length && hasCards) {
      history =
        'Your logged purchases suggest no changes to these monthly amounts.'
    }
    return { title: 'How this is worked out', expanded: false, lines, history }
  }
  return { preview, apply, basis }
}

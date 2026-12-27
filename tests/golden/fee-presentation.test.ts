import { readFileSync } from 'node:fs'
import { expect, test, vi } from 'vitest'
import { additionText, additionTo } from '../../src/engine/card-vs-card.ts'
import {
  FEE_CHECK_LINE_MAX,
  feeCheckBasis,
  feeCheckView,
  hasFeeCheck,
  type FeeCheckBasis,
  type FeeCheckView,
} from '../../src/engine/fee-check.ts'
import { yearTexts } from '../../src/engine/next-card-text.ts'
import { renewalFee } from '../../src/engine/renewal.ts'
import {
  resolveSpendLines,
  typicalSpendLines,
  type SpendLine,
} from '../../src/engine/simulate.ts'
import { feeText, wholeDollars } from '../../src/engine/text.ts'
import { feeBar, feeLegend } from '../../src/format/fee-bar.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import {
  WalletCardSchema,
  WalletSchema,
  type Wallet,
} from '../../src/schema/wallet.ts'

type Scenario = {
  cards: unknown[]
  lines?: SpendLine[]
  date?: string
  invalid?: boolean
  membership?: boolean
  memberships?: string[]
}
const file = new URL('./fee-presentation.json', import.meta.url)
const fixture = JSON.parse(readFileSync(file, 'utf8')) as {
  catalog: Catalog
  wallet: Wallet
  date: string
  cases: Record<string, Record<string, Scenario>>
  results: Record<string, unknown>
}
const { catalog, wallet, date } = fixture

type Selection = NonNullable<Parameters<typeof feeCheckView>[1]>
let states: unknown[]
let hook = 0
vi.mock('preact/hooks', () => ({
  useId: () => 'fee',
  useMemo: (get: () => unknown) => get(),
  useState: (initial: unknown) => {
    const values = states
    const index = hook++
    return [
      values[index] ?? initial,
      (value: unknown) => {
        values[index] = value
      },
    ]
  },
}))
vi.mock('../../site/app/QuickCards.tsx', () => ({ Check: () => null }))

type Node = { type: string | ((props: Props) => Child); props: Props }
type Child = Node | Child[] | string | number | boolean | null | undefined
type Props = {
  children?: Child
  class?: string
  'data-part'?: string
  style?: { width: string }
  'aria-label'?: string
  'aria-pressed'?: boolean
  onChange?: () => void
  checked?: boolean
}
// @ts-expect-error The Node test project has no JSX settings, but Vitest needs the literal path for related tests.
const { FeeCheck } = (await import('../../site/rate/FeeCheck.tsx')) as {
  FeeCheck: (props: { basis: FeeCheckBasis; fixed?: boolean }) => Child
}

function render(basis: FeeCheckBasis, selection: Selection, fixed = false) {
  const values: unknown[] = [
    selection.level,
    selection.against,
    selection.picked,
  ]
  states = values
  hook = 0
  const changes: (() => void)[] = []
  const labels: string[] = []
  const bars: string[] = []
  const checked: boolean[] = []
  const pressed: boolean[] = []
  const blocks = new Map<string, string[]>()
  const notes: string[] = []
  function visit(node: Child, folded = false): string {
    if (Array.isArray(node))
      return node.map((child) => visit(child, folded)).join('')
    if (node == null || typeof node === 'boolean') return ''
    if (typeof node !== 'object') return String(node)
    const { type, props } = node
    if (typeof type === 'function') return visit(type(props), folded)
    if (props.onChange) changes.push(props.onChange)
    if (props['aria-label']) labels.push(props['aria-label'])
    if (props.checked !== undefined) checked.push(props.checked)
    if (props['aria-pressed'] !== undefined) pressed.push(props['aria-pressed'])
    const text = visit(props.children, folded || type === 'details')
    if (!folded && props.class === 'fee-note') notes.push(text)
    const key = props.class ?? type
    const list = blocks.get(key) ?? []
    list.push(text)
    blocks.set(key, list)
    if (props.style?.width)
      bars.push(`${props['data-part'] ?? ''} ${props.style.width}`)
    return text
  }
  const text = visit(FeeCheck({ basis, fixed })).replaceAll('‑', '-')
  function choose(index: number): Selection {
    const change = changes[index]
    if (!change) throw new Error('Missing radio')
    const previous = values.slice()
    change()
    const [level, against, picked] = values
    values.splice(0, values.length, ...previous)
    return { level, against, picked } as Selection
  }
  return { bars, checked, pressed, blocks, text, notes, labels, choose }
}

test.each(['chase-southwest-priority', 'amex-gold'])(
  'shared %s reports describe the sender’s spending neutrally',
  (id) => {
    const card = catalog.cards.find((c) => c.id === id)
    if (!card) throw new Error(id)
    const basis = feeCheckBasis(catalog, card, date, {
      wallet: WalletSchema.parse({ cards: [{ id }] }),
      spending: {
        typical: false,
        lines: resolveSpendLines(catalog, [
          { category: 'dining', merchant: null, monthly: 500 },
        ]),
      },
    })
    if (!basis) throw new Error(id)
    const shared = render(basis, {}, true)
    expect(shared.text).not.toMatch(/yours|how much do you spend/i)
    expect(shared.text).toContain('$500 a month')
    if (basis.tap.kind === 'brand')
      expect(shared.notes).toContain('Reported spending · $500/month')
    expect(render(basis, {}).text).toContain('The spending is yours')
  },
)

function checkRender(
  basis: FeeCheckBasis,
  selection: Selection,
  v: FeeCheckView,
  where: string,
  actual = selection,
) {
  const section = render(basis, actual)
  const { bars, checked, pressed, blocks, text, notes } = section
  expect(
    notes.filter((line) => line.length > FEE_CHECK_LINE_MAX),
    where,
  ).toEqual([])
  const scaled = selection.level === 'more' || selection.level === 'less'
  if (v.counted.some((line) => line.startsWith('The spending is a typical'))) {
    const monthly =
      selection.level === 'more'
        ? '$3,980'
        : selection.level === 'less'
          ? '$995'
          : '$1,990'
    const source =
      selection.level === 'more'
        ? 'Twice typical'
        : selection.level === 'less'
          ? 'Half typical'
          : 'Typical'
    if (v.tap?.kind !== 'spending')
      expect(notes, where).toContain(`${source} spending · ${monthly}/month`)
  }
  for (const credit of basis.credits) {
    if (!credit.membership) continue
    const included = v.credits?.tiles.some(
      (t) => t.id === credit.id && t.picked,
    )
    expect(notes, where).toContain(
      `${credit.membership} costs extra after the trial.`,
    )
    expect(notes, where).toContain(
      `${credit.name} credit ${included ? 'included' : 'excluded'}.`,
    )
  }
  const bar = feeBar(v)
  expect(bars, where).toEqual([
    ...bar.earns.segments.map((s) => `${s.kind} ${String(s.width)}%`),
    `fee ${String(bar.fee.width)}%`,
  ])
  expect(blocks.get('fee-headline'), where).toEqual([v.headline])
  const order = ['fee-headline', 'fee-bars', 'fee-result']
  expect(
    [...blocks.keys()].filter((key) => order.includes(key)),
    where,
  ).toEqual(order)
  expect(blocks.get('fee-result'), where).toEqual([
    v.zero?.note ?? `${v.result} ${v.resultNote}`,
  ])
  expect(blocks.get('dd') ?? [], where).toEqual(
    v.rows.items.map((r) => r.value),
  )
  expect(checked, where).toEqual([
    ...(v.against?.options.map((o) => o.id === v.against?.selected) ?? []),
    ...(v.tap?.options.map((o) => o.id === v.tap?.selected) ?? []),
  ])
  expect(pressed, where).toEqual(v.credits?.tiles.map((t) => t.picked) ?? [])
  expect(blocks.get('credit-value') ?? [], where).toEqual(
    v.credits?.tiles.flatMap((t) => (t.worth ? [t.worth] : [])) ?? [],
  )
  const required = [
    ...(v.against?.options.map((o) => o.name) ?? []),
    ...(v.tap?.options.map((o) => o.name) ?? []),
    bar.earns.value,
    bar.fee.value,
    v.zero?.line,
    v.ifMarkedLine,
    v.breakEven,
    v.tap?.short,
    v.credits?.summary,
    ...v.rows.items.flatMap((r) => [r.label, r.detail]),
    ...v.counted.filter(
      (line) => !scaled || !/^(The spending is |Less and More )/.test(line),
    ),
    ...(v.credits?.tiles.flatMap((t) => [t.name, t.worth, t.needs]) ?? []),
    ...(v.notCounted?.shown ?? []),
    ...(v.notCounted?.more ?? []),
    ...feeLegend(v).map((l) => wholeDollars(l.value)),
    ...v.parts.filter((p) => p.value > 0).map((p) => p.label),
  ]
  expect(
    required.filter(
      (line) => line && !text.includes(line.replaceAll('‑', '-')),
    ),
    where,
  ).toEqual([])
  return section
}

test('every three-step comparison and spending path keeps the golden wallet amounts in sync', () => {
  for (const { id } of wallet.cards) {
    const card = catalog.cards.find((c) => c.id === id)
    if (!card) throw new Error(id)
    const basis = feeCheckBasis(catalog, card, date, { wallet })
    if (!basis) continue
    const walk = (expected: Selection, actual: Selection, path: string[]) => {
      const where = [id, ...path].join(' → ')
      const v = feeCheckView(basis, expected)
      const section = checkRender(basis, expected, v, where, actual)
      const monthly =
        expected.level === 'less'
          ? '$995'
          : expected.level === 'more'
            ? '$3,980'
            : '$1,990'
      const amounts = [section.text, ...section.labels].flatMap((line) =>
        Array.from(
          line.matchAll(
            /\$[\d,]*\d(?= a month| per month|\/month|, the same every month| monthly)/gi,
          ),
          (m) => m[0],
        ),
      )
      expect(amounts.length, where).toBeGreaterThanOrEqual(2)
      expect(new Set(amounts), where).toEqual(new Set([monthly]))
      const disclosure = section.blocks.get('fee-more')?.at(-1)
      expect(disclosure, where).toContain(monthly)
      if (expected.level === 'less' || expected.level === 'more')
        expect(disclosure, where).toMatch(
          expected.level === 'less' ? /half typical/i : /twice typical/i,
        )
      if (path.length === 3) return
      const options = [
        ...(v.against?.options.map((o) => ({ against: o.id })) ?? []),
        ...(v.tap?.options.map((o) => ({ level: o.id })) ?? []),
      ]
      options.forEach((option, index) => {
        walk({ ...expected, ...option }, section.choose(index), [
          ...path,
          'against' in option ? option.against : option.level,
        ])
      })
    }
    walk({}, {}, [])
  }
})

// Each group is written in full on first use per product. A path refers to
// that selection's identical group. Credit taps only list groups that differ
// from the default at the same level and comparator.
function groups(v: FeeCheckView, raw: object) {
  const {
    against,
    tap,
    rows,
    counted,
    said,
    notCounted,
    credits,
    parts,
    potential,
    covered,
    fee,
    ifMarked,
    ifMarkedLine,
    ...result
  } = v
  const { earns, fee: cost } = feeBar(v)
  const spoken = [
    `${earns.label} ${earns.value}`,
    ...feeLegend(v).map((l) => `${l.label} ${wholeDollars(l.value)}`),
    `${cost.label} ${cost.value}`,
  ].join(', ')
  return {
    calculation: { raw, against, tap, rows },
    notes: { counted, said, notCounted },
    credits,
    chart: {
      covered,
      fee,
      parts: parts.map((p) => [p.kind, p.label, p.value]),
      potential,
      earns: [earns.label, earns.value],
      segments: earns.segments.map((s) => [s.kind, s.width]),
      cost: [cost.label, cost.value, cost.width],
      spoken,
    },
    scenario: { ifMarked, ifMarkedLine },
    result,
  }
}

function capture(id: string, cases: Map<string, FeeCheckBasis | null>) {
  const output: Record<string, unknown> = {}
  const seen = new Map<string, string>()
  for (const [name, basis] of cases) {
    if (!basis) {
      output[name] = null
      continue
    }
    const { levels, counted, ...info } = basis
    const views: Record<string, unknown> = {}
    output[name] = { info, views }
    const opened = feeCheckView(basis)
    const picked =
      opened.credits?.tiles.filter((t) => t.picked).map((t) => t.id) ?? []
    const picks = new Map<string, string[] | undefined>([
      ['default', undefined],
    ])
    for (const { id } of basis.credits) {
      picks.set(
        id,
        picked.includes(id) ? picked.filter((p) => p !== id) : [...picked, id],
      )
    }
    if (basis.credits.length > 1) {
      picks.set('none', [])
      picks.set(
        'all',
        basis.credits.map((t) => t.id),
      )
    }
    for (const lv of levels) {
      for (const against of ['baseline', 'cards'] as const) {
        if (!lv[against]) continue
        const defaults = new Map<string, string>()
        for (const [choice, picked] of picks) {
          const key = [against, lv.id, choice].join('/')
          const selection = { against, level: lv.id, picked }
          const v = feeCheckView(basis, selection)
          const where = [id, name, key].join('/')
          if (
            choice === 'default' &&
            lv.id === basis.tap.level &&
            against === (basis.cards === null ? 'baseline' : 'cards')
          )
            expect(v, where).toEqual(opened)
          checkRender(basis, selection, v, where)
          const raw = { ...lv[against], perks: lv.perks }
          const record: Record<string, unknown> = {}
          for (const [group, fields] of Object.entries(groups(v, raw))) {
            const signature = group + JSON.stringify(fields)
            if (defaults.get(group) === signature) continue
            if (choice === 'default') defaults.set(group, signature)
            const ref = seen.get(signature)
            record[group] = ref ?? fields
            if (!ref && fields !== null) seen.set(signature, name + '/' + key)
          }
          views[key] = record
        }
      }
    }
  }
  return output
}

test('the fixed catalog includes every original fee product and both no-fee cases', () => {
  expect(
    catalog.cards.filter((card) => hasFeeCheck(catalog, card)),
  ).toHaveLength(67)
  expect(
    catalog.cards
      .filter((card) => hasFeeCheck(catalog, card) || fixture.cases[card.id])
      .map((card) => card.id),
  ).toEqual(Object.keys(fixture.results))
})

for (const card of catalog.cards) {
  const { id } = card
  const extra = fixture.cases[id] ?? {}
  if (!hasFeeCheck(catalog, card) && !Object.keys(extra).length) continue
  test(id, () => {
    const held = WalletCardSchema.parse({ id })
    const others = wallet.cards.filter((x) => x.id !== id)
    const cases = new Map<string, FeeCheckBasis | null>()
    if (hasFeeCheck(catalog, card)) {
      cases.set('no wallet', feeCheckBasis(catalog, card, date))
      cases.set(
        'alone',
        feeCheckBasis(catalog, card, date, {
          wallet: { ...wallet, cards: [held] },
        }),
      )
      cases.set(
        'unheld',
        feeCheckBasis(catalog, card, date, {
          wallet: { ...wallet, cards: others },
        }),
      )
      cases.set(
        'held',
        feeCheckBasis(catalog, card, date, {
          wallet:
            others.length === wallet.cards.length
              ? { ...wallet, cards: [...others, held] }
              : wallet,
        }),
      )
    }
    for (const [name, s] of Object.entries(extra)) {
      const today = s.date ?? date
      const saved = WalletSchema.parse({
        cards: s.cards,
        memberships: s.memberships ?? [],
      })
      const product = s.membership
        ? { ...card, requires_membership: 'costco' }
        : card
      cases.set(
        name,
        s.invalid
          ? feeCheckBasis(catalog, card, today, {
              wallet: {
                ...saved,
                cards: saved.cards.filter((h) => h.id === id),
              },
            })
          : feeCheckBasis(catalog, product, today, {
              wallet: saved,
              spending: s.lines
                ? { lines: resolveSpendLines(catalog, s.lines), typical: false }
                : null,
            }),
      )
    }
    const addition = additionTo(
      catalog,
      WalletSchema.parse({ cards: [{ id: 'citi-double-cash' }] }),
      card,
      typicalSpendLines(catalog),
      date,
    )
    const renewal = renewalFee(card, { ...held, opened: '2025-12-12' }, date)
    const annual = {
      renewal,
      fee: feeText({
        annualFee: card.annual_fee ?? null,
        firstYearFee: card.first_year_fee ?? null,
      }),
      addition,
      words: addition
        ? additionText(addition, 'your Double Cash', card.name)
        : null,
      years: addition?.plan
        ? yearTexts(addition.plan.yearOne, addition.plan.yearTwo)
        : null,
    }
    expect({ annual, ...capture(id, cases) }).toEqual(fixture.results[id])
  })
}

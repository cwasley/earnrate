import { useId, useMemo, useState } from 'preact/hooks'
import {
  FEE_CHECK_NOT_COUNTED,
  feeCheckView,
  type FeeCheckAgainst,
  type FeeCheckBasis,
  type FeeCheckLevelId,
  type FeeCheckView,
} from '../../src/engine/fee-check.ts'
import { wholeDollars } from '../../src/engine/text.ts'
import { feeBar, feeLegend, type FeeBarRow } from '../../src/format/fee-bar.ts'
import { Check } from '../app/QuickCards.tsx'

function activeSpending(
  basis: FeeCheckBasis,
  requested: FeeCheckLevelId | undefined,
  fixed: boolean,
  range: string | null,
) {
  const level =
    basis.levels.find((l) => l.id === requested) ??
    basis.levels.find((l) => l.id === basis.tap.level)
  if (!level) throw new Error('Missing fee level')
  const base = basis.counted.baseline.find((line) =>
    line.startsWith('The spending is '),
  )
  const source = base?.includes('a typical month')
    ? 'Typical'
    : fixed
      ? 'Reported'
      : 'Your'
  const amount = /\$[\d,]*\d/
  const monthly = (basis.tap.kind === 'spending' ? level.short : base)?.match(
    amount,
  )?.[0]
  const multiplier =
    level.id === 'less' ? 'Half' : level.id === 'more' ? 'Twice' : null
  const label = multiplier ? `${multiplier} ${source.toLowerCase()}` : source
  return {
    level: level.id,
    note: range ?? (monthly ? `${label} spending · ${monthly}/month` : null),
    counted: (lines: string[]) =>
      lines.flatMap((line) => {
        if ((multiplier || range !== null) && line.startsWith('Less and More '))
          return []
        if (!monthly || !line.startsWith('The spending is ')) return line
        if (multiplier)
          return `${label} spending is about ${monthly} a month, the same every month.`
        const description = line.replace(amount, monthly)
        return fixed
          ? description.replace('The spending is yours,', 'The spending is')
          : description
      }),
  }
}

// These choices never write to the wallet. Shared reports keep the
// baseline comparison and the sender's credit marks.
export function FeeCheck({
  basis,
  fixed = false,
  range = null,
  opensOn,
}: {
  basis: FeeCheckBasis
  fixed?: boolean
  // The monthly amount tapped ("$500 to $1,000 a month"), in place of Less,
  // Yours and More.
  range?: string | null
  opensOn?: FeeCheckAgainst
}) {
  const name = useId()
  const [level, setLevel] = useState<FeeCheckLevelId | undefined>(undefined)
  const [against, setAgainst] = useState<FeeCheckAgainst | undefined>(
    fixed ? 'baseline' : opensOn,
  )
  const [picked, setPicked] = useState<string[] | undefined>(undefined)
  const { v, note } = useMemo(() => {
    const spending = activeSpending(basis, level, fixed, range)
    const view = feeCheckView(basis, { level: spending.level, against, picked })
    if (range !== null && view.tap?.kind === 'spending')
      return {
        v: { ...view, tap: null, counted: spending.counted(view.counted) },
        note: spending.note,
      }
    return {
      v: {
        ...(fixed ? sharedView(view) : view),
        counted: spending.counted(view.counted),
      },
      note: view.tap?.kind === 'spending' ? null : spending.note,
    }
  }, [basis, level, against, picked, fixed, range])
  const chosen = v.credits?.tiles.filter((t) => t.picked).map((t) => t.id)
  const memberships = basis.credits.flatMap(({ id, name, membership }) =>
    membership === null
      ? []
      : [{ id, name, membership, included: chosen?.includes(id) }],
  )
  const assumed = !basis.held && (chosen?.length ?? 0) > 0
  return (
    <>
      {v.against === null || fixed ? null : (
        <>
          <p class="fee-label" aria-hidden="true">
            {v.against.label}
          </p>
          <div
            class="segments fee-switch"
            role="radiogroup"
            aria-label={v.against.label}
          >
            {v.against.options.map((o) => (
              <label key={o.id}>
                <input
                  type="radio"
                  name={`${name}-against`}
                  checked={v.against?.selected === o.id}
                  onChange={() => setAgainst(o.id)}
                />
                {o.name}
              </label>
            ))}
          </div>
        </>
      )}
      <div class="fee-check">
        {assumed ? (
          <p class="fee-note">Assumes you use the selected credits.</p>
        ) : null}
        {memberships.map((c) => (
          <div key={c.id}>
            <p class="fee-note">
              {c.name} credit {c.included ? 'included' : 'excluded'}.
            </p>
            <p class="fee-note">{c.membership} costs extra after the trial.</p>
          </div>
        ))}
        <Top v={v} />
        {note ? <p class="fee-note">{note}</p> : null}
        {v.tap === null ? null : (
          <div class="fee-tap">
            <div class="fee-ask" aria-hidden="true">
              <p class="fee-label">{v.tap.ask}</p>
              <p>{v.tap.short}</p>
            </div>
            <div
              class="segments fee-switch"
              role="radiogroup"
              aria-label={`${v.tap.ask} ${v.tap.short}`}
            >
              {v.tap.options.map((o) => (
                <label key={o.id}>
                  <input
                    type="radio"
                    name={`${name}-tap`}
                    checked={v.tap?.selected === o.id}
                    onChange={() => setLevel(o.id)}
                  />
                  {o.name}
                </label>
              ))}
            </div>
          </div>
        )}
        {v.credits === null || fixed ? null : (
          <details class="fee-more">
            <summary>
              {v.credits.title} <span class="fee-sum">{v.credits.summary}</span>
            </summary>
            <ul class="credit-tiles fee-tiles">
              {v.credits.tiles.map((t) => (
                <li key={t.id} class="credit-tile">
                  <button
                    type="button"
                    class="credit-use"
                    aria-pressed={t.picked}
                    onClick={() =>
                      setPicked(
                        t.picked
                          ? (chosen ?? []).filter((id) => id !== t.id)
                          : [...(chosen ?? []), t.id],
                      )
                    }
                  >
                    <span class="credit-name">{t.name.replace(/-/g, '‑')}</span>
                    {t.worth === null ? null : (
                      <span class="credit-value">{t.worth}</span>
                    )}
                    {t.needs === null ? null : (
                      <span class="fee-tile-note">{t.needs}</span>
                    )}
                    <Check />
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
        <Calculation
          v={v}
          memberships={
            basis.held
              ? memberships.map(
                  (c) =>
                    `${c.name} requires paid ${c.membership} after the trial.${c.included ? '' : ' This credit is excluded.'}`,
                )
              : []
          }
        />
      </div>
    </>
  )
}

function sharedView(v: FeeCheckView): FeeCheckView {
  return {
    ...v,
    tap:
      v.tap?.kind === 'spending'
        ? {
            ...v.tap,
            ask: 'Monthly spending',
            options: v.tap.options.map((o) =>
              o.name === 'Yours' ? { ...o, name: 'Reported' } : o,
            ),
          }
        : v.tap,
  }
}

function Top({ v }: { v: FeeCheckView }) {
  const { earns, fee } = feeBar(v)
  const legend = feeLegend(v)
  const parts = legend.filter((l) => l.kind !== 'potential')
  const single = parts.length === 1 ? parts[0] : undefined
  const spoken = [
    earns,
    ...legend.map((l) => ({ label: l.label, value: wholeDollars(l.value) })),
    fee,
  ]
    .map((row) => `${row.label} ${row.value}`)
    .join(', ')
  return (
    <>
      <p class="fee-headline">{v.headline}</p>
      <div role="img" aria-label={spoken}>
        <div class="fee-bars" aria-hidden="true">
          <div>
            <BarHead row={single ? { ...earns, label: single.label } : earns} />
            <div class="fee-bar">
              {earns.segments.map((s) => (
                <span
                  key={s.kind}
                  data-part={s.kind}
                  style={{ width: `${String(s.width)}%` }}
                />
              ))}
            </div>
          </div>
          <div>
            <BarHead row={fee} />
            <div class="fee-bar">
              <span
                data-part="fee"
                style={{ width: `${String(fee.width)}%` }}
              />
            </div>
          </div>
        </div>
        {parts.length > 1 && (
          <ul class="fee-legend" aria-hidden="true">
            {parts.map((l) => (
              <li key={l.kind}>
                <i data-part={l.kind} />
                {l.label} <strong>{wholeDollars(l.value)}</strong>
              </li>
            ))}
          </ul>
        )}
      </div>
      {v.zero === null ? (
        <p class="fee-result" data-kind={v.kind}>
          <strong>{v.result}</strong> {v.resultNote}
        </p>
      ) : (
        <p class="fee-result" data-kind="zero">
          {v.zero.note}
        </p>
      )}
      {v.ifMarkedLine === null ? null : (
        <ul class="fee-legend">
          <li>
            <i data-part="potential" aria-hidden="true" />
            <p>{v.ifMarkedLine}</p>
          </li>
        </ul>
      )}
    </>
  )
}

function BarHead({ row }: { row: FeeBarRow }) {
  return (
    <p>
      <span>{row.label}</span> <strong>{row.value}</strong>
    </p>
  )
}

function Calculation({
  v,
  memberships,
}: {
  v: FeeCheckView
  memberships: string[]
}) {
  return (
    <details class="fee-more">
      <summary>How this is worked out</summary>
      {v.breakEven === null ? null : <p class="fee-note">{v.breakEven}</p>}
      <p class="fee-label">{v.rows.title}</p>
      <dl class="fee-rows">
        {v.rows.items.map((r) => (
          <div key={r.label} data-zero={r.zero ? '' : undefined}>
            <dt>
              {r.label}
              {r.detail === '' ? null : <span>{r.detail}</span>}
            </dt>
            <dd>{r.value}</dd>
          </div>
        ))}
      </dl>
      {[...v.counted, ...memberships].map((line) => (
        <p class="fee-note" key={line}>
          {line}
        </p>
      ))}
      <Perks v={v} />
    </details>
  )
}

function Perks({ v }: { v: FeeCheckView }) {
  const n = v.notCounted
  if (n === null || n.shown.length + n.more.length === 0) return null
  return (
    <div class="fee-perks">
      <p class="fee-perks-title">{FEE_CHECK_NOT_COUNTED}</p>
      <ul>
        {[...n.shown, ...n.more].map((p) => (
          <li key={p}>{p}</li>
        ))}
      </ul>
    </div>
  )
}

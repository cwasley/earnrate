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

// These choices never write to the wallet. Shared reports keep the
// baseline comparison and the sender's credit marks.
export function FeeCheck({
  basis,
  fixed = false,
  opensOn,
}: {
  basis: FeeCheckBasis
  fixed?: boolean
  opensOn?: FeeCheckAgainst
}) {
  const name = useId()
  const [level, setLevel] = useState<FeeCheckLevelId | undefined>(undefined)
  const [against, setAgainst] = useState<FeeCheckAgainst | undefined>(
    fixed ? 'baseline' : opensOn,
  )
  const [picked, setPicked] = useState<string[] | undefined>(undefined)
  const view = useMemo(
    () => feeCheckView(basis, { level, against, picked }),
    [basis, level, against, picked],
  )
  const v = fixed ? sharedView(view) : view
  const chosen = v.credits?.tiles.filter((t) => t.picked).map((t) => t.id)
  const spending =
    v.tap?.kind === 'spending'
      ? undefined
      : v.counted.find((line) => line.startsWith('The spending is '))
  const activeSpending =
    spending && basis.tap.kind === 'spending'
      ? basis.levels.find((l) => l.id === level)?.short
      : undefined
  const monthly = (activeSpending ?? spending)?.match(/\$[\d,]*\d/)?.[0]
  const source = spending?.includes('a typical month')
    ? 'Typical'
    : fixed
      ? 'Reported'
      : 'Your'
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
        {monthly ? (
          <p class="fee-note">
            {source} spending · {monthly}/month
          </p>
        ) : null}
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
    counted: v.counted.map((line) =>
      line.replace('The spending is yours,', 'The spending is'),
    ),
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

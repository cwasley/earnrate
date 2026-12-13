import { useId, useMemo, useState } from 'preact/hooks'
import {
  FEE_CHECK_COUNTED,
  FEE_CHECK_FEWER,
  FEE_CHECK_NOT_COUNTED,
  feeCheckView,
  type FeeCheckAgainst,
  type FeeCheckBasis,
  type FeeCheckLevelId,
  type FeeCheckView,
} from '../../src/engine/fee-check.ts'
import { wholeDollars } from '../../src/engine/text.ts'
import {
  feeBar,
  feeLegend,
  morePerks,
  type FeeBarRow,
} from '../../src/format/fee-bar.ts'
import { Check } from '../app/QuickCards.tsx'

// "Is the fee worth it?" for one card, as the card pages draw it (their
// CSS, pages.css), with the taps live: what it's compared with, the level
// or brand tap, and the credits counted. Taps are a what-if: nothing is
// saved. `fixed` (a report someone shared) leaves out the switch and the
// credits, which speak to the person whose cards they are.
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
  const v = useMemo(
    () => feeCheckView(basis, { level, against, picked }),
    [basis, level, against, picked],
  )
  const chosen = v.credits?.tiles.filter((t) => t.picked).map((t) => t.id)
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
        <Top v={v} />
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
        <details class="fee-more">
          <summary>{v.rows.title}</summary>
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
        </details>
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
        <Perks v={v} />
      </div>
      <details class="fine">
        <summary>{FEE_CHECK_COUNTED}</summary>
        {v.counted.map((t) => (
          <p key={t}>{t}</p>
        ))}
      </details>
    </>
  )
}

// What the section says before anything is opened.
function Top({ v }: { v: FeeCheckView }) {
  const { earns, fee } = feeBar(v)
  const legend = feeLegend(v)
  return (
    <>
      <p class="fee-headline">{v.headline}</p>
      <div class="fee-bars">
        <div>
          <BarHead row={earns} />
          <div class="fee-bar" aria-hidden="true">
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
          <div class="fee-bar" aria-hidden="true">
            <span data-part="fee" style={{ width: `${String(fee.width)}%` }} />
          </div>
        </div>
      </div>
      {legend.length > 0 && (
        <ul class="fee-legend">
          {legend.map((l) => (
            <li key={l.kind}>
              <i data-part={l.kind} />
              {l.label} <strong>{wholeDollars(l.value)}</strong>
            </li>
          ))}
        </ul>
      )}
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
        <p class="fee-note">{v.ifMarkedLine}</p>
      )}
      {v.breakEven === null ? null : <p class="fee-note">{v.breakEven}</p>}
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

function Perks({ v }: { v: FeeCheckView }) {
  const n = v.notCounted
  if (n === null || n.shown.length + n.more.length === 0) return null
  return (
    <div class="fee-perks">
      <p class="fee-perks-title">{FEE_CHECK_NOT_COUNTED}</p>
      {n.shown.length === 0 ? null : (
        <ul>
          {n.shown.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {n.more.length === 0 ? null : (
        <>
          <ul class="fee-perks-rest">
            {n.more.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
          <details class="fee-more">
            <summary>
              <span>{morePerks(n.shown.length, n.more.length)}</span>
              <span>{FEE_CHECK_FEWER}</span>
            </summary>
          </details>
        </>
      )}
    </div>
  )
}

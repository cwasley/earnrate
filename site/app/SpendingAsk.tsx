import type { ComponentChildren } from 'preact'
import { useRef, useState } from 'preact/hooks'
import {
  SPENDING_ASK,
  SPENDING_BY_CATEGORY,
  SPENDING_RANGES,
  SPENDING_REPLACE,
  type SpendingRangeId,
} from '../../src/engine/spending-range.ts'

// About how much goes on the person's cards a month, in one optional tap:
// the question until it's answered, then one line that opens to change it,
// with the amounts by category last. One <details> either way, so an amount
// being typed keeps its focus when it answers the question.
export function SpendingAsk({
  asking,
  answer,
  picked,
  own,
  forced,
  onPick,
  children,
}: {
  asking: boolean
  answer: ComponentChildren // the line once answered
  picked: SpendingRangeId | null
  own: boolean // amounts by category of their own, which a tap replaces
  forced: boolean // nothing to count, so the amounts stay open
  onPick: (range: SpendingRangeId) => void
  children: ComponentChildren // the amounts by category
}) {
  const [open, setOpen] = useState(false)
  const [byCategory, setByCategory] = useState(false)
  const [replacing, setReplacing] = useState<SpendingRangeId | null>(null)
  const summary = useRef<HTMLElement>(null)
  const asked = useRef<HTMLButtonElement>(null) // the amount being confirmed
  const pick = (range: SpendingRangeId) => {
    setReplacing(null)
    setByCategory(false)
    setOpen(false)
    onPick(range)
    summary.current?.focus({ preventScroll: true })
  }
  const amounts = byCategory || forced
  return (
    <details
      class="filters spend-edit"
      data-asking={asking ? '' : undefined}
      open={asking || open || forced}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary ref={summary}>{asking ? SPENDING_ASK : answer}</summary>
      <div class="chips spend-ranges" role="group" aria-label={SPENDING_ASK}>
        {SPENDING_RANGES.map((r) => (
          <button
            type="button"
            class="chip"
            key={r.id}
            aria-pressed={picked === r.id}
            onClick={(e) => {
              asked.current = e.currentTarget
              if (own) setReplacing(r.id)
              else pick(r.id)
            }}
          >
            {r.name}
          </button>
        ))}
        <button
          type="button"
          class="chip spend-by-category"
          aria-expanded={amounts}
          onClick={() => {
            setOpen(true)
            setByCategory(!byCategory)
          }}
        >
          {SPENDING_BY_CATEGORY}
        </button>
      </div>
      {replacing === null ? null : (
        <div class="spend-replace" role="group" aria-label={SPENDING_REPLACE}>
          <span>{SPENDING_REPLACE}</span>
          <button type="button" class="chip" onClick={() => pick(replacing)}>
            Replace
          </button>
          <button
            type="button"
            class="chip"
            onClick={() => {
              setReplacing(null)
              asked.current?.focus()
            }}
          >
            Cancel
          </button>
        </div>
      )}
      {amounts ? <div class="panel">{children}</div> : null}
    </details>
  )
}

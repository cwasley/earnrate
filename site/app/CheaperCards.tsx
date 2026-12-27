import { useMemo, useState } from 'preact/hooks'
import { catalog } from 'virtual:catalog'
import {
  cheaperCardsBasis,
  cheaperCardsView,
} from '../../src/engine/cheaper-cards.ts'
import { feeCheckBasis, feeCheckView } from '../../src/engine/fee-check.ts'
import type { Spending } from '../../src/engine/renewal.ts'
import type { Wallet } from '../../src/schema/wallet.ts'
import { CardArt } from './CardArt.tsx'
import { CardText } from './CardLink.tsx'
import { shortName } from './format.ts'
import { useToday } from './today.ts'

// A read of the wallet: nothing here changes it or leaves the browser.
export function CheaperCards({
  wallet,
  cardId,
  spending,
}: {
  wallet: Wallet
  cardId: string
  spending: () => Spending
}) {
  const [open, setOpen] = useState<string | null>(null)
  const today = useToday()
  const found = useMemo(() => {
    const card = catalog.cards.find((c) => c.id === cardId)
    if (card === undefined) return null
    const given = { wallet, spending: spending() }
    const section = feeCheckBasis(catalog, card, today, given)
    if (section === null) return null
    const fee = feeCheckView(section)
    const basis = cheaperCardsBasis(catalog, card, today, {
      ...given,
      level: section.tap.level,
      against: fee.against?.selected ?? 'baseline',
    })
    return basis && { fee, view: cheaperCardsView(basis, fee) }
  }, [wallet, cardId, today])
  if (!found) return null
  const { fee, view } = found
  const others = view.rows.map((r) => r.cardId)
  const own =
    fee.zero === null
      ? `The ${shortName(cardId)} is ${fee.kind === 'even' ? 'about even' : fee.result}, ${fee.resultNote}.`
      : `${fee.zero.line}. ${fee.zero.note}.`
  const details = [...fee.said, view.counted].filter((t) => t !== null)
  return (
    <div class="keep-answer" aria-live="polite">
      <p>
        <strong>{view.line}</strong>
      </p>
      <p class="muted keep-own">
        {own}
        {fee.ifMarkedLine === null
          ? null
          : ` ${fee.ifMarkedLine} Say which you use above.`}
      </p>
      {view.rows.length > 0 ? (
        <ol class="result-list keep-list">
          {view.rows.map((r) => {
            const shown = open === r.cardId
            return (
              <li class="result" key={r.cardId}>
                <button
                  type="button"
                  class="result-top result-toggle"
                  aria-expanded={shown}
                  onClick={() => setOpen(shown ? null : r.cardId)}
                >
                  <CardArt id={r.cardId} width={32} />
                  <span class="result-name">
                    <strong>{r.name}</strong>
                    <span class="muted">{r.detail}</span>
                  </span>
                  {r.result === null ? null : (
                    <span class="keep-result" data-kind={r.kind}>
                      {r.result}
                    </span>
                  )}
                </button>
                {shown ? (
                  <>
                    {r.ask === null ? null : <p>{r.ask}</p>}
                    {r.offer === null ? null : <p class="muted">{r.offer}</p>}
                    <div class="row-buttons">
                      <a class="row-link" href={`/cards/${r.cardId}`}>
                        See card details
                      </a>
                    </div>
                  </>
                ) : null}
              </li>
            )
          })}
        </ol>
      ) : null}
      <details class="filters keep-assumes">
        <summary>How this is worked out</summary>
        {details.map((line) => (
          <p class="muted small" key={line}>
            <CardText text={line} ids={others} />
          </p>
        ))}
      </details>
    </div>
  )
}

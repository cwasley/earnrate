import { useMemo, useState } from 'preact/hooks'
import { catalog } from 'virtual:catalog'
import { HOW_RANKED } from '../../src/engine/next-card-text.ts'
import {
  cardWorthView,
  type CardWorthBasis,
} from '../../src/engine/offer-worth.ts'
import {
  againstText,
  WORTH_CREDITS,
} from '../../src/engine/offer-worth-text.ts'
import { localToday } from '../../src/engine/periods.ts'
import { SPENDING_ROW, spendingLine } from '../../src/engine/spending-range.ts'
import { capitalize } from '../../src/engine/text.ts'
import { cards } from '../app/format.ts'
import { offerToday } from '../cards/offer.ts'
import { CHECK_SVG, worthTopHtml } from '../cards/worth-html.ts'

// A card page's "Is it worth it for you?" beside the visitor's own cards.
// Ticking a credit is a what-if: nothing is saved.
export function WorthCheck({ basis }: { basis: CardWorthBasis }) {
  const [picked, setPicked] = useState<string[]>([])
  const card = cards.get(basis.cardId)
  const view = useMemo(() => cardWorthView(basis, picked), [basis, picked])
  const line = spendingLine(basis.spending)
  const typical = basis.spending.kind === 'typical'
  const beside = againstText(basis.against)
  const { ineligible, eligibilityNote } = basis.eligibility
  const notes = [ineligible, eligibilityNote, ...view.notes].filter(
    (n) => n !== null,
  )
  const top = worthTopHtml(view, {
    offer: card ? offerToday(catalog, card, localToday()) : null,
    assumes: typical ? line : null,
  })
  return (
    <>
      {beside === null ? null : <p class="fee-label">{capitalize(beside)}</p>}
      <div class="fee-check worth">
        <div dangerouslySetInnerHTML={{ __html: top }} />
        {typical ? null : (
          <p class="worth-spent">
            <strong>{SPENDING_ROW}</strong> <span>{line}</span>
          </p>
        )}
        {view.credits === null ? null : (
          <details class="fee-more">
            <summary>
              {WORTH_CREDITS}{' '}
              <span class="fee-sum">{view.credits.summary}</span>
            </summary>
            {/* The card pages' tiles (worthTilesHtml), as elements so a tick
                keeps the focus. */}
            <ul class="worth-credits">
              {view.credits.tiles.map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    data-credit={t.id}
                    aria-pressed={t.picked}
                    onClick={() =>
                      setPicked((was) =>
                        was.includes(t.id)
                          ? was.filter((x) => x !== t.id)
                          : [...was, t.id],
                      )
                    }
                  >
                    {t.worth === null ? null : <strong>{t.worth}</strong>}
                    <span>{t.name}</span>
                    {t.needs === null ? null : (
                      <span class="fee-tile-note">{t.needs}</span>
                    )}
                    <i dangerouslySetInnerHTML={{ __html: CHECK_SVG }} />
                  </button>
                </li>
              ))}
            </ul>
          </details>
        )}
        <details class="fee-more">
          <summary>{HOW_RANKED}</summary>
          {notes.map((n) => (
            <p class="fee-note" key={n}>
              {n}
            </p>
          ))}
        </details>
      </div>
    </>
  )
}

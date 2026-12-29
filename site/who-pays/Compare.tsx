import { useState } from 'preact/hooks'
import { catalog } from 'virtual:catalog'
import { rateEnd } from '../../src/engine/named-companies.ts'
import { shortDate, rankedFigure, rowDollars } from '../../src/engine/text.ts'
import type { whoPaysAnswer } from '../../src/engine/who-pays-bill.ts'
import {
  membersOnlyLines,
  shownCategoryNote,
} from '../../src/engine/explore.ts'
import { CardLink, CardText, MEMBER_CARDS } from '../app/CardLink.tsx'
import { cards, requirementLines, feeLabel } from '../app/format.ts'
import { answerReason } from '../app/answer-page.ts'

type Answer = ReturnType<typeof whoPaysAnswer>
function Lines({ lines }: { lines: string[] }) {
  return (
    <>
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </>
  )
}

function Every({
  every,
  today,
}: {
  every: NonNullable<Answer['every']>
  today: string
}) {
  const [expanded, setExpanded] = useState(false)
  const [count, setCount] = useState(3)
  const shown = every.ranked.slice(0, count)
  const categoryNote = shownCategoryNote(catalog, every, shown)
  return (
    <details
      class="panel every"
      onToggle={(e) => setExpanded(e.currentTarget.open)}
    >
      <summary>Every card</summary>
      {expanded && (
        <>
          <Lines
            lines={[...(categoryNote ? [categoryNote] : []), ...every.warnings]}
          />
          {every.credits.map((credit) => (
            <p key={credit.cardId + credit.creditId}>
              <strong>
                <CardLink id={credit.cardId} name={credit.cardName} newTab />
              </strong>{' '}
              · {credit.text}
            </p>
          ))}
          {!every.ranked.length && !categoryNote && (
            <p>No eligible card for this purchase.</p>
          )}
          {shown.map((entry, index) => {
            const card = cards.get(entry.cardId)
            const end = rateEnd(card, entry.matchedRule)
            const reason = card && answerReason(catalog, card, entry, today)
            return (
              <article class="row" key={entry.cardId}>
                <strong>
                  <CardLink id={entry.cardId} name={entry.cardName} newTab />
                </strong>
                <b>
                  {rankedFigure(entry.effectiveReturnPct, entry.brandOnly)}
                  {entry.earned !== null && rowDollars(entry.earned)}
                </b>
                <div class="notes">
                  <Lines
                    lines={[
                      reason,
                      ...requirementLines(
                        entry.cardId,
                        entry.requirements,
                        end ? shortDate(end) : null,
                      ),
                      entry.reminder,
                      ...(index === 0 ? (every.notes ?? []) : []),
                      ...entry.warnings,
                      feeLabel(entry.cardId),
                    ].filter((line): line is string => !!line)}
                  />
                </div>
              </article>
            )
          })}
          {count < every.ranked.length && (
            <button onClick={() => setCount(count + 10)}>
              Show more cards
            </button>
          )}
          <details>
            <summary>How this is worked out</summary>
            <p>Purchase on {shortDate(today)}.</p>
            <Lines lines={every.assumptions} />
            {membersOnlyLines(catalog, every.membersOnly).map((line) => (
              <p key={line}>
                <CardText text={line} ids={MEMBER_CARDS} newTab />
              </p>
            ))}
            {every.excluded.map((card) => (
              <p key={card.cardId}>
                <CardLink id={card.cardId} name={card.cardName} newTab />.{' '}
                {card.reason}
              </p>
            ))}
            <Lines
              lines={[
                ...every.perks.map((perk) => perk.text),
                ...every.protections.map((note) => note.text),
              ]}
            />
            {every.ranked.slice(0, count).map((entry) => (
              <div key={entry.cardId}>
                <strong>
                  <CardLink id={entry.cardId} name={entry.cardName} newTab />
                </strong>
                <Lines lines={entry.reasoning} />
                {entry.evidence && <p>“{entry.evidence.quote}”</p>}
              </div>
            ))}
          </details>
        </>
      )}
    </details>
  )
}

export function Compare({ result, today }: { result: Answer; today: string }) {
  const { view, every, picks } = result
  // The view has a row for each side with a pick, in this order.
  const ids = [picks.local, picks.other].filter((id) => id !== null)
  return (
    <>
      {view && (
        <section class="panel result" aria-label="Comparison">
          {(view.rows.length === 0 ||
            (result.local !== 'empty' && result.other !== 'empty')) && (
            <h2>{view.headline}</h2>
          )}
          {view.difference && (
            <strong class="difference">{view.difference}</strong>
          )}
          {view.rows.map((row, i) => (
            <article class="row" key={row.owner}>
              <small>{row.owner}</small>
              <strong>
                <CardLink id={ids[i] ?? ''} name={row.product} newTab />
              </strong>
              <b>{row.figure}</b>
              <div class="notes">
                <p>{row.rule}</p>
                <Lines lines={row.notes} />
              </div>
            </article>
          ))}
          <Lines lines={view.conditions} />
          <Lines lines={view.protections} />
          <details>
            <summary>{view.disclosure.title}</summary>
            <p>{view.disclosure.confidence}</p>
            <Lines lines={view.disclosure.lines} />
          </details>
        </section>
      )}
      {every && <Every every={every} today={today} />}
    </>
  )
}

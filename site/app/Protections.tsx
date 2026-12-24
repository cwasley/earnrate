import { Fragment } from 'preact'
import { catalog } from 'virtual:catalog'
import type { ProtectionNote } from '../../src/engine/protections.ts'
import { protectionLabel, protectionShown } from '../protection-text.ts'
import { CardText } from './CardLink.tsx'
import { shortName } from './format.ts'

// Cell phone protection or rental car coverage under an answer: the kind
// and its cards in one line, the rest one tap away (`protectionShown`).
export function Protections({ notes }: { notes: ProtectionNote[] }) {
  return (
    <>
      {notes.map((p) => {
        if (p.cards.length === 0)
          return (
            <p class="muted" key={p.text}>
              {p.text}
            </p>
          )
        const { above, line, how, items } = protectionShown(
          catalog,
          p,
          shortName,
        )
        const ids = p.cards.map((c) => c.cardId)
        return (
          <Fragment key={p.text}>
            {above === null ? null : (
              <p class="muted">
                <CardText text={above} ids={ids} />
              </p>
            )}
            <details class="protection">
              <summary>
                <span>
                  <span class="protection-kind">
                    {protectionLabel(p.kind, p.coverage)}
                  </span>{' '}
                  <span class="protection-cards">{line}</span>
                </span>
              </summary>
              {how === null ? null : (
                <p>
                  <CardText text={how} ids={ids} />
                </p>
              )}
              {items.length > 0 ? (
                <ul>
                  {items.map((item) => (
                    <li key={item.cardId}>
                      <CardText text={item.text} ids={[item.cardId]} />
                    </li>
                  ))}
                </ul>
              ) : null}
            </details>
          </Fragment>
        )
      })}
    </>
  )
}

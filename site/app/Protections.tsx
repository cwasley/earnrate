import { Fragment } from 'preact'
import { catalog } from 'virtual:catalog'
import type { ProtectionNote } from '../../src/engine/protections.ts'
import { protectionLabel, protectionShown } from '../protection-text.ts'
import { shortName } from './format.ts'

// Cell phone protection or rental car coverage under an answer: the kind
// and its cards in one line, the rest one tap away (`protectionShown`).
export function Protections({ notes }: { notes: ProtectionNote[] }) {
  return (
    <>
      {notes.map((p) => {
        if (p.check !== undefined)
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
        return (
          <Fragment key={p.text}>
            {above === null ? null : <p class="muted">{above}</p>}
            <details class="protection">
              <summary>
                <span>
                  <span class="protection-kind">
                    {protectionLabel(p.kind, p.coverage)}
                  </span>{' '}
                  <span class="protection-cards">{line}</span>
                </span>
              </summary>
              {how === null ? null : <p>{how}</p>}
              {items.length > 0 ? (
                <ul>
                  {items.map((item) => (
                    <li key={item.cardId}>{item.text}</li>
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

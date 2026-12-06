import { Fragment } from 'preact'
import { catalog } from 'virtual:catalog'
import type { ProtectionNote } from '../../src/engine/protections.ts'
import {
  protectionCoverage,
  protectionLabel,
  protectionNote,
  protectionTerms,
} from '../protection-text.ts'
import { shortName } from './format.ts'

const SHOWN = 2

// Cell phone protection or rental car coverage under an answer: the kind
// and its cards in one line, each card's terms one tap away. When the
// covered card isn't the pick, the engine's sentence (what paying with it
// instead gives up, and what it needs) shows above that line, without a
// tap; otherwise the sentence is behind it. A wallet's cards can mix primary
// and secondary coverage: then the line names only the strongest, the one
// the label describes.
export function Protections({ notes }: { notes: ProtectionNote[] }) {
  return (
    <>
      {notes.map((p) => {
        const coverageOf = (cardId: string) =>
          protectionCoverage(catalog, p.kind, cardId)
        const mixed = p.cards.some((c) => coverageOf(c.cardId) !== p.coverage)
        const [first] = p.cards
        const said = p.trade !== null
        const names = `${p.cards
          .slice(0, SHOWN)
          .map((c) => shortName(c.cardId))
          .join(
            ', ',
          )}${p.cards.length > SHOWN ? ` +${String(p.cards.length - SHOWN)}` : ''}`
        const line = said
          ? mixed && first
            ? shortName(first.cardId)
            : names
          : (p.cards.length === 1 || mixed) && first
            ? [shortName(first.cardId), protectionTerms(p.kind, first)]
                .filter((x) => x !== '')
                .join(', ')
            : names
        return (
          <Fragment key={p.text}>
            {said ? <p class="muted">{p.text}</p> : null}
            <details class="protection">
              <summary>
                <span class="protection-kind">
                  {protectionLabel(p.kind, p.coverage)}
                </span>{' '}
                <span class="protection-cards">{line}</span>
              </summary>
              {said ? null : <p>{p.text}</p>}
              {said || p.cards.length > 1 ? (
                <ul>
                  {p.cards.map((c) => {
                    const coverage = mixed ? coverageOf(c.cardId) : null
                    const note = protectionNote(catalog, p.kind, c.cardId)
                    const parts = [
                      shortName(c.cardId),
                      ...(coverage === null ? [] : [coverage]),
                      protectionTerms(p.kind, c),
                    ].filter((x) => x !== '')
                    return (
                      <li key={c.cardId}>
                        {parts.join(' · ')}
                        {note === null ? '' : `. ${note}`}
                      </li>
                    )
                  })}
                </ul>
              ) : null}
            </details>
          </Fragment>
        )
      })}
    </>
  )
}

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
// and its cards in one line, each card's terms and the engine's sentence
// (what the card needs) one tap away. Never part of the ranking. A wallet's
// cards can mix primary and secondary coverage: then the line names only
// the strongest, the one the label describes.
export function Protections({ notes }: { notes: ProtectionNote[] }) {
  return (
    <>
      {notes.map((p) => {
        const coverageOf = (cardId: string) =>
          protectionCoverage(catalog, p.kind, cardId)
        const mixed = p.cards.some((c) => coverageOf(c.cardId) !== p.coverage)
        const [first] = p.cards
        const line =
          (p.cards.length === 1 || mixed) && first
            ? [shortName(first.cardId), protectionTerms(p.kind, first)]
                .filter((x) => x !== '')
                .join(', ')
            : `${p.cards
                .slice(0, SHOWN)
                .map((c) => shortName(c.cardId))
                .join(
                  ', ',
                )}${p.cards.length > SHOWN ? ` +${String(p.cards.length - SHOWN)}` : ''}`
        return (
          <details class="protection" key={p.text}>
            <summary>
              <span class="protection-kind">
                {protectionLabel(p.kind, p.coverage)}
              </span>{' '}
              <span class="protection-cards">{line}</span>
            </summary>
            <p>{p.text}</p>
            {p.cards.length > 1 ? (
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
        )
      })}
    </>
  )
}

import { Fragment } from 'preact'
import { catalog } from 'virtual:catalog'
import { cardPills } from '../../src/engine/card-pills.ts'
import { cards, shortName } from './format.ts'
import './pills.css'

// What a card earns, its fee and what its name leaves out, under its name.
// The commas are for screen readers, which would run the pills together.
export function CardPills({ id }: { id: string }) {
  const card = cards.get(id)
  if (!card) return null
  return (
    <span class="card-pills">
      {cardPills(catalog, card, shortName(id)).map(({ kind, text }) => (
        <Fragment key={kind}>
          <span class="visually-hidden">, </span>
          <span class="card-pill" data-kind={kind}>
            {text}
          </span>
        </Fragment>
      ))}
    </span>
  )
}

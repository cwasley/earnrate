import type { ComponentChildren } from 'preact'
import { catalog } from 'virtual:catalog'
import { cards, shortestName, shortName } from './format.ts'
import { PickerName } from './PickerName.tsx'

// Every card has its own page. The link carries the card's id only. Inside a
// `.card-tap`, its tap area covers the card's art and name (app.css).
// `newTab` is for a page that clears itself when it's left (/who-pays).
export function CardLink({
  id,
  name,
  newTab = false,
}: {
  id: string
  name?: ComponentChildren
  newTab?: boolean
}) {
  return (
    <a
      class="card-link"
      href={`/cards/${id}`}
      {...(newTab ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
    >
      {name ?? shortName(id)}
    </a>
  )
}

// The link in a search for cards to add.
export const PickerLink = ({
  id,
  newTab,
}: {
  id: string
  newTab?: boolean
}) => (
  <CardLink
    id={id}
    name={<PickerName name={shortName(id)} />}
    newTab={newTab ?? false}
  />
)

// The cards a "With a Costco membership, …" line can name.
export const MEMBER_CARDS = catalog.cards
  .filter((c) => c.requires_membership !== undefined)
  .map((c) => c.id)

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// A sentence that names cards, with each of these cards' names a link. A
// membership can share its card's name ("With a Robinhood Gold membership").
export function CardText({
  text,
  ids,
  nameOf = shortName,
  newTab = false,
}: {
  text: string
  ids: readonly string[]
  nameOf?: (id: string) => string // what the text calls them, if its own
  newTab?: boolean
}) {
  const byName = new Map(
    ids.flatMap((id) =>
      [
        cards.get(id)?.name,
        shortName(id),
        shortestName(id),
        nameOf(id),
      ].flatMap((name) => (name ? [[name, id] as const] : [])),
    ),
  )
  if (byName.size === 0) return <>{text}</>
  const names = [...byName.keys()].sort((a, b) => b.length - a.length)
  return (
    <>
      {text
        .split(
          new RegExp(`(${names.map(escaped).join('|')})(?!\\w| membership)`),
        )
        .map((part, i) => {
          const id = i % 2 === 1 ? byName.get(part) : undefined
          return id === undefined ? (
            part
          ) : (
            <CardLink id={id} name={part} newTab={newTab} key={i} />
          )
        })}
    </>
  )
}

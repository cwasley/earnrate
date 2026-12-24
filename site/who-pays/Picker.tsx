import { useState } from 'preact/hooks'
import { catalog } from 'virtual:catalog'
import { CardArt } from '../app/CardArt.tsx'
import { CardLink } from '../app/CardLink.tsx'
import { cards, shortestName } from '../app/format.ts'

const products = [...catalog.cards].sort((a, b) => a.name.localeCompare(b.name))

export function Picker({
  side,
  ids,
  change,
  shared = false,
}: {
  side: 'friend' | 'you'
  ids: string[]
  change: (ids: string[]) => void
  shared?: boolean
}) {
  const [opened, setOpened] = useState(false)
  const [search, setSearch] = useState('')
  const matches = products.filter((card) =>
    (card.name + ' ' + (card.short_name ?? ''))
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  )
  const label = side === 'you' ? 'Pick a card' : 'Pick your friend’s cards'
  function flip(id: string) {
    change(ids.includes(id) ? ids.filter((card) => card !== id) : [...ids, id])
  }
  return (
    <div class="picks">
      {side === 'you' &&
        ids.map((id) => (
          <button
            key={id}
            aria-label={'Remove ' + shortestName(id)}
            onClick={() => flip(id)}
          >
            <CardArt id={id} width={28} />
            {shortestName(id)} ✓
          </button>
        ))}
      <details class="picker" onToggle={(e) => setOpened(e.currentTarget.open)}>
        <summary>
          {side === 'friend' && ids.length ? (
            <>
              Friend’s cards <b>{ids.length}</b>
            </>
          ) : (
            <>＋ {label}</>
          )}
        </summary>
        {shared ? (
          <ul>
            {ids.map((id) => (
              <li key={id}>
                <CardLink id={id} name={cards.get(id)?.name ?? id} newTab />
              </li>
            ))}
          </ul>
        ) : (
          opened && (
            <div class="picker-body">
              <input
                type="search"
                aria-label={
                  side === 'you' ? 'Search your cards' : 'Search friend’s cards'
                }
                placeholder="Search card products"
                autoComplete="off"
                value={search}
                onInput={(e) => setSearch(e.currentTarget.value)}
              />
              <div class="products">
                {matches.map((card) => (
                  <button
                    key={card.id}
                    aria-pressed={ids.includes(card.id)}
                    onClick={() => flip(card.id)}
                  >
                    <CardArt id={card.id} width={28} />
                    {card.name}
                  </button>
                ))}
                {!matches.length && <p>No matching cards.</p>}
              </div>
            </div>
          )
        )}
      </details>
    </div>
  )
}

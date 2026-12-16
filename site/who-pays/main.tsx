import { render } from 'preact'
import { useMemo, useRef, useState } from 'preact/hooks'
import { catalog } from 'virtual:catalog'
import { localToday } from '../../src/engine/periods.ts'
import {
  WHO_PAYS_QUICK,
  whoPaysAnswer,
  whoPaysBill,
} from '../../src/engine/who-pays-bill.ts'
import { decodeWhoPays } from '../../src/engine/who-pays-link.ts'
import { searchNames, suggestionsFor } from '../app/suggest.ts'
import { askedPurchase } from '../app/typed-amount.ts'
import { Compare } from './Compare.tsx'
import { Picker } from './Picker.tsx'
import './who-pays.css'

const names = searchNames(catalog)
type Link = ReturnType<typeof decodeWhoPays> | null

function Reader({ link }: { link: Link }) {
  const [mine, setMine] = useState<string[]>([])
  const [friend, setFriend] = useState<string[]>(link?.ok ? link.ids : [])
  const [query, setQuery] = useState('')
  const [draft, setDraft] = useState('')
  const [category, setCategory] = useState<string | null>(null)
  const categoryPicker = useRef<HTMLDetailsElement>(null)
  const [amount, setAmount] = useState('')
  const [badAmount, setBadAmount] = useState(false)
  const problem = badAmount
    ? 'Enter a positive amount in dollars and cents.'
    : askedPurchase(catalog, query).problem
  const today = localToday()
  const result = useMemo(() => {
    if (problem) return null
    const bill = whoPaysBill(
      catalog,
      { query, category, amount: amount ? Number(amount) : null },
      today,
    )
    return bill && whoPaysAnswer(catalog, bill, { local: mine, other: friend })
  }, [problem, query, category, amount, today, mine, friend])
  function choose(text: string) {
    setCategory(null)
    setDraft(text)
    setQuery(text)
  }
  function chooseCategory(id: string | null) {
    setCategory(id)
    const picker = categoryPicker.current
    if (picker) {
      picker.open = false
      picker.querySelector('summary')?.focus()
    }
  }
  const categoryName = catalog.categories.find(
    (kind) => kind.id === category,
  )?.name
  const broken = link && !link.ok && !friend.length
  return (
    <>
      <header>
        <span>earnrate.dev</span>
        <button
          onClick={() => {
            openReader()
            document.querySelector('h1')?.focus()
          }}
        >
          Clear
        </button>
      </header>
      <h1 tabIndex={-1}>Who pays?</h1>
      <p class="privacy">
        No account needed. Your picks stay in this tab. Nothing is sent back.
      </p>
      <section class="panel">
        {broken && (
          <div class="problem">
            <strong>This link didn’t work</strong>
            <p>
              Ask your friend for a new link or pick their cards here.
              {link.reason === 'unknown' || link.reason === 'unsupported'
                ? ' This list may need a newer catalog.'
                : ''}
            </p>
          </div>
        )}
        <Picker
          side="friend"
          ids={friend}
          change={setFriend}
          shared={!!link?.ok}
        />
      </section>
      <div class="purchase">
        <input
          aria-label="Find a store or category"
          placeholder="Find a store or category"
          autoComplete="off"
          type="search"
          value={draft}
          onInput={(e) => {
            setCategory(null)
            setDraft(e.currentTarget.value)
            setQuery('')
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') choose(draft.trim())
          }}
        />
        {draft.trim() && draft !== query && (
          <div class="suggestions">
            <button onClick={() => choose(draft.trim())}>
              Use “{draft.trim()}”
            </button>
            {suggestionsFor(draft, names).map((name) => (
              <button key={name} onClick={() => choose(name)}>
                {name}
              </button>
            ))}
          </div>
        )}
        <div class="chips">
          {WHO_PAYS_QUICK.map((name) => (
            <button
              key={name}
              aria-pressed={query === name}
              onClick={() => choose(name)}
            >
              {name}
            </button>
          ))}
          <input
            aria-label="Amount in dollars (optional)"
            placeholder="Amount"
            type="number"
            min="0.01"
            step="0.01"
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            aria-invalid={badAmount}
            onInput={(e) => {
              setAmount(e.currentTarget.value)
              setBadAmount(!e.currentTarget.validity.valid)
            }}
          />
        </div>
        {problem && <p role="alert">{problem}</p>}
      </div>
      <h2>Your cards for this bill</h2>
      <Picker side="you" ids={mine} change={setMine} />
      {result && (result.needsCategory || category) && (
        <div class="category">
          <span id="category-question">What kind of purchase is this?</span>
          <details class="picker" ref={categoryPicker}>
            <summary aria-labelledby="category-question category-choice">
              <span id="category-choice">
                {categoryName ?? 'Choose a category'}
              </span>
            </summary>
            <div class="products">
              {category && (
                <button onClick={() => chooseCategory(null)}>
                  Clear category
                </button>
              )}
              {catalog.categories.map((kind) => (
                <button
                  key={kind.id}
                  aria-pressed={category === kind.id}
                  onClick={() => chooseCategory(kind.id)}
                >
                  {kind.name}
                </button>
              ))}
            </div>
          </details>
        </div>
      )}
      <p class="sr-only" role="status" aria-atomic="true">
        {result && categoryName && `${categoryName}. `}
        {result &&
          (result.view?.spoken ??
            `Every card results for ${query}${amount ? ', $' + amount : ''}.`)}
      </p>
      {result && <Compare result={result} today={today} />}
    </>
  )
}

// Each incoming link starts a new tab-local session, including after a
// history restore. Unmounting releases the previous bill and both lists.
const root = document.querySelector('main') ?? document.body
root.replaceChildren()
function openReader() {
  const fragment = location.hash.slice(1)
  history.replaceState(null, '', location.pathname)
  render(null, root)
  render(
    <Reader link={fragment ? decodeWhoPays(catalog, fragment) : null} />,
    root,
  )
}
openReader()
addEventListener('popstate', openReader)
addEventListener('hashchange', (event) => {
  // Traversal can fire both events. A popstate that consumed this link,
  // or a later navigation, has already replaced the event's destination.
  if (event.newURL === location.href) openReader()
})
addEventListener('pagehide', () => render(null, root))
addEventListener('pageshow', (e) => {
  if (e.persisted) openReader()
})

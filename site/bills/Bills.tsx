import { useEffect, useMemo, useState } from 'preact/hooks'
import { catalog } from 'virtual:catalog'
import {
  billChoices,
  billsAudit,
  billsFeesText,
  type BillAssignment,
  type BillsAudit,
} from '../../src/engine/bills.ts'
import { localToday } from '../../src/engine/periods.ts'
import { searchCards } from '../../src/engine/setup.ts'
import {
  categoryCards,
  feeText,
  money,
  pct,
  SOMETHING_ELSE,
  wholeDollars,
  confidenceText,
} from '../../src/engine/text.ts'
import { WalletSchema, type Wallet } from '../../src/schema/wallet.ts'
import { CardArt } from '../app/CardArt.tsx'
import { CardLink, CardText, PickerLink } from '../app/CardLink.tsx'
import { Protections } from '../app/Protections.tsx'
import { QuickCards } from '../app/QuickCards.tsx'
import { SearchInput } from '../app/SearchInput.tsx'
import { loadList, loadWallet, save } from '../app/settings.ts'
import { useToday } from '../app/today.ts'
import { pullSynced, storageChanged } from '../rate/own-wallet.ts'
import { savedBills, type SavedBill } from './saved.ts'

const GROUPS = billChoices(catalog)
const ITEMS = new Map(GROUPS.flatMap((g) => g.items.map((i) => [i.key, i])))

// Tapped, not typed: what most monthly bills come to.
const AMOUNTS = [
  5, 10, 15, 20, 25, 30, 40, 50, 60, 75, 100, 125, 150, 200, 250, 300, 400, 500,
  750, 1000, 1500, 2000, 2500, 3000,
]

type Scope = 'own' | 'every' | 'pick'

const heldCards = (w: Wallet | null) =>
  (w?.cards ?? []).filter((c) => catalog.cards.some((x) => x.id === c.id))

function readWallet(): Wallet | null {
  const w = loadWallet()
  return w ? { ...w, cards: heldCards(w) } : null
}

export function Bills() {
  const [wallet, setWallet] = useState<Wallet | null>(readWallet)
  const [picked, setPicked] = useState<SavedBill[]>(() =>
    savedBills(loadList<unknown>('bills', []), ITEMS),
  )
  const [scope, setScope] = useState<Scope>(() =>
    heldCards(readWallet()).length > 0 ? 'own' : 'every',
  )
  const [cards, setCards] = useState<string[]>([])
  const [audit, setAudit] = useState<BillsAudit | null>(null)
  const [busy, setBusy] = useState(false)

  const hasOwn = (wallet?.cards.length ?? 0) > 0
  const shownScope: Scope = scope === 'own' && !hasOwn ? 'every' : scope

  useEffect(() => {
    const reread = () => {
      storageChanged()
      setWallet(readWallet())
    }
    void pullSynced().then((w) => {
      if (w) setWallet({ ...w, cards: heldCards(w) })
    })
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'earnrate:wallet') reread()
    }
    addEventListener('storage', onStorage)
    return () => removeEventListener('storage', onStorage)
  }, [])

  useEffect(() => {
    save('bills', picked)
  }, [picked])

  const today = useToday()
  // The answer is worked out after the tap shows, so the page never waits
  // on it.
  useEffect(() => {
    if (picked.length === 0) {
      setAudit(null)
      return
    }
    setBusy(true)
    const timer = setTimeout(() => {
      const answerWallet =
        shownScope === 'own'
          ? wallet
          : shownScope === 'pick' && cards.length > 0
            ? WalletSchema.parse({
                cards: cards.map((id) => ({ id })),
                memberships: wallet?.memberships ?? [],
                valuations: wallet?.valuations ?? {},
              })
            : null
      setAudit(
        billsAudit(
          catalog,
          answerWallet,
          picked.flatMap((p) => {
            const item = ITEMS.get(p.key)
            return item ? [{ ...item.bill, monthly: p.monthly }] : []
          }),
          {
            date: today,
            memberships: wallet?.memberships ?? [],
            valuations: wallet?.valuations ?? {},
          },
        ),
      )
      setBusy(false)
    }, 0)
    return () => clearTimeout(timer)
  }, [picked, shownScope, cards, wallet, today])

  const toggle = (key: string) =>
    setPicked((now) =>
      now.some((p) => p.key === key)
        ? now.filter((p) => p.key !== key)
        : [...now, { key, monthly: null }],
    )
  const setAmount = (key: string, monthly: number | null) =>
    setPicked((now) => now.map((p) => (p.key === key ? { key, monthly } : p)))

  return (
    <>
      <h1>Which card for each bill</h1>
      <p class="lede">Tap the bills you pay.</p>
      <section class="panel bills-pick" aria-labelledby="bills-pick-title">
        <h2 id="bills-pick-title">Your bills</h2>
        <p class="muted small">Nothing you pick leaves this browser.</p>
        <BillPicker picked={picked} onToggle={toggle} />
      </section>
      {picked.length === 0 ? null : (
        <Answer
          audit={audit}
          busy={busy}
          picked={picked}
          scope={shownScope}
          held={(wallet?.cards ?? []).map((c) => c.id)}
          onAmount={setAmount}
          onRemove={toggle}
        />
      )}
      <section class="panel bills-cards" aria-labelledby="bills-cards-title">
        <h2 id="bills-cards-title">Which cards</h2>
        <ScopePicker
          scope={shownScope}
          own={hasOwn ? (wallet?.cards.length ?? 0) : 0}
          onScope={setScope}
        />
        {shownScope === 'pick' ? (
          <CardPicker
            cards={cards}
            onAdd={(id) => setCards((now) => [...now, id])}
            onRemove={(id) => setCards((now) => now.filter((c) => c !== id))}
          />
        ) : null}
      </section>
    </>
  )
}

function BillPicker({
  picked,
  onToggle,
}: {
  picked: SavedBill[]
  onToggle: (key: string) => void
}) {
  return (
    <div class="bills-groups">
      {GROUPS.map((g) => {
        const count = g.items.filter((i) =>
          picked.some((p) => p.key === i.key),
        ).length
        return (
          <details class="bills-group" key={g.name}>
            <summary>
              <span>{g.name}</span>
              <span class="bills-count">
                {count === 0 ? '' : `${String(count)} picked`}
              </span>
            </summary>
            <div class="chips">
              {g.items.map((i) => (
                <button
                  type="button"
                  class="chip"
                  key={i.key}
                  aria-pressed={picked.some((p) => p.key === i.key)}
                  onClick={(e) => {
                    const adding = !picked.some((p) => p.key === i.key)
                    onToggle(i.key)
                    if (adding)
                      e.currentTarget
                        .closest('details')
                        ?.removeAttribute('open')
                  }}
                >
                  {i.bill.merchant === null && g.items.length > 1
                    ? SOMETHING_ELSE
                    : i.label}
                </button>
              ))}
            </div>
          </details>
        )
      })}
    </div>
  )
}

function ScopePicker({
  scope,
  own,
  onScope,
}: {
  scope: Scope
  own: number
  onScope: (s: Scope) => void
}) {
  const options: [Scope, string][] = [
    ...(own > 0
      ? [['own', `Your cards (${String(own)})`] as [Scope, string]]
      : []),
    ['every', 'Every card'],
    ['pick', 'Pick some'],
  ]
  return (
    <div class="bills-scope">
      <div class="chips" role="group" aria-label="Which cards">
        {options.map(([value, label]) => (
          <button
            type="button"
            class="chip"
            key={value}
            aria-pressed={scope === value}
            onClick={() => onScope(value)}
          >
            {label}
          </button>
        ))}
      </div>
      <p class="muted small bills-scope-note">
        {scope === 'own'
          ? "My wallet's cards and their picks."
          : scope === 'every'
            ? 'Every personal card earnrate knows.'
            : 'For this answer only; not saved.'}
      </p>
    </div>
  )
}

function CardPicker({
  cards,
  onAdd,
  onRemove,
}: {
  cards: string[]
  onAdd: (id: string) => void
  onRemove: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const wallet = useMemo(
    () => WalletSchema.parse({ cards: cards.map((id) => ({ id })) }),
    [cards],
  )
  const found =
    query.trim().length < 2
      ? []
      : searchCards(catalog, query, wallet, localToday()).cards.slice(0, 6)
  return (
    <div class="bills-card-picker">
      <QuickCards
        wallet={wallet}
        added={cards}
        onAdd={onAdd}
        onRemove={onRemove}
        keptLabel="Picked"
      />
      <p class="quick-search-lead">
        Not here? Find any of the {catalog.cards.length} cards earnrate knows.
      </p>
      <SearchInput
        class="search"
        type="search"
        aria-label="Find a card"
        placeholder="Find a card, like Sapphire"
        autocomplete="off"
        value={query}
        onInput={(e) => setQuery(e.currentTarget.value)}
        onClear={() => setQuery('')}
      />
      <ul class="found">
        {found.map((c) => (
          <li key={c.id}>
            <span class="found-name card-tap">
              <CardArt id={c.id} width={32} />
              <PickerLink id={c.id} />
            </span>
            {c.held ? (
              <span class="muted">Picked</span>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onAdd(c.id)
                  setQuery('')
                }}
              >
                Pick
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

function Answer({
  audit,
  busy,
  picked,
  scope,
  held,
  onAmount,
  onRemove,
}: {
  audit: BillsAudit | null
  busy: boolean
  picked: SavedBill[]
  scope: Scope
  held: string[]
  onAmount: (key: string, monthly: number | null) => void
  onRemove: (key: string) => void
}) {
  if (audit === null)
    return (
      <section class="panel bills-answer" aria-busy="true">
        <p class="muted">Working it out…</p>
      </section>
    )
  if (scope === 'pick' && audit.scope === 'all cards' && picked.length > 0)
    return (
      <section class="panel bills-answer">
        <p class="muted">Pick at least one card, or choose Every card.</p>
      </section>
    )
  const { total, everyday } = audit
  const counted = audit.bills.filter((b) => b.yearly !== null).length
  const fees = billsFeesText(catalog, audit, held)
  return (
    <section
      class="panel bills-answer"
      aria-busy={busy}
      aria-labelledby="bills-answer-title"
    >
      {audit.single ? <OneCard single={audit.single} /> : null}
      <h2 id="bills-answer-title">
        {audit.single ? 'Or a card for each bill' : 'Where each bill goes'}
      </h2>
      {scope === 'every' ? null : (
        <p class="muted small bills-from">
          {scope === 'own' ? 'From your cards.' : 'From the cards you picked.'}
        </p>
      )}
      {counted === 0 ? null : (
        <div class="bills-total">
          <p class="bills-figure">
            {wholeDollars(total.yearly)}
            <span class="bills-per"> a year back</span>
          </p>
          {everyday === null ? null : (
            <p class="muted">
              <CardText
                text={
                  total.gain >= 0.5
                    ? `+${wholeDollars(total.gain)} vs. all on ${everyday.cardName} (${pct(everyday.effectiveReturnPct)})`
                    : `About the same as all on ${everyday.cardName}`
                }
                ids={[everyday.cardId]}
              />
            </p>
          )}
          {fees === null ? null : <p class="muted small">{fees}</p>}
        </div>
      )}
      <ul class="bills-list">
        {audit.bills.map((b, i) => {
          const key = picked[i]?.key ?? ''
          return (
            <BillRow
              key={key}
              bill={b}
              given={picked[i]?.monthly ?? null}
              everyday={everyday}
              own={audit.scope === 'wallet'}
              onAmount={(m) => onAmount(key, m)}
              onRemove={() => onRemove(key)}
            />
          )
        })}
      </ul>
      {total.uncounted === 0 ? null : (
        <p class="muted small">
          {total.uncounted === 1
            ? 'One bill has no amount, so it isn’t counted.'
            : `${String(total.uncounted)} bills have no amount, so they aren’t counted.`}
        </p>
      )}
      <details class="bills-why">
        <summary>How this is worked out</summary>
        <ul>
          {audit.assumptions.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      </details>
    </section>
  )
}

// Every-card answers lead with the one card that earns the most on all the
// bills, after its annual fee.
function OneCard({ single }: { single: NonNullable<BillsAudit['single']> }) {
  return (
    <div class="bills-single">
      <h2>One card for all of them</h2>
      <div class="bills-card card-tap">
        <CardArt id={single.cardId} width={44} />
        <div class="bills-card-text">
          <CardLink id={single.cardId} name={single.cardName} />
          <span class="muted small">
            {feeText({ annualFee: single.annualFee, firstYearFee: null })}
          </span>
        </div>
        <div class="bills-earn">
          <span>{wholeDollars(single.net)} a year</span>
          <span class="muted small">
            {single.annualFee > 0 ? 'after the fee' : ''}
          </span>
        </div>
      </div>
    </div>
  )
}

function BillRow({
  bill,
  given,
  everyday,
  own,
  onAmount,
  onRemove,
}: {
  bill: BillAssignment
  given: number | null
  everyday: BillsAudit['everyday']
  own: boolean
  onAmount: (monthly: number | null) => void
  onRemove: () => void
}) {
  const versus =
    everyday === null
      ? ''
      : bill.cardId === everyday.cardId
        ? own
          ? 'Your everyday card'
          : ''
        : bill.gain !== null && bill.gain >= 0.5
          ? `+${wholeDollars(bill.gain)}`
          : ''
  const against =
    everyday === null || bill.cardId === everyday.cardId || bill.yearly === null
      ? []
      : [
          bill.gain !== null && bill.gain >= 0.5
            ? `${wholeDollars(bill.gain)} a year more than ${everyday.cardName}.`
            : `About the same as ${everyday.cardName}.`,
        ]
  const typicalLabel =
    bill.typical && bill.monthly !== null
      ? `Typical, ${money(bill.monthly)}`
      : 'Amount?'
  // A bill no card is ranked for (rent) names the cards its note names, in
  // one line, with the note behind Why.
  const payers =
    bill.cardId === null ? categoryCards(catalog, bill.merchant.category) : []
  const why = [
    ...against,
    ...bill.reasoning,
    ...bill.notes.slice(bill.cardId === null && payers.length === 0 ? 1 : 0),
    ...bill.warnings,
    ...bill.assumptions,
  ]
  return (
    <li class="bills-row">
      <div class="bills-row-head">
        <span class="bills-name">{bill.label}</span>
        {bill.cardId === null ? null : (
          <label class="bills-amount-pick">
            <span class="visually-hidden">{bill.label}, a month</span>
            <select
              value={given === null ? '' : String(given)}
              onChange={(e) => {
                const v = e.currentTarget.value
                onAmount(v === '' ? null : Number(v))
              }}
            >
              <option value="">{typicalLabel}</option>
              {(given === null || AMOUNTS.includes(given)
                ? AMOUNTS
                : [...AMOUNTS, given].sort((a, b) => a - b)
              ).map((a) => (
                <option value={String(a)} key={a}>
                  {money(a)} a month
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {bill.cardId === null ? (
        payers.length > 0 ? (
          <p class="small bills-none">
            Cards that pay it:{' '}
            {payers.map((id, i) => (
              <span key={id}>
                {i === 0 ? '' : i === payers.length - 1 ? ' and ' : ', '}
                <CardLink id={id} />
              </span>
            ))}
          </p>
        ) : (
          <p class="small bills-none">
            {bill.notes[0]}
            {bill.brandOnlyRows?.map((row) => (
              <span key={row}>
                <br />
                {row}
              </span>
            ))}
          </p>
        )
      ) : (
        <div class="bills-card card-tap">
          <CardArt id={bill.cardId} width={44} />
          <div class="bills-card-text">
            <CardLink id={bill.cardId} name={bill.cardName} />
            <span class="muted small">
              {bill.returnPct === null ? '' : pct(bill.returnPct)}
              {bill.credit !== null && bill.credit > 0
                ? `, plus ${wholeDollars(bill.credit)} a year in credits`
                : ''}
            </span>
          </div>
          <div class="bills-earn">
            {bill.yearly === null ? (
              <span class="muted small">Pick an amount</span>
            ) : (
              <>
                <span>{wholeDollars(bill.yearly)} a year</span>
                <span class="muted small">{versus}</span>
              </>
            )}
          </div>
        </div>
      )}
      <Protections notes={bill.protections} />
      <div class="bills-row-foot">
        {why.length === 0 ? (
          <span />
        ) : (
          <details class="bills-why">
            <summary>{bill.cardId === null ? 'Why' : 'Why this card'}</summary>
            <ul>
              {why.map((w) => (
                <li key={w}>{w}</li>
              ))}
              {bill.confidence === null || bill.cardId === null ? null : (
                <li>{confidenceText(bill.confidence, bill.merchant)}</li>
              )}
            </ul>
          </details>
        )}
        <button type="button" class="link small" onClick={onRemove}>
          Remove
        </button>
      </div>
    </li>
  )
}

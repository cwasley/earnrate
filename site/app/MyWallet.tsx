import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { Fragment, type ComponentChildren } from 'preact'
import { catalog } from 'virtual:catalog'
import { walletProblems } from '../../src/data/integrity.ts'
import { cheatSheet } from '../../src/engine/cheat-sheet.ts'
import {
  bonusLine,
  cents,
  milestoneLine,
  PAST_CARDS_LEAD,
  POINT_VALUE_RANGE,
  RENEWAL_ASK,
} from '../../src/engine/held-text.ts'
import { movable, moveUrl } from '../../src/engine/move-link.ts'
import { localToday } from '../../src/engine/periods.ts'
import { VALUATION_PROFILES } from '../../src/engine/profiles.ts'
import {
  cardInfo,
  knownMemberships,
  anniversaryText,
  membershipsUsed,
  setupNotes,
  type SetupNote,
} from '../../src/engine/setup.ts'
import {
  capitalize,
  costsBelowZero,
  returnWords,
  currencyLabel,
  listed,
  possessive,
} from '../../src/engine/text.ts'
import { cardValuation } from '../../src/engine/valuation.ts'
import type { PastCard, Wallet, WalletCard } from '../../src/schema/wallet.ts'
import { countsForRepeat } from '../../src/engine/repeat-bonus.ts'
import { anniversaryOf } from '../../src/engine/renewal.ts'
import { EMPTY_WALLET } from '../../src/engine/transient.ts'
import {
  checklistCalendar,
  checklistRows,
  type ChecklistRowItem,
} from '../../src/engine/checklist.ts'
import { addsAtOnce, askAddText } from './add-from-link.ts'
import { ABROAD_ROW } from './answer-page.ts'
import { transferAsk } from './transfer-ask.ts'
import { groupCredits } from './group-credits.ts'
import { CardArt } from './CardArt.tsx'
import { CardLink } from './CardLink.tsx'
import { pastCardNote } from './card-history.ts'
import { CardPicker } from './AddCards.tsx'
import { CardSettings, hasFee, type SettingsFocus } from './CardSettings.tsx'
import { Logo } from './Logo.tsx'
import { MONTH_LABELS, MonthAskField, monthFieldsFor } from './MonthAsk.tsx'
import { MonthPick } from './MonthPick.tsx'
import { picksNow } from '../../src/engine/next-picks.ts'
import { useToday } from './today.ts'
import { track } from './track.ts'
import { sheetPictureSubtitle } from './sheet-picture-text.ts'
import { highestTier, oneTierEach } from './tiers.ts'
import { tierGroups } from '../../src/engine/memberships.ts'
import { SheetSaveImage, useSheetSend, WalletPass } from './CheatSheetParts.tsx'
import { savedSpending } from './saved-spending.ts'
import { ScoreBadge } from './ScoreBadge.tsx'
import { badgeWaits, jobKey, scoreJob, scoreSpending } from './score-job.ts'
import { workOutRank } from './score-run.ts'
import { myLink } from './my-link.ts'
import { LINK_KEY } from './report-link.ts'
import { loadRange, RANGE_KEY } from './spending-range.ts'
import { SPENDING_KEY, type Row } from './spending-rows.ts'
import { onWalletSaved } from './wallet-events.ts'
import { savedRows } from '../rate/source.ts'
import type { ScoreRank } from '../../src/engine/wallet-score.ts'
import { sheetMembershipNotes } from './sheet-notes.ts'
import {
  cardCount,
  cards,
  feeLabel,
  issuerName,
  issuers,
  membershipName,
  rowReturnText,
  sheetNote,
  shortName,
} from './format.ts'
import { load, save } from './settings.ts'
import { APP_STORE_URL, onIPhone } from '../app-store.ts'
import {
  addOp,
  historyOp,
  importOp,
  membershipsOp,
  pastCardOpInput,
  removalOps,
  removeOp,
  restoreOp,
  updateOp,
  type LocalOp,
  type Outcome,
  type WalletOp,
} from './sync.ts'

// Setup notes name what to set in CLI terms; this says where on the page.
// "Amex Gold's cap resets on the card's anniversary", for what the card's
// anniversary starts the year for.
function anniversaryLead(cardId: string, name: string): string {
  const card = catalog.cards.find((c) => c.id === cardId)
  return card
    ? capitalize(anniversaryText(card, possessive(name)))
    : `${name} counts its year from your account anniversary`
}

const TIER_GROUPS = tierGroups(catalog)

const activatesWith = (cardId: string) => {
  const issuer = cards.get(cardId)?.issuer
  return issuer === undefined ? 'the bank' : issuerName(issuer)
}

function noteText(note: SetupNote, name: string, cardId: string): string {
  switch (note.kind) {
    case 'pick':
      return `${name} needs its bonus categories picked: open its Settings under Your cards.`
    case 'membership':
      return `${name} earns more with a membership: check Memberships below.`
    case 'activation':
      return `${name} has bonuses you activate with ${activatesWith(cardId)}: mark them in its Settings under Your cards.`
    case 'anniversary':
      return `${anniversaryLead(cardId, name)}: add the anniversary in its Settings under Your cards.`
    case 'rotation':
      return note.text
  }
}

function Plans({ detail }: { detail?: string | null }) {
  return (
    <section class="panel wallet-plans" aria-labelledby="plans-title">
      <h3 id="plans-title">Plans</h3>
      <a href="/abroad">
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <ellipse cx="12" cy="12" rx="4" ry="10" />
          <path d="M3 8h18M2 12h20M3 16h18" />
        </svg>
        <span>Spending abroad{detail && <small>{detail}</small>}</span>
      </a>
      <a href="/bills" data-count="wallet-bills">
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="4" y="2" width="16" height="20" rx="2" />
          <path d="M7 6h10v3H7zM7 13h2m2 0h2m2 0h2M7 17h2m2 0h2m2 0h2" />
        </svg>
        <span>Bills</span>
      </a>
    </section>
  )
}

const SHEET_SHOWN = 3

function WalletOverview({ wallet }: { wallet: Wallet }) {
  const today = useToday()
  const sheet = useMemo(
    () => cheatSheet(catalog, wallet, today),
    [wallet, today],
  )
  const [expanded, setExpanded] = useState(false)
  const abroad = sheet.rows.find((row) => row.label === ABROAD_ROW)
  const rate = abroad?.effectiveReturnPct
  const cost =
    rate != null && costsBelowZero(rate) ? ` · ${returnWords(rate)}` : ''
  const memberNotes = useMemo(
    () => [...sheet.brandOnly, ...sheetMembershipNotes(catalog, wallet)],
    [sheet, wallet],
  )
  const send = useSheetSend(wallet)
  useEffect(() => {
    track('cheat-sheet')
  }, [])
  return (
    <div class="panels wallet-overview">
      <Plans detail={abroad?.cardId ? shortName(abroad.cardId) + cost : null} />
      <section
        class="panel sheet"
        id="cheat-sheet"
        aria-labelledby="sheet-title"
      >
        <div class="sheet-head">
          <div>
            <span class="sheet-brand">earnrate</span>
            <h3 id="sheet-title">Cheat sheet</h3>
            <p>{sheetPictureSubtitle(sheet.quarter)}</p>
          </div>
          <div class="sheet-tools">
            {send.button}
            <SheetSaveImage sheet={sheet} />
            <Logo class="sheet-logo" chip="var(--accent)" />
          </div>
        </div>
        {send.status}
        <ol class="sheet-rows">
          {(expanded ? sheet.rows : sheet.rows.slice(0, SHEET_SHOWN)).map(
            (row) => {
              const held = wallet.cards.find((c) => c.id === row.cardId)
              return (
                <li key={row.label}>
                  <span class="sheet-label">
                    {row.label === ABROAD_ROW ? (
                      <a href="/abroad">{row.label}</a>
                    ) : (
                      row.label
                    )}
                  </span>
                  <span class="sheet-card card-tap">
                    {held ? <CardArt id={held.id} width={30} /> : null}
                    <span class="sheet-card-name">
                      {held ? <CardLink id={held.id} /> : 'None of your cards'}
                      {sheetNote(row) ? (
                        <span class="row-note">{sheetNote(row)}</span>
                      ) : null}
                    </span>
                  </span>
                  <span
                    class="sheet-rate"
                    data-cost={
                      (row.effectiveReturnPct ?? 0) < 0 ? '' : undefined
                    }
                  >
                    {row.effectiveReturnPct === null
                      ? ''
                      : rowReturnText(row.effectiveReturnPct, row.brandOnly)}
                  </span>
                </li>
              )
            },
          )}
        </ol>
        {sheet.rows.length > SHEET_SHOWN && (
          <button
            type="button"
            class="more"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? 'Show less' : 'Show all'}
          </button>
        )}
        {memberNotes.length > 0 ? (
          <div class="muted sheet-notes">
            {memberNotes.map((note) => (
              <p key={note}>{note}</p>
            ))}
          </div>
        ) : null}
        <WalletPass wallet={wallet} />
      </section>
    </div>
  )
}

// A fee card with no date to tell when it renews: asked on its row, where
// the date goes.
const renewalAsks = (held: WalletCard) =>
  hasFee(held) && anniversaryOf(held) === null

type Focus = { cardId: string; n: number; on: SettingsFocus }

function CardList({
  wallet,
  open,
  setOpen,
  focus,
  asked,
  onAsk,
  save: saveCard,
  onRemove,
}: {
  wallet: Wallet
  // The card whose Settings are showing; the to-do list can open one.
  open: string | null
  setOpen: (cardId: string | null) => void
  // What a to-do row opened them for. A new one (`n`) opens them afresh, so a
  // folded list, Credit details or next quarter's picks show.
  focus: Focus | null
  // Cards whose "Keep or replace?" answer shows when their Settings do.
  asked: string[]
  onAsk: (cardId: string) => void
  save: (op: LocalOp) => Promise<string | null>
  onRemove: (cardId: string) => void
}) {
  const today = useToday()
  return (
    <ul class="held">
      {wallet.cards.map((held) => {
        const card = cards.get(held.id)
        const info = card ? cardInfo(catalog, card, wallet, today) : null
        const picks = card ? picksNow(card, held, today).picks : {}
        const needsPick = info?.choices.some(
          (c) => c.default === null && !picks[c.id],
        )
        const note =
          bonusLine(catalog, wallet, held, today) ??
          (card ? milestoneLine(card, held, today) : null)
        return (
          <li key={held.id} data-held={held.id}>
            <button
              type="button"
              class="held-row"
              aria-expanded={open === held.id}
              onClick={() => setOpen(open === held.id ? null : held.id)}
            >
              <span class="held-name">
                <CardArt id={held.id} width={40} />
                <span>
                  <strong>{shortName(held.id)}</strong>
                  <span class="muted held-fee">{feeLabel(held.id)}</span>
                  {note ? (
                    <span class="row-note">{note}</span>
                  ) : renewalAsks(held) ? (
                    <span class="row-note" data-ask="">
                      {RENEWAL_ASK}
                    </span>
                  ) : null}
                </span>
              </span>
              <span class="muted">
                {open === held.id
                  ? 'Close'
                  : needsPick
                    ? 'Set picks'
                    : 'Settings'}
              </span>
            </button>
            {open === held.id ? (
              <CardSettings
                key={focus?.cardId === held.id ? focus.n : 0}
                wallet={wallet}
                held={held}
                asked={asked.includes(held.id)}
                focus={focus?.cardId === held.id ? focus.on : null}
                onAsk={() => onAsk(held.id)}
                save={(input) => saveCard(updateOp({ id: held.id, ...input }))}
                onClose={() => setOpen(null)}
                onRemove={() => {
                  setOpen(null)
                  onRemove(held.id)
                }}
                spending={savedSpending}
              />
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}

function Memberships({
  wallet,
  onChange,
  locked,
}: {
  wallet: Wallet
  onChange: (op: LocalOp) => Promise<boolean>
  locked: boolean
}) {
  const used = new Set(
    wallet.cards.flatMap((h) => {
      const card = cards.get(h.id)
      return card ? membershipsUsed(card) : []
    }),
  )
  const relevant = knownMemberships(catalog).filter((m) => used.has(m))
  if (relevant.length === 0) return null
  const held = oneTierEach(catalog, wallet.memberships)
  const groups = TIER_GROUPS.filter(({ tiers }) =>
    tiers.some((t) => relevant.includes(t.id)),
  )
  const grouped = new Set(groups.flatMap(({ tiers }) => tiers.map((t) => t.id)))
  const on = relevant.filter((m) => held.includes(m))
  const set = (memberships: string[]) =>
    void onChange(membershipsOp(oneTierEach(catalog, memberships)))
  return (
    <details class="panel fold-panel">
      <summary>
        <h3>Memberships</h3>
        <span class="muted">
          {on.length === 0 ? 'None' : listed(on.map(membershipName))}
        </span>
      </summary>
      <p class="muted">Some of your cards earn more with these.</p>
      <fieldset class="lock" disabled={locked}>
        {relevant
          .filter((m) => !grouped.has(m))
          .map((m) => (
            <label class="check" key={m}>
              <input
                type="checkbox"
                checked={held.includes(m)}
                onChange={(e) =>
                  set(
                    e.currentTarget.checked
                      ? [...held, m]
                      : held.filter((x) => x !== m),
                  )
                }
              />
              {membershipName(m)}
            </label>
          ))}
        {groups.map(({ label, tiers }) => {
          const ids = tiers.map((t) => t.id)
          return (
            <label class="field tier-pick" key={label}>
              {label}
              <select
                value={highestTier(ids, held) ?? ''}
                onChange={(e) => {
                  const tier = e.currentTarget.value
                  set([
                    ...held.filter((m) => !ids.includes(m)),
                    ...(tier ? [tier] : []),
                  ])
                }}
              >
                <option value="">None</option>
                {tiers.map((t) => (
                  <option value={t.id} key={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </label>
          )
        })}
      </fieldset>
    </details>
  )
}

// Cards the person used to have, folded like Memberships. Each issuer's
// published repeat-bonus rule is checked against them in next-card answers;
// only the months a rule counts from are asked for, and none is required.
function CardHistory({
  wallet,
  onChange,
  locked,
  opened,
}: {
  wallet: Wallet
  onChange: (op: LocalOp) => Promise<boolean>
  locked: boolean
  opened: number // goes up each time a link asks for it open
}) {
  const past = wallet.past_cards ?? []
  const today = localToday()
  const fold = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (opened === 0 || !fold.current) return
    fold.current.open = true
    fold.current.scrollIntoView({ block: 'start' })
  }, [opened])
  const set = (list: PastCard[]) =>
    void onChange(historyOp(list.map(pastCardOpInput)))
  const change = (at: number, field: keyof PastCard, value: string | false) =>
    set(
      past.map((p, i) => {
        if (i !== at) return p
        const { [field]: _, ...rest } = p
        return (value === '' ? rest : { ...rest, [field]: value }) as PastCard
      }),
    )
  return (
    <details class="panel fold-panel" ref={fold}>
      <summary>
        <h3>Cards you've had</h3>
        <span class="muted">
          {past.length === 0 ? 'None' : cardCount(past.length)}
        </span>
      </summary>
      <p class="muted">{PAST_CARDS_LEAD}</p>
      <fieldset class="lock" disabled={locked}>
        {past.length > 0 ? (
          <ul class="past-cards">
            {past.map((p, i) => {
              const fields = monthFieldsFor(p.id)
              const again = pastCardNote(catalog, wallet, p.id, today)
              // A month asked of this same row is already one of its fields.
              const ask =
                again.ask !== null &&
                !(
                  !again.ask.held &&
                  again.ask.pastIndex === i &&
                  fields.includes(again.ask.field)
                )
                  ? again.ask
                  : null
              return (
                <li key={`${p.id}-${String(i)}`} data-past={p.id}>
                  <div class="past-card-name">
                    <span class="found-name card-tap">
                      <CardArt id={p.id} width={32} />
                      <CardLink id={p.id} />
                    </span>
                    <button
                      type="button"
                      class="link"
                      onClick={() => set(past.filter((_, j) => j !== i))}
                    >
                      Remove
                    </button>
                  </div>
                  {fields.length === 0 ? null : (
                    <div class="past-card-month">
                      {fields.map((field) => {
                        const month = p[field]
                        return (
                          <Fragment key={field}>
                            <span class="month-field">
                              {MONTH_LABELS[field]}{' '}
                              <MonthPick
                                label={`${shortName(p.id)}: ${MONTH_LABELS[field]}`}
                                value={typeof month === 'string' ? month : ''}
                                today={today}
                                disabled={month === false}
                                onChange={(m) => change(i, field, m)}
                              />
                            </span>
                            {field === 'bonus_received' ? (
                              <label class="check">
                                <input
                                  type="checkbox"
                                  checked={month === false}
                                  onChange={(e) =>
                                    change(
                                      i,
                                      'bonus_received',
                                      e.currentTarget.checked ? false : '',
                                    )
                                  }
                                />
                                It never paid one
                              </label>
                            ) : null}
                          </Fragment>
                        )
                      })}
                    </div>
                  )}
                  {again.text === null ? null : (
                    <p class="small">{again.text}</p>
                  )}
                  {ask === null ? null : (
                    <MonthAskField
                      wallet={wallet}
                      ask={ask}
                      onChange={onChange}
                    />
                  )}
                </li>
              )
            })}
          </ul>
        ) : null}
        <label class="past-card-add">
          Add a card you've had{' '}
          <select
            value=""
            onChange={(e) => {
              const id = e.currentTarget.value
              if (id !== '') set([...past, { id }])
            }}
          >
            <option value="">Choose a card</option>
            {issuers.map((issuer) => (
              <optgroup key={issuer} label={issuerName(issuer)}>
                {catalog.cards
                  .filter(
                    (c) =>
                      c.issuer === issuer &&
                      countsForRepeat(catalog, c.id) &&
                      !past.some((p) => p.id === c.id),
                  )
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {shortName(c.id)}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
      </fieldset>
    </details>
  )
}

const HEAVY: Record<string, number> = VALUATION_PROFILES['points-heavy']

const valuesOp = (values: Record<string, number | null>): LocalOp => ({
  tool: 'set_point_values',
  input: { values },
})

// What the wallet's points are worth to the person, per program, folded
// behind its values: most people never change them.
function PointValues({
  wallet,
  onChange,
  locked,
}: {
  wallet: Wallet
  onChange: (op: LocalOp) => Promise<boolean>
  locked: boolean
}) {
  const ids = [
    ...new Set(
      wallet.cards.flatMap((h) => {
        const card = cards.get(h.id)
        return card ? [cardValuation(catalog, wallet, card).currency] : []
      }),
    ),
  ].filter((id) => id !== 'cash')
  if (ids.length === 0) return null
  const valueOf = (id: string) => {
    const own = wallet.valuations[id]
    return typeof own === 'number'
      ? own
      : (catalog.currencies.find((c) => c.id === id)?.value_cents ?? 1)
  }
  const values = [...new Set(ids.map(valueOf))].sort((a, b) => a - b)
  const range =
    values.length === 1
      ? `${cents(values[0] ?? 1)} each`
      : `${cents(values[0] ?? 1)} to ${cents(values.at(-1) ?? 1)}`
  // "I transfer points": the transfer programs at the points-heavy values.
  const transferable = ids.filter((id) => HEAVY[id] !== undefined)
  const transfers =
    transferable.length > 0 &&
    transferable.every((id) => wallet.valuations[id] === HEAVY[id])
  return (
    <details class="panel fold-panel">
      <summary>
        <h3>Point values</h3>
        <span class="muted">{range}</span>
      </summary>
      <fieldset class="lock" disabled={locked}>
        {transferable.length > 0 ? (
          <label class="check">
            <input
              type="checkbox"
              checked={transfers}
              onChange={(e) =>
                void onChange(
                  valuesOp(
                    Object.fromEntries(
                      transferable.map((id) => [
                        id,
                        e.currentTarget.checked ? (HEAVY[id] ?? null) : null,
                      ]),
                    ),
                  ),
                )
              }
            />
            {transferAsk(catalog, transferable)}
          </label>
        ) : null}
        {ids.map((id) => {
          const set = typeof wallet.valuations[id] === 'number'
          const value = valueOf(id)
          const saveValue = (c: number | null) =>
            void onChange(valuesOp({ [id]: c }))
          const step = (by: number) =>
            saveValue(
              Math.min(5, Math.max(0.1, Math.round((value + by) * 10) / 10)),
            )
          const name = currencyLabel(catalog, id)
          return (
            <div class="point-value" key={id}>
              <span>{name}</span>
              <span class="stepper">
                <button
                  type="button"
                  aria-label={`Lower ${name}`}
                  disabled={value <= 0.1}
                  onClick={() => step(-0.1)}
                >
                  −
                </button>
                <input
                  type="number"
                  inputMode="decimal"
                  min="0.1"
                  max="5"
                  step="0.1"
                  aria-label={`${name}, cents per point`}
                  value={value}
                  onChange={(e) => {
                    const c = Number(e.currentTarget.value)
                    if (c > 0 && c <= 5) saveValue(c)
                  }}
                />
                <button
                  type="button"
                  aria-label={`Raise ${name}`}
                  disabled={value >= 5}
                  onClick={() => step(0.1)}
                >
                  +
                </button>
                ¢
              </span>
              {set ? (
                <button
                  type="button"
                  class="link"
                  onClick={() => saveValue(null)}
                >
                  Reset
                </button>
              ) : null}
            </div>
          )
        })}
        <p class="muted small">{POINT_VALUE_RANGE}</p>
      </fieldset>
    </details>
  )
}

// Rows past these wait behind "N more"; the list is soonest first.
const TODO_SHOWN = 3

type OpenCard = (cardId: string, keep?: boolean, on?: SettingsFocus) => void

// A credit row's button opens Settings at that credit: "Mark used" at its
// Used so far box, Answer, Enroll and Set up at its tiles. Next quarter's
// "Pick" opens them at next quarter's chips.
function settingsFocus(item: ChecklistRowItem): SettingsFocus | undefined {
  if (item.row.next) return 'next'
  if (item.ref === undefined) return undefined
  if (item.kind === 'credit') return { ids: item.ref.split(','), used: true }
  if (item.kind === 'enroll') return { ids: item.ref.split(','), used: false }
  return undefined
}

// A row's button: a link for a change (the issuer's page or the card's),
// "Keep or replace?" for a renewal, and the card's Settings for the rest.
function TodoButton({
  item,
  onOpenCard,
}: {
  item: ChecklistRowItem
  onOpenCard: OpenCard
}) {
  const { button, url } = item.row
  if (button === null) return null
  if (url !== undefined) {
    const own = url.startsWith('https://earnrate.dev/')
      ? url.slice('https://earnrate.dev'.length)
      : null
    return own === null ? (
      <a class="todo-go" href={url} rel="noopener" target="_blank">
        {button}
      </a>
    ) : (
      <a class="todo-go" href={own}>
        {button}
      </a>
    )
  }
  return (
    <button
      type="button"
      class="todo-go"
      onClick={() => {
        onOpenCard(item.cardId, item.kind === 'renewal', settingsFocus(item))
      }}
    >
      {button}
    </button>
  )
}

// What the cards need this period, soonest first, folded behind its header
// when the person closes it. The calendar file is built here and saved by the
// browser; nothing is sent anywhere.
function ThisQuarter({
  wallet,
  onOpenCard,
}: {
  wallet: Wallet
  onOpenCard: OpenCard
}) {
  const today = useToday()
  const items = useMemo(
    () =>
      checklistRows(
        catalog,
        wallet,
        today,
        undefined,
        shortName,
        savedSpending(),
      ),
    // The spending rows come from storage and change only on the other tab.
    [wallet, today],
  )
  const [open, setOpen] = useState(() => load('todo', { open: true }).open)
  const [all, setAll] = useState(false)
  if (items.length === 0) return null
  const rows = groupCredits(items)
  const tasks = rows.filter((i) => i.row.note !== true)
  const notes = rows.filter((i) => i.row.note === true)
  const shown = all ? tasks : tasks.slice(0, TODO_SHOWN)
  const dated = items.some(
    (i) => i.due !== null && i.kind !== 'cap' && i.kind !== 'rotation',
  )
  return (
    <details
      class="panel todo-panel"
      open={open}
      onToggle={(e) => {
        const now = e.currentTarget.open
        if (now === open) return
        setOpen(now)
        save('todo', { open: now })
      }}
    >
      <summary>
        <h3>To do</h3>
        {tasks.length > 0 ? <span class="badge">{tasks.length}</span> : null}
      </summary>
      <div class="todo-body">
        {tasks.length > 0 ? (
          <ul class="todo-list">
            {shown.map((i) => (
              <li
                key={`${i.kind}-${i.cardId}-${i.ref ?? i.text}`}
                class="todo-row"
                data-kind={i.kind}
              >
                <CardArt id={i.cardId} width={32} />
                <span class="todo-text card-tap">
                  <strong>{i.row.title}</strong>
                  <span class="todo-meta">
                    <span>
                      <CardLink id={i.cardId} name={i.row.card} />
                      {i.row.amount === null ? '' : ` · ${i.row.amount}`}
                    </span>
                    {i.row.when === null ? null : (
                      <span class="todo-when">{i.row.when}</span>
                    )}
                  </span>
                </span>
                <TodoButton item={i} onOpenCard={onOpenCard} />
              </li>
            ))}
          </ul>
        ) : null}
        {tasks.length > TODO_SHOWN ? (
          <button
            type="button"
            class="more todo-more"
            aria-expanded={all}
            onClick={() => setAll(!all)}
          >
            {all ? 'Show fewer' : `${String(tasks.length - TODO_SHOWN)} more`}
          </button>
        ) : null}
        {notes.map((i) => (
          <p class="muted small todo-note" key={i.ref ?? i.text}>
            {i.row.title}
            {i.row.url === undefined || i.row.button === null ? null : (
              <>
                {' '}
                <a href={i.row.url.slice('https://earnrate.dev'.length)}>
                  {i.row.button}
                </a>
              </>
            )}
          </p>
        ))}
        {dated ? (
          <div class="todo-foot">
            <button
              type="button"
              class="todo-go"
              onClick={() => {
                const stamp = `${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`
                const url = URL.createObjectURL(
                  new Blob([checklistCalendar(items, stamp)], {
                    type: 'text/calendar',
                  }),
                )
                const a = document.createElement('a')
                a.href = url
                a.download = 'earnrate.ics'
                a.click()
                setTimeout(() => URL.revokeObjectURL(url), 10_000)
              }}
            >
              Add the dates to your calendar
            </button>
          </div>
        ) : null}
      </div>
    </details>
  )
}

async function exportWallet(wallet: Wallet) {
  track('wallet-export')
  const { walletYaml } = await import('../../src/format/wallet-yaml.ts')
  const url = URL.createObjectURL(
    new Blob([walletYaml(wallet)], { type: 'text/yaml' }),
  )
  const a = document.createElement('a')
  a.href = url
  a.download = 'wallet.yaml'
  a.click()
  // Some browsers start the download after click() returns.
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

// On a phone, outside the installed app: how to add earnrate to the Home
// Screen, where it opens straight to this tab and works with no signal.
function InstallHint() {
  const [hidden, setHidden] = useState(() => {
    const standalone =
      matchMedia('(display-mode: standalone)').matches ||
      (navigator as { standalone?: boolean }).standalone === true
    return (
      standalone ||
      !matchMedia('(pointer: coarse)').matches ||
      load('install-hint', { dismissed: false }).dismissed
    )
  })
  if (hidden) return null
  const how = /iPhone|iPad|iPod/.test(navigator.userAgent)
    ? 'tap Share, then Add to Home Screen'
    : "open your browser's menu and tap Add to Home Screen"
  return (
    <p class="callout install-hint">
      <span>
        Use earnrate at the register: {how}. It opens to your wallet and works
        offline.
      </span>
      <button
        type="button"
        class="link"
        onClick={() => {
          save('install-hint', { dismissed: true })
          setHidden(true)
        }}
      >
        Dismiss
      </button>
    </p>
  )
}

// On an iPhone, the App Store app comes first, and the Home Screen hint only
// on a later visit once that's dismissed, so there's never more than one.
// The button's link carries the wallet after its # (src/engine/move-link.ts),
// which the browser never sends anywhere.
// The app's hint goes above the cheat sheet; the Home Screen hint stays
// under the cards.
function PhoneHint({
  wallet,
  place,
}: {
  wallet: Wallet
  place: 'top' | 'bottom'
}) {
  const [hint, setHint] = useState<'app' | 'install' | null>(() =>
    onIPhone() && !load('app-hint', { dismissed: false }).dismissed
      ? 'app'
      : 'install',
  )
  if (hint === null) return null
  if (hint === 'install') return place === 'bottom' ? <InstallHint /> : null
  if (place === 'bottom') return null
  const move = movable(catalog, wallet)
    ? moveUrl(catalog, wallet, localToday())
    : null
  const dismiss = () => {
    save('app-hint', { dismissed: true })
    setHint(null)
  }
  return (
    <section class="app-card" aria-labelledby="app-card-title">
      <img
        class="app-card-icon"
        src="/apple-touch-icon.png"
        alt=""
        width="52"
        height="52"
      />
      <div class="app-card-text">
        <h3 id="app-card-title">earnrate for iPhone</h3>
        <p>
          {move === null
            ? 'Your cheat sheet as a widget, and Siri for any store.'
            : 'Bring these cards over in one tap, with widgets and Siri.'}
        </p>
      </div>
      <button
        type="button"
        class="app-card-close"
        aria-label="Dismiss"
        onClick={dismiss}
      >
        ×
      </button>
      <div class="app-card-actions">
        {move === null ? (
          <a class="app-card-main" href={APP_STORE_URL} data-count="app-store">
            Get the app
          </a>
        ) : (
          <>
            <a
              class="app-card-main"
              href={move}
              rel="noreferrer"
              data-count="app-move"
            >
              Open my cards in the app
            </a>
            <a href={APP_STORE_URL} data-count="app-store">
              Get it on the App Store
            </a>
          </>
        )}
      </div>
    </section>
  )
}

// A wallet file from the command line or Claude Desktop, read here. Synced,
// it replaces the Claude wallet too, so it asks first.
function useImport(
  synced: boolean,
  onImport: (yaml: string) => Promise<string | null>,
) {
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState<string | null>(null)
  const run = (yaml: string) => {
    void onImport(yaml).then((failed) => {
      if (failed !== null) setError(failed)
      else {
        track('wallet-import')
        setError(null)
      }
    })
  }
  const input = (
    <input
      type="file"
      accept=".yaml,.yml,text/yaml"
      onChange={(e) => {
        const file = e.currentTarget.files?.[0]
        if (!file) return
        void file.text().then((yaml) => {
          if (synced) setPending(yaml)
          else run(yaml)
        })
        e.currentTarget.value = ''
      }}
    />
  )
  const confirm =
    pending === null ? null : (
      <div class="row-buttons">
        <button
          type="button"
          class="danger"
          onClick={() => {
            run(pending)
            setPending(null)
          }}
        >
          Replace my synced wallet with this file
        </button>
        <button type="button" onClick={() => setPending(null)}>
          Cancel
        </button>
      </div>
    )
  const shown = error ? <p class="callout">{error}</p> : null
  return { input, confirm, error: shown }
}

// An empty wallet's one way in besides tapping cards.
function ImportLink({
  synced,
  locked,
  onImport,
}: {
  synced: boolean
  locked: boolean
  onImport: (yaml: string) => Promise<string | null>
}) {
  const file = useImport(synced, onImport)
  return (
    <fieldset class="lock import-link" disabled={locked}>
      <p class="muted small">
        Have a wallet file?{' '}
        <label class="file-link">
          Import it
          {file.input}
        </label>
      </p>
      {file.confirm}
      {file.error}
    </fieldset>
  )
}

function Transfer({
  wallet,
  synced,
  locked,
  onImport,
  onDelete,
}: {
  wallet: Wallet
  synced: boolean
  locked: boolean
  onImport: (yaml: string) => Promise<string | null>
  onDelete: () => void
}) {
  const [confirming, setConfirming] = useState(false)
  const file = useImport(synced, onImport)
  return (
    <details class="panel fold-panel">
      <summary>
        <h3>Back up or move your wallet</h3>
      </summary>
      <p class="muted">
        {synced
          ? 'Your wallet is synced with earnrate in Claude or ChatGPT. Download a backup to keep a copy or use it with the command line. Importing a file replaces the synced wallet.'
          : 'Your wallet is saved only in this browser. Download a backup to keep a copy or to use it with the command line or earnrate for Claude Desktop. Import one to bring it here.'}
      </p>
      <fieldset class="lock" disabled={locked}>
        <div class="row-buttons">
          <button type="button" onClick={() => void exportWallet(wallet)}>
            Download a backup
          </button>
          <label class="file-button">
            Import a wallet file
            {file.input}
          </label>
        </div>
        {file.confirm}
      </fieldset>
      {file.error}
      {synced ? (
        <p class="muted small">
          To delete the synced wallet, ask earnrate in Claude or ChatGPT to
          delete it. Stop syncing keeps a copy in this browser.
        </p>
      ) : (
        <fieldset class="lock delete-wallet" disabled={locked}>
          {confirming ? (
            <div class="row-buttons">
              <button
                type="button"
                class="danger"
                onClick={() => {
                  setConfirming(false)
                  onDelete()
                }}
              >
                Yes, delete it from this browser
              </button>
              <button type="button" onClick={() => setConfirming(false)}>
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              class="link danger-link"
              onClick={() => setConfirming(true)}
            >
              Delete wallet
            </button>
          )}
        </fieldset>
      )}
    </details>
  )
}

// The spending /rate scores this wallet on, read again whenever it's saved
// here or in another tab.
function useScoreSpending() {
  const read = () => {
    let rows: Row[] | null
    try {
      rows = savedRows(localStorage.getItem(SPENDING_KEY))
    } catch {
      rows = null
    }
    return scoreSpending(
      catalog,
      rows,
      myLink.state().link?.spending ?? true,
      loadRange(),
    )
  }
  const [spending, setSpending] = useState(read)
  useEffect(() => {
    const reread = () => {
      setSpending(read())
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || [SPENDING_KEY, RANGE_KEY, LINK_KEY].includes(e.key))
        reread()
    }
    const off = onWalletSaved(reread)
    addEventListener('storage', onStorage)
    return () => {
      off()
      removeEventListener('storage', onStorage)
    }
  }, [])
  return spending
}

// The wallet's rank, once a worker has worked it out after load. Null with
// no cards, or when none came; undefined
// while one is on its way, so its place can be kept. A changed wallet keeps
// the last rank until its own arrives.
function useWalletRank(wallet: Wallet | null): ScoreRank | null | undefined {
  const spending = useScoreSpending()
  const today = useToday()
  const waits = useMemo(() => badgeWaits(catalog, wallet), [wallet])
  const job = useMemo(
    () =>
      waits || wallet === null
        ? null
        : scoreJob(catalog, wallet, today, spending),
    [waits, wallet, today, spending],
  )
  const key = useMemo(() => (job === null ? null : jobKey(job)), [job])
  const [rank, setRank] = useState<ScoreRank | null | undefined>(undefined)
  useEffect(() => {
    if (job === null) {
      setRank(undefined)
      return
    }
    setRank((was) => (was === null ? undefined : was))
    return workOutRank(catalog, job, setRank)
  }, [key])
  return job === null ? null : rank
}

export function MyWallet({
  wallet,
  perform,
  onDelete,
  synced,
  locked,
  lockNote,
  syncTop,
  connect,
  afterDone,
}: {
  wallet: Wallet | null
  perform: (op: WalletOp) => Promise<Outcome>
  onDelete: () => void
  synced: boolean
  locked: boolean
  lockNote: string | null
  syncTop: ComponentChildren // sync status, the first-connection choice
  connect: ComponentChildren // "Use the same wallet as Claude or ChatGPT"
  // Back to the store answer that sent the visitor here to add cards.
  afterDone: (() => void) | null
}) {
  const [message, setMessage] = useState<{
    text: string
    error: boolean
    undo?: () => void
    // A second choice beside Undo, like keeping a removed card in the
    // card history.
    other?: { label: string; run: () => void }
  } | null>(null)
  const [openCard, setOpenCard] = useState<string | null>(null)
  const [focus, setFocus] = useState<Focus | null>(null)
  const [keepAsked, setKeepAsked] = useState<string[]>([])
  const rank = useWalletRank(wallet)
  const askKeep = (cardId: string) => {
    track('wallet-keep-or-replace')
    setKeepAsked((ids) => (ids.includes(cardId) ? ids : [...ids, cardId]))
  }

  // One change: refused, or done with what the card still needs.
  const apply = async (op: LocalOp, cardId?: string): Promise<boolean> => {
    const result = await perform(op)
    if (!result.ok) {
      setMessage({ text: result.error, error: true })
      return false
    }
    setMessage(
      result.notes.length > 0
        ? {
            text: [
              ...new Set(
                result.notes.map((n) =>
                  noteText(n, shortName(cardId ?? ''), cardId ?? ''),
                ),
              ),
            ].join(' '),
            error: false,
          }
        : null,
    )
    return true
  }

  // The add flow (common cards and the search) stays up from its first add,
  // or from "Add a card", until Done. `gridAdded` is what it added: the only
  // cards it may take back out.
  const [building, setBuilding] = useState(false)
  const [gridAdded, setGridAdded] = useState<string[]>([])
  const openGrid = () => {
    setGridAdded([])
    setBuilding(true)
    setMessage(null)
    requestAnimationFrame(() => {
      document.querySelector('.tabs')?.scrollIntoView({ block: 'start' })
    })
  }

  // What the cards need is said once, at Done, under Your cards.
  // Counted as the grid's before the save: a synced wallet shows the card
  // while its save is on the way, and the heading mustn't change meanwhile.
  const addFromGrid = async (cardId: string): Promise<boolean> => {
    setBuilding(true)
    setGridAdded((ids) => (ids.includes(cardId) ? ids : [...ids, cardId]))
    const result = await perform(addOp(cardId))
    setMessage(result.ok ? null : { text: result.error, error: true })
    if (!result.ok) setGridAdded((ids) => ids.filter((id) => id !== cardId))
    return result.ok
  }
  const removeFromGrid = async (cardId: string) => {
    if (!gridAdded.includes(cardId)) return
    const result = await perform(removeOp(cardId))
    setMessage(result.ok ? null : { text: result.error, error: true })
  }
  const doneBuilding = () => {
    setBuilding(false)
    setGridAdded([])
    if (afterDone) {
      afterDone()
      return
    }
    const today = localToday()
    const needs = wallet
      ? wallet.cards.flatMap((held) =>
          setupNotes(catalog, wallet, held, today).map((n) =>
            noteText(n, shortName(held.id), held.id),
          ),
        )
      : []
    setMessage(
      needs.length > 0
        ? { text: [...new Set(needs)].join(' '), error: false }
        : null,
    )
    requestAnimationFrame(() => {
      document.querySelector('.tabs')?.scrollIntoView({ block: 'start' })
    })
  }

  // Opens a card's Settings in Your cards and scrolls to it: from the to-do
  // list, and from a card page's "Add it to your wallet". `keep` opens its
  // "Keep or replace?" answer; `on` scrolls to those credits and puts the
  // focus on the first, or shows next quarter's picks, with the focus there.
  const openCardSettings: OpenCard = (cardId, keep = false, on) => {
    setOpenCard(cardId)
    setFocus((f) => (on ? { on, cardId, n: (f?.n ?? 0) + 1 } : null))
    const credits = on === 'next' ? undefined : on
    if (keep) askKeep(cardId)
    requestAnimationFrame(() => {
      const card = `[data-held="${CSS.escape(cardId)}"]`
      const [first] = credits?.ids ?? []
      const at =
        first === undefined
          ? null
          : document.querySelector<HTMLElement>(
              `${card} ${credits?.used ? '.credit-detail' : '.credit-tile'}[data-credit="${CSS.escape(first)}"]`,
            )
      if (at) {
        const control = at.querySelector<HTMLElement>('input, button')
        at.scrollIntoView({ block: 'center' })
        control?.focus({ preventScroll: true })
        return
      }
      document
        .querySelector(keep ? `[data-keep="${CSS.escape(cardId)}"]` : card)
        ?.scrollIntoView({ block: 'start' })
      if (on === 'next')
        document
          .querySelector<HTMLElement>(`${card} .picks-when input:checked`)
          ?.focus({ preventScroll: true })
    })
  }

  // Adds a card the person chose elsewhere, opens its Settings (picks, an
  // opening date, a welcome bonus) and offers Undo. Already held: says so.
  const addAndOpen = async (cardId: string) => {
    setBuilding(false)
    setGridAdded([])
    if (wallet?.cards.some((c) => c.id === cardId)) {
      openCardSettings(cardId)
      setMessage({
        text: `${shortName(cardId)} is already in your wallet.`,
        error: false,
      })
      return
    }
    if (locked) {
      setMessage({
        text: `${shortName(cardId)} wasn't added: ${lockNote ?? 'changes need a connection.'}`,
        error: true,
      })
      return
    }
    if (!(await apply(addOp(cardId), cardId))) return
    openCardSettings(cardId)
    setMessage(() => ({
      text: `Added ${shortName(cardId)}. Its Settings are open above.`,
      error: false,
      undo: () => {
        void apply(removeOp(cardId)).then((ok) => {
          if (ok)
            setMessage({
              text: `Took ${shortName(cardId)} back out.`,
              error: false,
            })
        })
      },
    }))
  }

  // Rate my wallet's "Save these cards" names several: each one not already
  // held is added, and what the cards still need is said once.
  const addSeveral = async (ids: string[]) => {
    setBuilding(false)
    setGridAdded([])
    if (locked) {
      setMessage({
        text: `The cards weren't added: ${lockNote ?? 'changes need a connection.'}`,
        error: true,
      })
      return
    }
    const added: string[] = []
    for (const id of ids) {
      if (wallet?.cards.some((c) => c.id === id)) continue
      const result = await perform(addOp(id))
      if (!result.ok) {
        setMessage({ text: result.error, error: true })
        return
      }
      added.push(id)
    }
    setMessage({
      text:
        added.length === 0
          ? 'Those cards are already in your wallet.'
          : `Added ${listed(added.map(shortName))}.`,
      error: false,
    })
  }

  // /bonus-rules' "Add cards you've had" arrives as #wallet&had, which opens
  // Cards you've had, with or without cards in the wallet.
  const [historyOpened, setHistoryOpened] = useState(0)

  // A card page's "Add it to your wallet" arrives as #wallet&add=<card id>,
  // on load or as a change to the address. The id is read once and cleared.
  // From anywhere but an earnrate.dev page, the cards are asked about first.
  // `card=<card>` opens a held card's Settings, from a card page.
  const [asking, setAsking] = useState<string[] | null>(null)
  const addNamed = (ids: string[]) => {
    track('page-add')
    const [only] = ids
    if (ids.length === 1 && only !== undefined) void addAndOpen(only)
    else void addSeveral(ids)
  }
  const addFromAddress = () => {
    const params = new URLSearchParams(location.hash.slice(1))
    if (params.has('wallet') && params.has('had')) {
      params.delete('had')
      const rest = params.toString().replace(/=(?=&|$)/g, '')
      history.replaceState(null, '', `#${rest || 'wallet'}`)
      setHistoryOpened((n) => n + 1)
    }
    const param = (['add', 'card'] as const).find((k) => params.has(k))
    if (param === undefined || !params.has('wallet')) return
    const atOnce = addsAtOnce({
      hash: location.hash,
      referrer: document.referrer,
      origin: location.origin,
    })
    const ids = params
      .getAll(param)
      .filter((id) => catalog.cards.some((c) => c.id === id))
    for (const k of ['add', 'card']) params.delete(k)
    const rest = params.toString().replace(/=(?=&|$)/g, '')
    history.replaceState(null, '', `#${rest || 'wallet'}`)
    const [cardId] = ids
    if (cardId === undefined) return
    if (param === 'add') {
      const unheld = [...new Set(ids)].filter(
        (id) => !wallet?.cards.some((c) => c.id === id),
      )
      if (atOnce || unheld.length === 0) addNamed(ids)
      else {
        setAsking(unheld)
        requestAnimationFrame(() => scrollTo({ top: 0 }))
      }
    } else {
      track('page-settings')
      if (wallet?.cards.some((c) => c.id === cardId)) openCardSettings(cardId)
      else
        setMessage({
          text: `${shortName(cardId)} isn't in your wallet.`,
          error: false,
        })
    }
  }
  const addFromAddressRef = useRef(addFromAddress)
  addFromAddressRef.current = addFromAddress
  useEffect(() => {
    const onChange = () => {
      addFromAddressRef.current()
    }
    onChange()
    addEventListener('hashchange', onChange)
    return () => {
      removeEventListener('hashchange', onChange)
    }
  }, [])

  const askAdd =
    asking === null ? null : (
      <section class="panel add-ask" aria-labelledby="add-ask-title">
        <h3 id="add-ask-title">{askAddText(asking.length)}</h3>
        <p>
          A link named {asking.length === 1 ? 'it' : 'them'}. Nothing is added
          unless you say so.
        </p>
        <ul class="add-ask-cards">
          {asking.map((id) => (
            <li class="card-tap" key={id}>
              <CardArt id={id} width={32} />
              <CardLink id={id} />
            </li>
          ))}
        </ul>
        <div class="row-buttons">
          <button
            type="button"
            class="primary"
            onClick={() => {
              setAsking(null)
              addNamed(asking)
            }}
          >
            Add
          </button>
          <button type="button" onClick={() => setAsking(null)}>
            Not now
          </button>
        </div>
      </section>
    )

  // Replaces the whole wallet, then offers Undo: the wallet it replaced,
  // imported back the same way.
  const importFile = async (yaml: string): Promise<string | null> => {
    const before = wallet
    const result = await perform(importOp(yaml))
    if (!result.ok) return result.error
    setBuilding(false)
    setGridAdded([])
    const { importDone } = await import('./wallet-import.ts')
    const done = importDone(catalog, before, yaml)
    const { restore } = done
    setMessage({
      text: done.text,
      error: false,
      ...(restore === null
        ? {}
        : {
            undo: () => {
              void perform(importOp(restore)).then((back) => {
                setMessage(
                  back.ok
                    ? { text: 'Your wallet is back as it was.', error: false }
                    : { text: back.error, error: true },
                )
              })
            },
          }),
    })
    requestAnimationFrame(() => {
      const line = document.querySelector('.message-line')
      line?.scrollIntoView({ block: 'center' })
      line?.querySelector('button')?.focus({ preventScroll: true })
    })
    return null
  }

  const problems = wallet ? walletProblems(wallet, catalog) : []

  const shown: typeof message =
    message ?? (lockNote ? { text: lockNote, error: false } : null)
  const messageLine = shown ? (
    <p class={`${shown.error ? 'callout' : 'muted'} message-line`}>
      {shown.text}
      {shown.undo ? (
        <>
          {' '}
          <button type="button" class="link" onClick={shown.undo}>
            Undo
          </button>
        </>
      ) : null}
      {shown.other ? (
        <>
          {' '}
          <button type="button" class="link" onClick={shown.other.run}>
            {shown.other.label}
          </button>
        </>
      ) : null}
    </p>
  ) : null

  if (wallet && problems.length > 0) {
    return (
      <div class="panels">
        {syncTop}
        <p class="callout">
          The wallet saved in this browser has problems: {problems.join(' ')}
        </p>
        <Transfer
          wallet={wallet}
          synced={synced}
          locked={locked}
          onImport={importFile}
          onDelete={onDelete}
        />
      </div>
    )
  }

  // Memberships and point values can be saved before any card.
  const count = wallet?.cards.length ?? 0
  // A first wallet keeps its heading and lead until Done, so the tiles don't
  // jump up under the finger after the first tap.
  const first = (wallet?.cards ?? []).every((c) => gridAdded.includes(c.id))
  if (!wallet || count === 0 || building) {
    return (
      <div class="panels">
        {syncTop}
        {askAdd}
        {count === 0 && !building && !afterDone ? (
          <>
            <section class="panel" aria-labelledby="quick-title">
              <h3 id="quick-title">No cards yet</h3>
              <p>
                Answers cover every card earnrate knows until you add yours.
              </p>
              <div class="row-buttons">
                <button type="button" class="primary" onClick={openGrid}>
                  Add my cards
                </button>
              </div>
              {messageLine}
            </section>
            <Plans />
          </>
        ) : (
          <section class="panel first" aria-labelledby="quick-title">
            <h3 id="quick-title">
              {first ? 'Which cards do you have?' : 'Add a card'}
            </h3>
            {first ? (
              <p>
                {synced
                  ? "Tap the ones you have, and earnrate tells you which to use anywhere. They're saved in your Claude or ChatGPT wallet too, by name, never by card number."
                  : 'Tap the ones you have, and earnrate tells you which to use anywhere. Your wallet is saved only in this browser: no account, and never a card number.'}
              </p>
            ) : null}
            {wallet?.cards.some((c) => !gridAdded.includes(c.id)) ? (
              <p class="muted small">
                Cards already in your wallet are marked In your wallet. Change
                or remove them under Your cards.
              </p>
            ) : null}
            <CardPicker
              wallet={wallet}
              added={gridAdded}
              locked={locked}
              onAdd={addFromGrid}
              onRemove={(cardId) => void removeFromGrid(cardId)}
            />
            {messageLine}
            {count === 0 ? (
              <button type="button" onClick={doneBuilding}>
                Back
              </button>
            ) : (
              <div class="quick-done">
                <span>{cardCount(count)} in your wallet</span>
                <button type="button" class="primary" onClick={doneBuilding}>
                  Done
                </button>
              </div>
            )}
          </section>
        )}
        {count === 0 ? (
          <ImportLink synced={synced} locked={locked} onImport={importFile} />
        ) : null}
        {count === 0 &&
        ((wallet?.past_cards ?? []).length > 0 || historyOpened > 0) ? (
          <CardHistory
            wallet={wallet ?? EMPTY_WALLET}
            onChange={apply}
            locked={locked}
            opened={historyOpened}
          />
        ) : null}
      </div>
    )
  }

  // Removed at once, with Undo (the card back with what it held, the
  // history as it was) and, for a card an issuer's repeat-bonus rule can
  // count, a tap to keep it under Cards you've had. Nothing is kept unless
  // the person taps it. The page stays at Your cards rather than where the
  // closed Settings were.
  const remove = (cardId: string) => {
    const held = wallet.cards.find((c) => c.id === cardId)
    if (!held) return
    const name = shortName(cardId)
    const before = wallet.past_cards ?? []
    const undo = (kept: boolean) => () => {
      void (
        kept
          ? apply(historyOp(before.map(pastCardOpInput)))
          : Promise.resolve(true)
      )
        .then((reset) =>
          reset ? apply(restoreOp(catalog, held, localToday()), cardId) : false,
        )
        .then((back) => {
          if (back)
            setMessage({
              text: `${name} is back in your wallet.`,
              error: false,
            })
        })
    }
    const ops = removalOps(catalog, wallet, cardId, localToday())
    const { keep } = ops
    void apply(ops.remove, cardId).then((ok) => {
      if (!ok) return
      setMessage({
        text: `Removed ${name}.`,
        error: false,
        undo: undo(false),
        ...(keep === null
          ? {}
          : {
              other: {
                label: "Keep it under Cards you've had",
                run: () => {
                  void apply(keep).then((done) => {
                    if (done)
                      setMessage({
                        text: `Kept ${name} under Cards you've had.`,
                        error: false,
                        undo: undo(true),
                      })
                  })
                },
              },
            }),
      })
      // Remove card went with its Settings, so Undo takes the focus.
      requestAnimationFrame(() => {
        const line = document.querySelector('.message-line')
        line?.scrollIntoView({ block: 'center' })
        line?.querySelector('button')?.focus({ preventScroll: true })
      })
    })
  }

  return (
    <div class="panels wallet-grid">
      {syncTop}
      {askAdd}
      <PhoneHint wallet={wallet} place="top" />
      <WalletOverview wallet={wallet} />
      <div class="wallet-main">
        <ThisQuarter wallet={wallet} onOpenCard={openCardSettings} />
        <section class="panel" aria-labelledby="your-cards-title">
          <h3 id="your-cards-title">Your cards</h3>
          <fieldset class="lock" disabled={locked}>
            <CardList
              wallet={wallet}
              open={openCard}
              setOpen={(cardId) => {
                setFocus(null)
                setOpenCard(cardId)
              }}
              focus={focus}
              asked={keepAsked}
              onAsk={askKeep}
              save={(op) => perform(op).then((r) => (r.ok ? null : r.error))}
              onRemove={remove}
            />
            <button type="button" class="add-card" onClick={openGrid}>
              Add a card
            </button>
          </fieldset>
          {messageLine}
          <p class="wallet-links">
            {rank === null ? (
              <a href="/rate" data-count="wallet-rate">
                See your earnrate score
              </a>
            ) : (
              <span class="wallet-rank-row">
                <a href="/rate" data-count="wallet-rate" class="wallet-rank">
                  {rank === undefined ? (
                    <span class="wallet-rank-wait" aria-hidden="true" />
                  ) : (
                    <ScoreBadge rank={rank} size="small" />
                  )}
                  <span>See your earnrate score</span>
                </a>
              </span>
            )}
            <a href="#spending">Would another card help?</a>
            <a href="/statement" data-count="statement-check">
              Check a statement
            </a>
          </p>
          <PhoneHint wallet={wallet} place="bottom" />
        </section>
        <Memberships wallet={wallet} onChange={apply} locked={locked} />
        <PointValues wallet={wallet} onChange={apply} locked={locked} />
        <CardHistory
          wallet={wallet}
          onChange={apply}
          locked={locked}
          opened={historyOpened}
        />
        {connect}
        <Transfer
          wallet={wallet}
          synced={synced}
          locked={locked}
          onImport={importFile}
          onDelete={onDelete}
        />
      </div>
    </div>
  )
}

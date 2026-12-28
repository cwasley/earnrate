import { endedText } from '../../src/engine/account-terms.ts'
import { useEffect, useRef, useState } from 'preact/hooks'
import { catalog } from 'virtual:catalog'
import {
  creditChoices,
  creditStates,
  nightStates,
  type CreditChoice,
} from '../../src/engine/credits.ts'
import { activationGroup } from '../../src/engine/evaluate.ts'
import {
  activationLabel,
  anniversaryLabel,
  RENEWAL_DATE,
  creditDetailText,
  nightDetailText,
  offerLine,
  opensOn,
  pickedCount,
  pickLegend,
} from '../../src/engine/held-text.ts'
import { pickPeriod } from '../../src/engine/link-codes.ts'
import { milestoneSummaries } from '../../src/engine/milestones.ts'
import {
  NEXT_QUARTER,
  picksNext,
  picksNow,
  SAME_PICKS,
  THIS_QUARTER,
  type PicksStart,
} from '../../src/engine/next-picks.ts'
import { localToday, periodKey } from '../../src/engine/periods.ts'
import { anniversaryOf, type Spending } from '../../src/engine/renewal.ts'
import { optionName, pickName } from '../../src/engine/rule-text.ts'
import { cardInfo, type CardChoiceInfo } from '../../src/engine/setup.ts'
import {
  capitalize,
  choiceName,
  pickCalled,
  CREDIT_THIS_PERIOD,
  FREE_NIGHT_NAME,
} from '../../src/engine/text.ts'
import { currencyValuation } from '../../src/engine/valuation.ts'
import {
  MAX_NIGHT_VALUE,
  type CardInput,
} from '../../src/engine/wallet-change.ts'
import type { Card } from '../../src/schema/card.ts'
import type { Wallet, WalletCard } from '../../src/schema/wallet.ts'
import {
  changedMarks,
  heldMarks,
  settledMarks,
} from '../../src/engine/credit-marks.ts'
import { CreditPicks } from './CreditPicks.tsx'
import { enrollAsk, usedSoFarShown } from './credit-enroll.ts'
import { clearedStarts, noteCleared } from './cleared-picks.ts'
import { openedChange, spentChange, trackingChange } from './bonus-change.ts'
import { draftShown, type Draft } from './draft.ts'
import { MONTH_NAMES } from './month-pick.ts'
import { cards, issuerName } from './format.ts'
import { CheaperCards } from './CheaperCards.tsx'
import { dayTurned, useToday } from './today.ts'
import {
  CHEAPER_ASK,
  CHEAPER_TITLE,
  COMPARE_CHEAPER,
} from '../../src/engine/cheaper-cards.ts'

// A field's local value, which gives way to the saved one whenever that
// changes. `key` stands for the saved value when it isn't a primitive.
function useDraft<T>(saved: T, key: unknown = saved): [T, (next: T) => void] {
  const [draft, setDraft] = useState<Draft<T>>(null)
  return [
    draftShown(draft, saved, key),
    (next) => {
      setDraft({ value: next, over: key })
    },
  ]
}

export const hasFee = (held: WalletCard) =>
  (cards.get(held.id)?.annual_fee ?? 0) > 0

// Days in each month; February keeps the 29th, which falls on the 28th in
// other years.
const DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
const two = (n: number) => String(n).padStart(2, '0')

// The account anniversary as a month and a day, saved once both are set.
function Anniversary({
  hint,
  value,
  onSave,
}: {
  hint: string
  value: string | null // MM-DD
  onSave: (mmdd: string) => void
}) {
  const [{ month, day }, setPicked] = useDraft(
    {
      month: Number(value?.slice(0, 2) ?? 0),
      day: Number(value?.slice(3, 5) ?? 0),
    },
    value,
  )
  const set = (m: number, d: number) => {
    const fits = m > 0 ? Math.min(d, DAYS[m - 1] ?? 31) : d
    setPicked({ month: m, day: fits })
    if (m > 0 && fits > 0) onSave(`${two(m)}-${two(fits)}`)
  }
  return (
    <fieldset class="anniversary">
      <legend>{RENEWAL_DATE}</legend>
      <p class="muted small">{hint}.</p>
      <div class="anniversary-row">
        <select
          aria-label="Month"
          value={String(month)}
          onChange={(e) => set(Number(e.currentTarget.value), day)}
        >
          <option value="0">Month</option>
          {MONTH_NAMES.map((name, i) => (
            <option value={String(i + 1)} key={name}>
              {name}
            </option>
          ))}
        </select>
        <select
          aria-label="Day"
          value={String(day)}
          onChange={(e) => set(month, Number(e.currentTarget.value))}
        >
          <option value="0">Day</option>
          {Array.from({ length: month > 0 ? (DAYS[month - 1] ?? 31) : 31 }).map(
            (_, i) => (
              <option value={String(i + 1)} key={i}>
                {i + 1}
              </option>
            ),
          )}
        </select>
      </div>
    </fieldset>
  )
}

// A number field that saves when the visitor leaves it or presses Enter. One
// for a period (`period`, by day) goes empty when the next begins: its total
// was for the last one.
function SavedNumber({
  label,
  value,
  placeholder,
  min,
  max,
  period,
  onSave,
}: {
  label: string
  value: string
  placeholder?: string
  min?: string
  max?: string
  period?: (day: string) => string | null
  onSave: (text: string) => Promise<string | null> | null
}) {
  const [draft, setDraft] = useState<Draft<string>>(null)
  const key = () => `${period?.(localToday()) ?? ''} ${value}`
  const shown = () => draftShown(draft, value, key())
  const commit = () => {
    const text = shown()
    dayTurned()
    if (text === value) return
    // Refused: back to what's saved, unless something newer is typed.
    void onSave(text)?.then((refused) => {
      if (refused !== null) setDraft((d) => (d?.value === text ? null : d))
    })
  }
  return (
    <label class="field">
      {label}
      <input
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        placeholder={placeholder}
        value={shown()}
        onInput={(e) => setDraft({ value: e.currentTarget.value, over: key() })}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
        }}
      />
    </label>
  )
}

// Credits a to-do row opened Settings for: their tiles, or with `used`, the
// "Used so far" box under Credit details.
export type CreditFocus = { ids: string[]; used: boolean }
// Or 'next': next quarter's picks.
export type SettingsFocus = CreditFocus | 'next'

const Starts = ({ start }: { start: PicksStart }) => (
  <p class="picks-start" data-late={start.late ? '' : undefined}>
    {start.text}
  </p>
)

// One choice's options as chips, up to as many as the card takes.
function PickChips({
  card,
  choice,
  legend,
  chosen,
  start,
  onPick,
}: {
  card: Card
  choice: CardChoiceInfo
  legend: string
  chosen: string[]
  start: PicksStart | undefined
  onPick: (ids: string[]) => void
}) {
  const one = choice.pick === 1
  const listedOptions = choice.options.filter(
    (o) =>
      pickName(catalog, card, choice.id, o) !==
      optionName(catalog, card, choice.id, o),
  )
  return (
    <fieldset class="picks">
      <legend>
        {legend}
        <span class="muted"> · {pickedCount(chosen.length, choice.pick)}</span>
      </legend>
      {start === undefined ? null : <Starts start={start} />}
      <div
        class="chips"
        role={one ? 'radiogroup' : 'group'}
        aria-label={pickCalled(choiceName(choice.id), 2)}
      >
        {choice.options.map((option) => {
          const on = chosen.includes(option)
          return (
            <button
              type="button"
              class="chip"
              key={option}
              role={one ? 'radio' : undefined}
              aria-checked={one ? on : undefined}
              aria-pressed={one ? undefined : on}
              disabled={!one && !on && chosen.length >= choice.pick}
              onClick={() => {
                if (one && on) return
                onPick(
                  one
                    ? [option]
                    : on
                      ? chosen.filter((o) => o !== option)
                      : [...chosen, option],
                )
              }}
            >
              {capitalize(pickName(catalog, card, choice.id, option))}
            </button>
          )
        })}
      </div>
      {listedOptions.map((option) => (
        <details class="pick-info" key={option}>
          <summary>
            Which stores are {pickName(catalog, card, choice.id, option)}?
          </summary>
          <p class="muted small">
            {capitalize(optionName(catalog, card, choice.id, option))}.
          </p>
        </details>
      ))}
    </fieldset>
  )
}

// A card's Settings. Every control saves as it changes, through the same
// wallet change My wallet makes everywhere (and sync, when it's on).
export function CardSettings({
  wallet,
  held,
  asked,
  onAsk,
  focus: focusOn,
  save,
  onRemove,
  onClose,
  spending,
}: {
  wallet: Wallet
  held: WalletCard
  asked: boolean // "Cheaper cards in its place" is showing its answer
  focus: SettingsFocus | null
  onAsk: () => void
  // The change, or why it was refused.
  save: (input: Omit<CardInput, 'id'>) => Promise<string | null>
  onRemove: () => void
  onClose: () => void
  spending: () => Spending
}) {
  const focus = focusOn === 'next' ? null : focusOn
  const card = cards.get(held.id)
  const today = useToday()
  const info = card ? cardInfo(catalog, card, wallet, today) : null
  const [error, setError] = useState<string | null>(null)
  const [tracking, setTracking] = useDraft(held.bonus !== undefined)
  // One opening date serves the welcome bonus and any first-year rate.
  const [opened, setOpened] = useDraft(held.opened ?? held.bonus?.opened ?? '')
  // Spending typed before there's a date to save the bonus with.
  const [unsaved, setUnsaved] = useState('')
  const [ahead, setAhead] = useState(focusOn === 'next')
  const editor = useRef<HTMLDivElement>(null)
  const sameTapped = useRef(false)
  // "Same as this quarter" goes once it's tapped: on to the chips it set.
  useEffect(() => {
    if (!sameTapped.current || editor.current?.querySelector('.picks-same'))
      return
    sameTapped.current = false
    editor.current
      ?.querySelector<HTMLElement>(
        '.chip[aria-pressed="true"], .chip[aria-checked="true"]',
      )
      ?.focus()
  })
  if (!info || !card) return null
  const anniversary = held.anniversary ?? null
  const milestones = milestoneSummaries(card, held, today)
  const trackedSpend = milestones.find((m) => m.tracked)
  const credits = creditStates(catalog, card, held, today)
  const ended = endedText(catalog, card, held, today)
  const nights = nightStates(catalog, wallet.valuations, card, held)
  const choices = creditChoices(catalog, card, held, today, wallet.valuations)
  const next = picksNext(catalog, card, held, today, issuerName(info.issuer))
  const shown = ahead && next !== null ? next : picksNow(card, held, today)

  const change = async (
    input: Omit<CardInput, 'id'>,
  ): Promise<string | null> => {
    dayTurned()
    // Drawn on another day: "this quarter" may be another one now.
    if (
      (input.picks ?? input.nextPicks) &&
      pickPeriod(card, today) !== pickPeriod(card, localToday())
    )
      return null
    const refused = await save(input)
    if (refused !== null) sameTapped.current = false
    setError(refused)
    return refused
  }
  const spent = held.bonus ? String(held.bonus.spent) : unsaved
  const changeIf = (input: Omit<CardInput, 'id'> | null) =>
    input ? change(input) : null
  const saveTracking = (on: boolean) => {
    setTracking(on)
    void changeIf(trackingChange(held, on, opened, unsaved))
  }
  const saveOpened = (date: string) => {
    setOpened(date)
    void changeIf(
      openedChange(held, date, {
        tracking,
        introRates: info.introRates.length > 0,
        unsaved,
      }),
    )
  }
  const saveSpent = (text: string) => {
    setUnsaved(text)
    return changeIf(spentChange(held, opened, text))
  }

  const offer = offerLine(catalog, card, today, opened, held.bonus)
  const offered = Boolean(card.welcome_offer || held.bonus || offer)
  const fee = hasFee(held)
  const anniversaryText = anniversaryLabel(info.needsAnniversary, fee)

  return (
    <div class="editor" ref={editor}>
      {error ? <p class="callout">{error}</p> : null}
      {next === null ? null : (
        <div
          class="segments picks-when"
          role="radiogroup"
          aria-label="Which quarter"
        >
          {[THIS_QUARTER, NEXT_QUARTER].map((label) => (
            <label key={label}>
              <input
                type="radio"
                name={`${held.id}-picks-when`}
                checked={ahead === (label === NEXT_QUARTER)}
                onChange={() => setAhead(label === NEXT_QUARTER)}
              />
              {label}
            </label>
          ))}
        </div>
      )}
      {shown === next && next.ask !== null ? (
        <p class="muted small picks-ask">{next.ask}</p>
      ) : null}
      {shown === next && next.same !== null ? (
        <div class="row-buttons picks-same">
          <button
            type="button"
            onClick={() => {
              sameTapped.current = true
              void change({
                nextPicks: next.same ?? {},
                ...clearedStarts(held.id, localToday()),
              })
            }}
          >
            {SAME_PICKS}
          </button>
        </div>
      ) : null}
      {shown.starts === null ? null : <Starts start={shown.starts} />}
      {info.choices
        .filter((c) => shown !== next || c.period !== 'until_changed')
        .map((choice) => (
          <PickChips
            key={`${choice.id}-${String(shown === next)}`}
            card={card}
            choice={choice}
            legend={pickLegend(
              catalog,
              card,
              wallet,
              choice,
              shown === next ? next.quarterStart : today,
              next === null,
            )}
            chosen={shown.picks[choice.id] ?? []}
            start={shown.startsBy[choice.id]}
            onPick={(ids) => {
              const picks = { [choice.id]: ids }
              const from = shown.from[choice.id]
              const starts = clearedStarts(held.id, localToday())
              void change(
                shown === next
                  ? { nextPicks: picks, ...starts }
                  : { picks, ...starts },
              ).then((refused) => {
                if (refused === null && ids.length === 0 && from !== undefined)
                  noteCleared(held.id, choice.id, from)
              })
            }}
          />
        ))}
      {info.activation.length > 0 ? (
        <fieldset>
          <legend>
            Bonuses you've activated with {issuerName(info.issuer)}
          </legend>
          {info.activation
            .filter(
              (rule, i) =>
                info.activation.findIndex((r) =>
                  activationGroup(card, r).includes(rule),
                ) === i,
            )
            .map((rule) => {
              const group = activationGroup(card, rule)
              const on = group.some((r) => held.activated.includes(r))
              // Next quarter's bonus waits until the issuer opens it.
              const opens = on
                ? undefined
                : group
                    .map((r) => info.activationOpens[r])
                    .find((d) => d !== undefined)
              return (
                <label class="check" key={rule}>
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={opens !== undefined}
                    onChange={(e) => {
                      void change({
                        activated: e.currentTarget.checked
                          ? [...held.activated, rule]
                          : held.activated.filter((r) => !group.includes(r)),
                      })
                    }}
                  />
                  <span>
                    {activationLabel(catalog, card, rule)}
                    {opens === undefined ? null : (
                      <span class="muted"> · opens {opensOn(opens)}</span>
                    )}
                  </span>
                </label>
              )
            })}
        </fieldset>
      ) : null}
      {choices.length > 0 ? (
        <div class="settings-credits">
          <h4>Credits you use</h4>
          {focus?.used === false ? (
            <EnrollAsk cardId={held.id} choices={choices} ids={focus.ids} />
          ) : null}
          <CreditPicks
            cards={[{ cardId: held.id, choices }]}
            focus={focus?.used === false ? focus.ids : []}
            onSet={(_, tap) => {
              const marks = settledMarks(
                card,
                held,
                changedMarks(heldMarks(card, held), tap),
              )
              void change({
                enrolled: marks.used,
                skippedCredits: marks.skipped,
              })
            }}
          />
          <details class="how credit-details" open={focus?.used === true}>
            <summary>Credit details</summary>
            {credits.map((c) => (
              <div
                class="credit-detail"
                key={c.credit.id}
                data-credit={c.credit.id}
              >
                <p>
                  <strong>{capitalize(c.name)}</strong>
                </p>
                <p class="muted small">{creditDetailText(c)}</p>
                {usedSoFarShown(c) ? (
                  <SavedNumber
                    label={`Used so far ${CREDIT_THIS_PERIOD[c.period]}`}
                    value={c.used > 0 ? String(c.used) : ''}
                    placeholder="0"
                    min="0"
                    max={String(c.periodAmount)}
                    period={(day) => periodKey(c.period, day, anniversary)}
                    onSave={(text) =>
                      change({
                        creditUsed: {
                          [c.credit.id]: Math.max(0, Number(text) || 0),
                        },
                      })
                    }
                  />
                ) : null}
              </div>
            ))}
            {nights.map((n) => (
              <div
                class="credit-detail"
                key={n.night.id}
                data-credit={n.night.id}
              >
                <p>
                  <strong>{capitalize(FREE_NIGHT_NAME)}</strong>
                </p>
                <p class="muted small">
                  {nightDetailText(
                    catalog,
                    card,
                    n,
                    currencyValuation(catalog, wallet, card.currency)
                      .centsPerUnit,
                  )}
                </p>
                <SavedNumber
                  label={`Worth to you${n.value === null ? '' : ' (optional)'}, in dollars`}
                  value={n.own === null ? '' : String(n.own)}
                  placeholder={
                    n.value === null ? '' : String(Math.round(n.value))
                  }
                  min="1"
                  max={String(MAX_NIGHT_VALUE)}
                  onSave={(text) => {
                    const t = text.trim()
                    return change({
                      nightValues: {
                        [n.night.id]:
                          t === '' ? null : Number(t.replace(/[$,]/g, '')),
                      },
                    })
                  }}
                />
              </div>
            ))}
          </details>
        </div>
      ) : null}
      {ended === null ? null : <p class="muted small">{ended}</p>}
      {info.needsAnniversary || fee ? (
        <Anniversary
          hint={anniversaryText}
          value={anniversaryOf(held)}
          onSave={(anniversary) => void change({ anniversary })}
        />
      ) : null}
      {info.introRates.length > 0 ? (
        <fieldset>
          <legend>First-year rate</legend>
          <ul class="muted small">
            {info.introRates.map((i) => (
              <li key={i.id}>{capitalize(i.text)}.</li>
            ))}
          </ul>
          <label class="field">
            Account opened (leave blank if it's been more than a year)
            <input
              type="date"
              value={opened}
              max={today}
              onChange={(e) => saveOpened(e.currentTarget.value)}
            />
          </label>
        </fieldset>
      ) : null}
      {fee ? (
        <fieldset class="keep" data-keep={held.id}>
          <legend>{CHEAPER_TITLE}</legend>
          {asked ? (
            <CheaperCards
              wallet={wallet}
              cardId={held.id}
              spending={spending}
            />
          ) : (
            <>
              <p class="muted small">{CHEAPER_ASK}</p>
              <div class="row-buttons">
                <button type="button" onClick={onAsk}>
                  {COMPARE_CHEAPER}
                </button>
              </div>
            </>
          )}
        </fieldset>
      ) : null}
      {offered || milestones.length > 0 ? (
        <details class="how more-settings" open={tracking}>
          <summary>{offered ? 'Welcome bonus' : 'More'}</summary>
          {offered ? (
            <fieldset>
              <legend>Welcome bonus</legend>
              {offer ? <p class="muted small">{offer}</p> : null}
              <label class="check">
                <input
                  type="checkbox"
                  checked={tracking}
                  onChange={(e) => saveTracking(e.currentTarget.checked)}
                />
                I'm working on this card's welcome bonus
              </label>
              {tracking ? (
                <>
                  {info.introRates.length === 0 ? (
                    <label class="field">
                      Account opened
                      <input
                        type="date"
                        value={opened}
                        max={today}
                        onChange={(e) => saveOpened(e.currentTarget.value)}
                      />
                    </label>
                  ) : null}
                  <SavedNumber
                    label="Spent toward it so far"
                    value={spent}
                    placeholder="0"
                    min="0"
                    onSave={saveSpent}
                  />
                </>
              ) : null}
            </fieldset>
          ) : null}
          {milestones.length > 0 ? (
            <fieldset>
              <legend>Spend bonus</legend>
              <ul class="muted small">
                {info.milestones.map((m) => (
                  <li key={m.id}>{m.text}</li>
                ))}
              </ul>
              <SavedNumber
                label="Spent on this card so far this year"
                value={trackedSpend ? String(trackedSpend.spent) : ''}
                placeholder="Not tracked"
                min="0"
                period={(day) =>
                  milestones
                    .map((m) => periodKey(m.period, day, anniversary))
                    .join(' ')
                }
                onSave={(text) => {
                  if (text === '') return null
                  // Every purchase counts toward every milestone, so one
                  // total sets them all.
                  const dollars = Math.max(0, Number(text) || 0)
                  return change({
                    milestoneSpent: Object.fromEntries(
                      milestones.map((m) => [m.id, dollars]),
                    ),
                  })
                }}
              />
            </fieldset>
          ) : null}
        </details>
      ) : null}
      <div class="row-buttons">
        <button type="button" onClick={onClose}>
          Close
        </button>
        <a class="row-link" href={`/cards/${held.id}`}>
          See card details
        </a>
        <button type="button" class="link danger-link" onClick={onRemove}>
          Remove card
        </button>
      </div>
    </div>
  )
}

function EnrollAsk({
  cardId,
  choices,
  ids,
}: {
  cardId: string
  choices: CreditChoice[]
  ids: readonly string[]
}) {
  const ask = enrollAsk(catalog, cardId, choices, ids)
  return ask === null ? null : <p class="credit-enroll-line">{ask}</p>
}

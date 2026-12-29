import { Fragment, type ComponentChildren } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { catalog } from 'virtual:catalog'
import { rateEnd } from '../../src/engine/named-companies.ts'
import { cardChecked, checkedLine } from '../../src/engine/checked.ts'
import {
  exploreCards,
  membersOnlyLines,
  shownCategoryNote,
  topOf,
  type CreditPick,
  type Exploration,
  type ExploreEntry,
} from '../../src/engine/explore.ts'
import { afterIrsFee } from '../../src/engine/irs-fee.ts'
import { localToday } from '../../src/engine/periods.ts'
import { siteCreditLines } from '../../src/engine/travel-sites.ts'
import { walletProblems } from '../../src/data/integrity.ts'
import type { MerchantResolution } from '../../src/engine/types.ts'
import type { Wallet, WalletCard } from '../../src/schema/wallet.ts'
import { askWallet, Assumes, SiteOnly, WalletAnswer } from './WalletAnswer.tsx'
import {
  resolvePlace,
  withCallerCategory,
} from '../../src/merchants/resolve.ts'
import { askedPurchase } from './typed-amount.ts'
import { ABROAD, noteOnly } from '../../src/engine/recommend.ts'
import {
  capitalize,
  CATEGORY_CARDS_LEAD,
  categoryCards,
  categoryTitleMid,
  creditGroupTitle,
  CREDIT_PERIODS,
  dollarsAndCents,
  setUpFirst,
  shortCardName,
  hostname,
  leftOutLines,
  money,
  NONE_EARN,
  shortDate,
} from '../../src/engine/text.ts'
import {
  cards,
  feeLabel,
  issuerName,
  membershipUpgrade,
  requirementLines,
  returnCostMark,
  returnText,
  rowWarning,
  shortName,
} from './format.ts'
import { ABROAD_NOTE } from './AbroadToggle.tsx'
import { PayingHints, payingNote } from './PayingWith.tsx'
import type { PaymentMethod } from '../../src/schema/card.ts'
import type { Purchase } from './ThisPurchase.tsx'
import { CardArt } from './CardArt.tsx'
import { CardLink, CardText, MEMBER_CARDS } from './CardLink.tsx'
import { useToday } from './today.ts'
import { track } from './track.ts'
import { SearchInput } from './SearchInput.tsx'
import { Suggestions } from './Suggestions.tsx'
import { searchNames, storeSearchPills } from './suggest.ts'
import { debouncer } from './debounce.ts'
import { PlaceKinds, tapKindNotice } from './PlaceKinds.tsx'
import { kindCategory } from './place-kinds.ts'
import { engineOptions, type Saved, type Settings } from './settings.ts'
import {
  EVERYDAY_PURCHASES,
  quickPickText,
} from '../../src/engine/cheat-sheet.ts'
import { Protections } from './Protections.tsx'
import {
  answerPage,
  answeredAbroad,
  answerReason,
  foldedAssumptions,
  underHeading,
  type AnswerPage,
} from './answer-page.ts'

// A chip reads as the cheat sheet's row, but searches what the resolver
// knows: "Flights & travel" searches "Flights".
const QUICK = EVERYDAY_PURCHASES.map((item) => ({
  search: quickPickText(item),
  label: item.search === undefined ? quickPickText(item) : item.label,
}))

// The link to every store's page sits fourth, where a phone still shows it.
const EVERY_AT = 3
const EVERY_CHIP = (
  <a class="chip" href="/best/">
    Everywhere
  </a>
)

const TOP = 8
// Below this width the search, chips and filters fill the first screen, so
// a search the visitor runs scrolls its answer up to the top.
const SMALL = '(max-width: 639px)'
// The ranking shown before anyone asks, so the first screen has an answer.
const EXAMPLE = QUICK[0]?.search ?? 'Groceries'
const EXAMPLE_ROWS = 3

export const SUGGESTIONS = searchNames(catalog)
const NAMES = new Set(SUGGESTIONS.map((s) => s.toLowerCase()))
// A name typed out in full is answered once typing pauses this long.
const TYPED_PAUSE = 400

function explore(
  merchant: string,
  amount: number | null,
  abroad: boolean,
  payment: PaymentMethod | null,
  settings: Settings,
  saved: Saved,
  kind: string | null = null,
): Exploration {
  return exploreCards(
    catalog,
    {
      merchant,
      category: null,
      amount,
      channel: null,
      date: localToday(),
      country: abroad ? ABROAD : 'US',
      payment,
    },
    // A kind of travel counts each card's own travel site; the engine
    // leaves purchases abroad and named brands booked direct.
    { ...engineOptions(settings, saved), travelSites: true },
    kind === null
      ? undefined
      : withCallerCategory(
          resolvePlace(catalog, merchant, null),
          kindCategory(kind),
          catalog,
        ),
  )
}

function title(m: MerchantResolution): string {
  if (m.source === 'category') return categoryTitleMid(catalog, m)
  return m.source === 'none' ? `“${m.input}”` : m.resolvedName
}

// A card the visitor holds says so in data-*, never a class: Cloudflare's
// analytics reports the element path behind its speed figures.
function CardRow({
  entry,
  left,
  country,
  rank,
  held,
  notes = [],
}: {
  entry: ExploreEntry
  // The same, less the IRS fee on a federal tax: the figures shown.
  left: ExploreEntry
  country: string
  rank: number
  held: WalletCard | null
  // The travel-site lines that go with the top card: booked direct, or
  // through a site instead.
  notes?: string[]
}) {
  const card = cards.get(entry.cardId)
  const reason = card ? answerReason(catalog, card, entry, localToday()) : null
  const upgrade = membershipUpgrade(left.withMembership)
  const siteCredit =
    card && entry.through
      ? siteCreditLines(
          catalog,
          card,
          held,
          shortCardName(card.name),
          entry.through.merchantId,
          localToday(),
          country,
        )
      : null
  return (
    <li class="result" data-held={held ? '' : undefined}>
      <div class="result-top">
        <span class="rank">{rank}</span>
        <CardArt id={entry.cardId} />
        <div class="result-name card-tap">
          <strong>
            <CardLink id={entry.cardId} />
            {held ? <span data-yours="">Yours</span> : null}
          </strong>
          <span class="muted">
            {issuerName(entry.issuer)} ·{' '}
            {feeLabel(entry.cardId, {
              membership: entry.needsMembership !== null,
            })}
          </span>
        </div>
        <span class="rate" data-cost={returnCostMark(left.effectiveReturnPct)}>
          {returnText(left.effectiveReturnPct)}
          {left.earned === null ? null : (
            <small class="first-year">
              {dollarsAndCents(Math.abs(left.earned))}
            </small>
          )}
        </span>
      </div>
      {reason ? <p class="muted small">{reason}</p> : null}
      {(() => {
        // A rotating or promotional rate says when it ends, as the static
        // pages do.
        const ends = rateEnd(card, entry.matchedRule)
        const lines = requirementLines(
          entry.cardId,
          entry.requirements,
          ends === null ? null : shortDate(ends),
        )
        return lines.length > 0 ? (
          <ul class="needs">
            {lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        ) : null
      })()}
      {entry.reminder ? <SiteOnly text={entry.reminder} /> : null}
      {notes.map((n) => (
        <p class="muted small" key={n}>
          {n}
        </p>
      ))}
      {upgrade ? <p class="muted small">{upgrade}</p> : null}
      {entry.warnings.map((w) => (
        <p class="warn" key={w}>
          {rowWarning(w, entry.effectiveReturnPct)}
        </p>
      ))}
      <details>
        <summary>Why</summary>
        {entry.reasoning
          .filter((r) => r !== entry.reminder)
          .map((r) => (
            <p key={r}>{r}</p>
          ))}
        {siteCredit ? <p>{siteCredit.note}</p> : null}
        {entry.evidence ? (
          <blockquote>
            “{entry.evidence.quote}”{' '}
            <a href={entry.evidence.url} rel="noopener" target="_blank">
              {hostname(entry.evidence.url)}
            </a>
          </blockquote>
        ) : null}
        {card ? (
          <p class="muted">
            {checkedLine(cardChecked(card, catalog), issuerName(card.issuer))}.
            Wrong rate? <a href="/support">Tell us</a>.
          </p>
        ) : null}
      </details>
    </li>
  )
}

// A card with a statement credit at the store: dollars, never a percent.
function CreditRow({ pick }: { pick: CreditPick }) {
  return (
    <li class="result credit-pick">
      <div class="result-top">
        <CardArt id={pick.cardId} width={44} />
        <div class="result-name card-tap">
          <strong>
            <CardLink id={pick.cardId} />
          </strong>
          <span class="muted">
            {issuerName(pick.issuer)} ·{' '}
            {feeLabel(pick.cardId, { membership: false })}
          </span>
        </div>
        <span class="rate">
          {money(pick.amount)}{' '}
          <small>{pick.called ?? (pick.checkout ? 'off' : 'back')}</small>
        </span>
      </div>
      <p>
        {capitalize(CREDIT_PERIODS[pick.period])}
        {pick.terms}
        {pick.anyCard
          ? `, spent with any ${pick.anyCard} card`
          : `, then ${pick.earn}`}
        .
        {pick.enroll ? (
          <strong class="credit-enroll">
            {' '}
            {capitalize(setUpFirst(pick.setup))}.
          </strong>
        ) : null}
      </p>
      <details>
        <summary>Terms</summary>
        {pick.note ? <p>{pick.note}</p> : null}
        {pick.evidence ? (
          <blockquote>
            “{pick.evidence.quote}”{' '}
            <a href={pick.evidence.url} rel="noopener" target="_blank">
              {hostname(pick.evidence.url)}
            </a>
          </blockquote>
        ) : null}
      </details>
    </li>
  )
}

function Excluded({ r }: { r: Exploration }) {
  return (
    <>
      {leftOutLines(r.excluded).map((line) => (
        <p class="callout" key={line}>
          {line}
        </p>
      ))}
    </>
  )
}

function Example({
  result,
  onOpen,
}: {
  result: Exploration
  onOpen: () => void
}) {
  return (
    <section class="example" aria-labelledby="example-title">
      <h3 id="example-title">
        For example, {title(result.merchant).toLowerCase()}
        <span class="muted"> ·{'\u00a0'}top 3 personal cards</span>
      </h3>
      <ol class="example-list">
        {result.ranked.slice(0, EXAMPLE_ROWS).map((e) => (
          <li key={e.cardId}>
            <CardArt id={e.cardId} width={44} />
            <span class="example-name card-tap">
              <strong>
                <CardLink id={e.cardId} />
              </strong>
              <span class="muted">{feeLabel(e.cardId)}</span>
            </span>
            <span class="rate" data-cost={returnCostMark(e.effectiveReturnPct)}>
              {returnText(e.effectiveReturnPct)}
            </span>
          </li>
        ))}
      </ol>
      <button type="button" class="more" onClick={onOpen}>
        Rank all {result.ranked.length} personal cards
      </button>
    </section>
  )
}

export type Scope = 'yours' | 'every'

const SCOPES: { scope: Scope; label: string }[] = [
  { scope: 'every', label: 'Every card' },
  { scope: 'yours', label: 'Your cards' },
]

// Which cards an answer ranks. The choice is the visitor's, so it lives in
// the checked input, never a class.
function ScopeSwitch({
  scope,
  onScope,
}: {
  scope: Scope
  onScope: (scope: Scope) => void
}) {
  return (
    <div class="segments scope" role="radiogroup" aria-label="Which cards">
      {SCOPES.map((s) => (
        <label key={s.scope}>
          <input
            type="radio"
            name="best-scope"
            checked={scope === s.scope}
            onChange={() => onScope(s.scope)}
          />
          {s.label}
        </label>
      ))}
    </div>
  )
}

function NextSteps({
  addCards,
  onAdd,
  page,
}: {
  addCards: boolean
  onAdd: () => void
  page: AnswerPage | null
}) {
  return (
    <div class="next-steps">
      {addCards ? (
        <p>
          Have some of these?{' '}
          <button
            type="button"
            class="link"
            onClick={() => {
              track('cta-save-cards')
              onAdd()
            }}
          >
            Add my cards
          </button>{' '}
          to rank just yours. They stay in this browser.
        </p>
      ) : null}
      {page ? (
        <p>
          <a href={page.href}>{page.label}</a>
        </p>
      ) : (
        <p>
          You can ask this in Claude or ChatGPT too.{' '}
          <a href="#claude" data-count="cta-after-answer">
            Connect earnrate
          </a>
          .
        </p>
      )}
    </div>
  )
}

// Your cards before any are saved: a way to My wallet, in place of the search.
function StartWallet({ onStart }: { onStart: () => void }) {
  return (
    <section class="add-yours" aria-labelledby="add-yours-title">
      <h3 id="add-yours-title">Check with your own cards</h3>
      <p>Save them in My wallet, and this tab answers from them.</p>
      <div class="row-buttons">
        <a class="row-link primary" href="#wallet" onClick={onStart}>
          Start a wallet
        </a>
      </div>
    </section>
  )
}

export function BestFor({
  settings,
  saved,
  wallet,
  filters,
  purchase,
  onPurchase,
  query,
  onQuery,
  scope,
  onScope,
  onStartWallet,
  focus,
}: {
  settings: Settings
  saved: Saved
  wallet: Wallet | null
  filters: ComponentChildren
  purchase: Purchase
  onPurchase: (p: Purchase) => void
  query: string
  // `sent`: a chip, a suggestion or the search sent, not letters typed.
  onQuery: (q: string, sent: boolean) => void
  scope: Scope
  onScope: (scope: Scope) => void
  // Start a wallet from the answer to `query`, which the wallet's Done
  // comes back to.
  onStartWallet: (query: string) => void
  // A store page's "Check with your own cards" opened this answer.
  focus: boolean
}) {
  const [text, setText] = useState(query)
  const [all, setAll] = useState(false)
  // A kind of place picked for a store earnrate doesn't know, for this
  // search only.
  const [picked, setPicked] = useState<{ query: string; kind: string } | null>(
    null,
  )
  const kind = picked?.query === query ? picked.kind : null
  const { abroad, payment } = purchase
  const today = useToday()
  const yours = scope === 'yours'
  const hasCards = (wallet?.cards.length ?? 0) > 0
  // From the first card added under Your cards until Done.
  const adder = yours && !hasCards
  const problems = useMemo(
    () => (wallet ? walletProblems(wallet, catalog) : []),
    [wallet],
  )
  const asked = useMemo(() => askedPurchase(catalog, query), [query])
  const amount = asked.amount
  const empty = query.trim() === ''
  const result = useMemo(
    () =>
      yours || empty
        ? null
        : explore(
            asked.merchant,
            amount,
            abroad,
            payment,
            settings,
            saved,
            kind,
          ),
    [
      yours,
      empty,
      asked,
      amount,
      abroad,
      payment,
      settings,
      saved,
      kind,
      today,
    ],
  )
  const rec = useMemo(
    () =>
      !yours || adder || empty || !wallet || !hasCards || problems.length > 0
        ? null
        : askWallet(wallet, asked.merchant, amount, abroad, payment, kind),
    [
      yours,
      adder,
      empty,
      wallet,
      hasCards,
      problems,
      asked,
      amount,
      abroad,
      payment,
      kind,
      today,
    ],
  )
  const example = useMemo(
    () =>
      yours || !empty
        ? null
        : explore(EXAMPLE, null, false, null, settings, saved),
    [yours, empty, settings, saved],
  )
  useEffect(() => {
    if (!empty) track('search')
  }, [query])
  useEffect(() => {
    if (rec) track('wallet-which-card')
  }, [rec])
  useEffect(() => {
    if (focus) track('page-check')
  }, [])
  // Back, Forward or a link can change the search without the box. A search
  // this box ran leaves it alone: letters typed since then stay.
  const ran = useRef(query)
  useEffect(() => {
    if (query === ran.current) return
    ran.current = query
    setText(query)
  }, [query])
  const [typed] = useState(() => debouncer(TYPED_PAUSE))
  useEffect(() => () => typed.cancel(), [])

  // Counts the searches the visitor runs (not Back, Forward, a link or the
  // tab opening), so each one can bring its answer into view.
  const [shownCount, setShownCount] = useState(focus ? 1 : 0)
  const heading = useRef<HTMLHeadingElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (shownCount === 0 || !matchMedia(SMALL).matches) return
    // Closes the phone's keyboard, which would cover the answer.
    if (document.activeElement instanceof HTMLInputElement)
      document.activeElement.blur()
    heading.current?.scrollIntoView({ block: 'start' })
  }, [shownCount])

  const ask = (q: string, show = true) => {
    typed.cancel()
    ran.current = q
    setText(q)
    setAll(false)
    onQuery(q, show)
    if (show) setShownCount((n) => n + 1)
  }
  const suggested = useMemo(
    () => storeSearchPills(catalog, text, query, SUGGESTIONS, NAMES),
    [text, query],
  )

  const answer = result ?? rec
  const shown = result
    ? all
      ? result.ranked
      : result.ranked.slice(0, TOP)
    : []
  const categoryNote = result ? shownCategoryNote(catalog, result, shown) : null
  const notes = answer
    ? [
        ...(asked.problem === null ? [] : [asked.problem]),
        ...underHeading(catalog, answer),
      ]
    : []
  const placedAbroad = answer ? answeredAbroad(answer, abroad) : abroad
  const headingText = answer
    ? noteOnly(answer)
      ? capitalize(title(answer.merchant))
      : `${yours ? 'Best of your cards' : 'Best cards'} for ${title(answer.merchant)}`
    : ''
  // Where the cards' terms leave a gift card itself out, no kind of place
  // changes the answer.
  const settled =
    answer?.merchant.source === 'none' && rec?.noneSpendable === NONE_EARN
  const kinds =
    answer && !settled ? (
      <PlaceKinds
        merchant={answer.merchant}
        kind={kind}
        onKind={(k) => setPicked(k === null ? null : { query, kind: k })}
      />
    ) : null
  return (
    <div>
      <div class="panel store-search" ref={panel}>
        <ScopeSwitch scope={scope} onScope={onScope} />
        {adder ? (
          <StartWallet onStart={() => onStartWallet(query)} />
        ) : (
          <>
            <form
              class="ask"
              role="search"
              onSubmit={(e) => {
                e.preventDefault()
                ask(text)
              }}
            >
              <label class="visually-hidden" for="best-for">
                Store or category
              </label>
              <SearchInput
                id="best-for"
                type="search"
                placeholder="Costco, or Costco $80"
                autocomplete="off"
                enterkeyhint="search"
                value={text}
                onInput={(e) => {
                  const value = e.currentTarget.value
                  setText(value)
                  // A name typed out in full is answered in place, without
                  // closing the keyboard; a tapped suggestion moves to it.
                  typed.run(() => {
                    if (NAMES.has(value.toLowerCase())) ask(value, false)
                  })
                }}
                onClear={() => {
                  typed.cancel()
                  setText('')
                }}
              />
              <button type="submit">Go</button>
            </form>
            {suggested && suggested.length > 0 ? (
              <Suggestions names={suggested} onPick={(name) => ask(name)} />
            ) : suggested ? (
              text !== query ? (
                <p class="muted" role="status">
                  No store or category matches “{text.trim()}”.
                </p>
              ) : null
            ) : (
              <div class="chips" role="group" aria-label="Suggestions">
                {QUICK.map((q, i) => (
                  <Fragment key={q.search}>
                    {i === EVERY_AT ? EVERY_CHIP : null}
                    <button
                      type="button"
                      class={
                        q.search.toLowerCase() === query.toLowerCase()
                          ? 'chip on'
                          : 'chip'
                      }
                      onClick={() => ask(q.search)}
                    >
                      {q.label}
                    </button>
                  </Fragment>
                ))}
              </div>
            )}
            {filters}
          </>
        )}
      </div>
      {example ? (
        <Example
          result={example}
          onOpen={() => {
            track('example-search')
            ask(EXAMPLE)
          }}
        />
      ) : null}
      {yours && hasCards && problems.length > 0 ? (
        <p class="callout">
          The wallet saved in this browser has problems: {problems.join(' ')}{' '}
          Open My wallet to fix it.
        </p>
      ) : null}

      <div aria-live="polite">
        {answer ? (
          <section
            class="results"
            // A new question arrives; changing how you pay updates it in place.
            key={`${scope} ${query}`}
          >
            <h3 ref={heading}>
              {headingText}
              {amount !== null ? (
                <span class="muted">
                  {' '}
                  ·{'\u00a0'}
                  {money(amount)}
                </span>
              ) : null}
              {placedAbroad ? <span class="muted">{ABROAD_NOTE}</span> : null}
              {payment ? (
                <span class="muted">{payingNote(payment)}</span>
              ) : null}
            </h3>
            {notes.length > 0 ? (
              <p class="muted small">{notes.join(' ')}</p>
            ) : null}
            {rec && wallet ? (
              <WalletAnswer
                wallet={wallet}
                rec={rec}
                amount={amount}
                onPayment={(p) => onPurchase({ ...purchase, payment: p })}
                kinds={kinds}
              />
            ) : result ? (
              <>
                <Excluded r={result} />
                {categoryNote ? <p class="callout">{categoryNote}</p> : null}
                {categoryNote ? (
                  <NamedCards
                    ids={categoryCards(catalog, result.merchant.category)}
                  />
                ) : null}
                {result.warnings.map((w) => (
                  <p class="callout" key={w}>
                    {tapKindNotice(w, result.merchant)}
                  </p>
                ))}
                {kinds}
                {result.ranked.length === 0 && !noteOnly(result) ? (
                  <p class="callout">
                    No card matches your filters. Open the filters to widen
                    them.
                  </p>
                ) : null}
                <PayingHints
                  answer={result}
                  onPick={(p) => onPurchase({ ...purchase, payment: p })}
                />
                {result.credits.length > 0 ? (
                  <>
                    <h4 class="credit-group">
                      {creditGroupTitle(result.credits)}
                    </h4>
                    <ul class="result-list">
                      {result.credits.map((c) => (
                        <CreditRow pick={c} key={`${c.cardId} ${c.creditId}`} />
                      ))}
                    </ul>
                    <h4 class="credit-group">By rate</h4>
                  </>
                ) : null}
                <ol class="result-list">
                  {shown.map((e, i) => (
                    <CardRow
                      entry={e}
                      left={afterIrsFee(catalog, result.merchant, e, amount)}
                      country={abroad ? ABROAD : 'US'}
                      rank={i + 1}
                      held={
                        wallet?.cards.find((c) => c.id === e.cardId) ?? null
                      }
                      notes={i === 0 ? (result.notes ?? []) : []}
                      key={e.cardId}
                    />
                  ))}
                </ol>
                {result.ranked.length > shown.length ? (
                  <button
                    type="button"
                    class="more"
                    onClick={() => setAll(true)}
                  >
                    Show all {result.ranked.length} cards
                  </button>
                ) : null}
                {membersOnlyLines(
                  catalog,
                  all ? result.membersOnly : topOf(result, TOP).membersOnly,
                  (e) => shortName(e.cardId),
                  { payment: result.merchant, amount },
                ).map((m) => (
                  <p class="muted small" key={m}>
                    <CardText text={m} ids={MEMBER_CARDS} />
                  </p>
                ))}
                {result.perks.map((p) => (
                  <p class="muted small" key={p.perkId}>
                    {p.text}
                  </p>
                ))}
                <Protections notes={result.protections} />
                <Assumes lines={foldedAssumptions(catalog, result)} />
              </>
            ) : null}
            {noteOnly(answer) ? null : (
              <NextSteps
                page={answerPage(answer.merchant.category, placedAbroad)}
                addCards={!hasCards}
                onAdd={() => {
                  onScope('yours')
                  requestAnimationFrame(() => {
                    panel.current?.scrollIntoView({ block: 'start' })
                  })
                }}
              />
            )}
          </section>
        ) : null}
      </div>
    </div>
  )
}

function NamedCards({ ids }: { ids: string[] }) {
  if (ids.length === 0) return null
  return (
    <p>
      {CATEGORY_CARDS_LEAD}{' '}
      {ids.map((id, i) => (
        <Fragment key={id}>
          {i === 0 ? '' : i === ids.length - 1 ? ' and ' : ', '}
          <CardLink id={id} />
        </Fragment>
      ))}
      .
    </p>
  )
}

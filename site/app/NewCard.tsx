import { Fragment, type ComponentChildren } from 'preact'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { catalog } from 'virtual:catalog'
import { membership, placedAmong } from '../../src/engine/memberships.ts'
import {
  cardWorthBasis,
  cardWorthView,
  type WorthComparison,
  type WorthOffer,
} from '../../src/engine/offer-worth.ts'
import {
  againstText,
  VERDICT_TITLES,
  type WorthAgainst,
} from '../../src/engine/offer-worth-text.ts'
import {
  APPLYING_AFFECTS_CREDIT,
  historyOf,
  offerOrder,
  OFFERS_MAY_DIFFER,
  offerShortTerms,
} from '../../src/engine/offers.ts'
import {
  spendingLine,
  type SpendingAmounts,
} from '../../src/engine/spending-range.ts'
import {
  gainOrder,
  type Addition,
  type WalletWhatIf,
} from '../../src/engine/simulate.ts'
import {
  atBrandOnly,
  capitalize,
  creditsCountedText,
  creditsOnlyIf,
  currencyName,
  feeText,
  ifCreditsUsedText,
  listed,
  offerPerksText,
  onlyIfText,
  withArticle,
} from '../../src/engine/text.ts'
import {
  HOW_RANKED,
  offerAsOfText,
  showMoreText,
  signedDollars,
  SKIP_ISSUERS,
  TWO_YEARS_PER,
  withMembershipText,
  beforeFeeText,
} from '../../src/engine/next-card-text.ts'
import type { Wallet } from '../../src/schema/wallet.ts'
import { followingOwnLink } from './add-from-link.ts'
import { CardArt } from './CardArt.tsx'
import { CardText, MEMBER_CARDS } from './CardLink.tsx'
import { CardPills } from './CardPills.tsx'
import { MonthAskField } from './MonthAsk.tsx'
import type { Additions } from './find/steps.ts'
import {
  cards,
  issuerName,
  issuers,
  membershipName,
  shortName,
  wholeDollars,
} from './format.ts'
import { costMark } from './return-text.ts'
import { skippedIssuersOp, type LocalOp } from './sync.ts'
import { useToday } from './today.ts'
import { track } from './track.ts'

// Rows shown before "N more", and in each of the two groups.
const SHOWN = 3
const MORE = 10
const GROUP_SHOWN = 2

// A card page's link to it, and this tab's own "Add to my wallet": the card
// is added and its Settings open on My wallet.
function AddLinks({ cardId }: { cardId: string }) {
  const add = `#wallet&add=${cardId}`
  return (
    <div class="row-buttons">
      <a class="row-link" href={`/cards/${cardId}`}>
        See card details
      </a>
      <a
        class="row-link primary"
        href={add}
        onClick={() => followingOwnLink(add)}
      >
        Add to my wallet
      </a>
    </div>
  )
}

function AdditionCredits({ addition }: { addition: Addition }) {
  const credits = addition.simulation.credits.find(
    (c) => c.cardId === addition.cardId && !c.held,
  )
  if (!credits) return null
  return (
    <p class="muted">
      {ifCreditsUsedText(credits, addition.gainIfCreditsUsed, 'adds')}{' '}
      {creditsOnlyIf(credits)}
    </p>
  )
}

// Issuers with a card a new-card answer can suggest.
const SKIPPABLE = issuers.filter((id) =>
  catalog.cards.some(
    (c) => c.issuer === id && !c.business && c.network !== 'store',
  ),
)

// Never assumed: nothing is left out until the person checks an issuer.
function SkipIssuers({
  wallet,
  locked,
  views,
  onChange,
}: {
  wallet: Wallet
  locked: boolean
  views: boolean // two views to leave them out of, with cards saved
  onChange: (op: LocalOp) => void
}) {
  const skipped = wallet.skipped_issuers ?? []
  const set = (list: string[]) => {
    track('wallet-skip-issuers')
    onChange(skippedIssuersOp(list))
  }
  return (
    <>
      {skipped.length > 0 ? (
        <p class="skip-saved">
          Leaving out cards from {listed(skipped.map(issuerName))}.{' '}
          <button
            type="button"
            class="link"
            disabled={locked}
            onClick={() => set([])}
          >
            Clear
          </button>
        </p>
      ) : null}
      <details class="filters whatif-more skip-issuers">
        <summary>Can't get cards from some banks? Leave them out</summary>
        <fieldset class="lock" disabled={locked}>
          <legend class="visually-hidden">{SKIP_ISSUERS}</legend>
          <div class="issuer-checks">
            {SKIPPABLE.map((id) => (
              <label class="check" key={id}>
                <input
                  type="checkbox"
                  checked={skipped.includes(id)}
                  onChange={(e) =>
                    set(
                      e.currentTarget.checked
                        ? [...skipped, id]
                        : skipped.filter((x) => x !== id),
                    )
                  }
                />
                {issuerName(id)}
              </label>
            ))}
          </div>
        </fieldset>
        <p class="muted small">
          {views ? 'Both views leave' : 'This leaves'} out every card from the
          banks you check. Saved with your wallet.
        </p>
      </details>
    </>
  )
}

type View = 'two-years' | 'yearly'

const VIEWS: { view: View; label: string }[] = [
  { view: 'two-years', label: 'First two years' },
  { view: 'yearly', label: 'Every year' },
]

// Under a row's name and amount: its pills and, in gray, `line`.
function RowFacts({
  cardId,
  line,
}: {
  cardId: string
  line?: string | undefined
}) {
  const said =
    line ??
    (cards.get(cardId)?.annual_fee === undefined
      ? 'Annual fee not on file'
      : null)
  return (
    <span class="result-facts">
      <CardPills id={cardId} />
      {said === null ? null : <span class="muted">{said}</span>}
    </span>
  )
}

// Why a bonus isn't counted always shows. How long one takes gives way to
// the line about its fee.
const offerLines = (o: WorthOffer): string[] =>
  [
    ...(o.refused !== null
      ? []
      : o.bonusCounted
        ? [o.feeLine ?? o.bonusLine]
        : [o.bonusLine, o.feeLine]),
    o.sideLine ?? null,
  ].filter((l) => l !== null)

function OfferRow({
  offer: o,
  place,
  basis,
  open,
  setOpen,
  wallet,
  locked,
  onChange,
}: {
  offer: WorthOffer
  place: number
  // What the amount rests on, said once, under the first amount.
  basis: string | null
  open: boolean
  setOpen: (cardId: string | null) => void
  wallet: Wallet
  locked: boolean
  onChange: (op: LocalOp) => void
}) {
  const terms = atBrandOnly(
    offerShortTerms(o, currencyName(catalog, o.currency)),
    o.brandOnly,
  )
  // A card the bank likely won't open has no place in the ranking.
  const rank = o.refused === null ? place : null
  return (
    <li class={rank === 1 ? 'result hero' : 'result'} data-whatif={o.cardId}>
      <button
        type="button"
        class="result-top result-toggle"
        aria-expanded={open}
        onClick={() => setOpen(open ? null : o.cardId)}
      >
        <span class="rank" aria-hidden={rank === null}>
          {rank ?? '·'}
        </span>
        <CardArt id={o.cardId} />
        <span class="result-name">
          <strong>{shortName(o.cardId)}</strong>
        </span>
        <RowFacts cardId={o.cardId} />
        <span class="rate" data-cost={costMark(o.plan.twoYears)}>
          {signedDollars(o.plan.twoYears)}
          <small>{TWO_YEARS_PER}</small>
        </span>
      </button>
      {o.refused === null ? null : <p class="warn">{o.refused.text}</p>}
      {basis === null ? null : <p class="worth-basis">{basis}</p>}
      <p>{[`${terms}.`, ...offerLines(o)].join(' ')}</p>
      <p class="worth-after">
        <strong>{o.then}</strong>
      </p>
      {o.eligibilityNote ? (
        <p class="muted">
          {o.eligibilityNote}
          {o.monthAsk && !locked ? (
            <>
              {' '}
              <MonthAskField
                wallet={wallet}
                ask={o.monthAsk}
                onChange={onChange}
              />
            </>
          ) : null}
        </p>
      ) : null}
      {open ? (
        <>
          {o.ineligible ? <p class="warn">{o.ineligible}</p> : null}
          <p class="muted">
            {offerAsOfText(o)} {capitalize(feeText(o))}.
            {o.note ? ` ${o.note}` : ''}
            {o.credits + o.freeNights > 0
              ? ` ${offerPerksText(o.credits, o.freeNights)
                  .map((t) => `${capitalize(t)}.`)
                  .join(' ')} ${onlyIfText(o.credits > 0, o.freeNights > 0)}`
              : ''}
          </p>
          <AddLinks cardId={o.cardId} />
        </>
      ) : null}
    </li>
  )
}

// "With a membership: Sam's Club Mastercard +$36, Costco Anywhere Visa +$29
// a year": cards that need one the wallet doesn't have, in one line.
function MemberLine({ items, per }: { items: string[]; per: string }) {
  if (items.length === 0) return null
  return (
    <p class="muted small">
      <CardText text={withMembershipText(items, per)} ids={MEMBER_CARDS} />
    </p>
  )
}

// A card a page asked about that publishes no offer to rank: its page's
// answer beside this wallet, on this spending.
function FocusCard({
  cardId,
  wallet,
  spending,
  startingOut,
}: {
  cardId: string
  wallet: Wallet
  spending: SpendingAmounts
  startingOut: boolean
}) {
  const today = useToday()
  const view = useMemo(() => {
    const basis = cardWorthBasis(catalog, wallet, cardId, today, spending, {
      history: wallet.cards.length > 0 ? null : historyOf(wallet),
      startingOut,
    })
    return basis === null ? null : cardWorthView(basis)
  }, [cardId, wallet, today, spending, startingOut])
  // Null for a card with no fee on file too, whose label says so.
  if (view === null && cards.get(cardId)?.annual_fee !== undefined) return null
  return (
    <ol class="result-list">
      <li class="result" data-whatif={cardId}>
        <div class="result-top">
          <span class="rank" aria-hidden="true">
            ·
          </span>
          <CardArt id={cardId} />
          <span class="result-name">
            <strong>{shortName(cardId)}</strong>
          </span>
          <RowFacts cardId={cardId} line={view?.title} />
          {view === null || view.amount === null ? null : (
            <span class="rate">
              {view.amount}
              <small>{TWO_YEARS_PER}</small>
            </span>
          )}
        </div>
        {view?.refusedLine ? <p class="warn">{view.refusedLine}</p> : null}
        {view?.detail ? <p>{view.detail}</p> : null}
        {view?.sideLine ? <p>{view.sideLine}</p> : null}
        {view?.membershipLine ? <p>{view.membershipLine}</p> : null}
        <AddLinks cardId={cardId} />
      </li>
    </ol>
  )
}

function Yearly({
  whatIf,
  focus,
  open,
  setOpen,
  all,
  moreButton,
}: {
  whatIf: WalletWhatIf
  focus: string[]
  open: string | null
  setOpen: (cardId: string | null) => void
  all: boolean
  moreButton: (left: number) => ComponentChildren
}) {
  const counted = whatIf.current.credits.filter((c) => c.held)
  const shownRows = all ? MORE : SHOWN
  const positive = whatIf.additions.filter((a) => a.gain > 0)
  const gains = positive.slice(0, shownRows)
  const members = placedAmong(
    whatIf.membersOnly.filter((a) => a.gain > 0),
    positive,
    shownRows,
    gainOrder,
  ).map((a) => `${shortName(a.cardId)} +${wholeDollars(a.gain)}`)
  const focused = focus
    .filter((id) => !gains.some((a) => a.cardId === id))
    .flatMap((id) =>
      [...whatIf.additions, ...whatIf.membersOnly].filter(
        (a) => a.cardId === id,
      ),
    )
  const rankOf = (f: Addition) =>
    whatIf.additions.filter((a) => gainOrder(a, f) < 0).length + 1
  const row = (a: Addition, rank: number) => (
    <li
      class={rank === 1 ? 'result hero' : 'result'}
      key={a.cardId}
      data-whatif={a.cardId}
    >
      <button
        type="button"
        class="result-top result-toggle"
        aria-expanded={open === a.cardId}
        onClick={() => setOpen(open === a.cardId ? null : a.cardId)}
      >
        <span class="rank">{rank}</span>
        <CardArt id={a.cardId} />
        <span class="result-name">
          <strong>{shortName(a.cardId)}</strong>
        </span>
        <RowFacts cardId={a.cardId} />
        <span class="rate" data-cost={costMark(a.gain)}>
          {signedDollars(a.gain)}
          <small>/yr</small>
        </span>
      </button>
      {open === a.cardId ? (
        <p class="muted">{beforeFeeText(a.extraRewards)}</p>
      ) : null}
      {open === a.cardId ? <AdditionCredits addition={a} /> : null}
      {open === a.cardId ? <AddLinks cardId={a.cardId} /> : null}
    </li>
  )
  return (
    <>
      <p class="muted">
        Your cards earn about {wholeDollars(whatIf.current.rewards)} a year on
        this spending.
      </p>
      {gains.length === 0 ? (
        <p>No card would add more than its annual fee costs.</p>
      ) : (
        <ol class="result-list" key="yearly">
          {gains.map((a, i) => row(a, i + 1))}
        </ol>
      )}
      {moreButton(Math.min(positive.length, MORE) - SHOWN)}
      <MemberLine items={members} per="a year" />
      {focused.map((f) => (
        <Fragment key={f.cardId}>
          <p class="muted">
            {needsText(f.cardId, whatIf.membersOnly, membershipFee(f.cardId))}
            {shortName(f.cardId)}{' '}
            {f.gain > 0
              ? 'would add this much, after its annual fee:'
              : cards.get(f.cardId)?.annual_fee
                ? 'would add less than its annual fee costs:'
                : "wouldn't add anything:"}
          </p>
          <ol class="result-list">{row(f, rankOf(f))}</ol>
        </Fragment>
      ))}
      {counted.length > 0 ? (
        <details class="how">
          <summary>Credits on your cards</summary>
          {counted.map((c) => (
            <p class="muted small" key={c.cardId}>
              {creditsCountedText(
                shortName(c.cardId),
                cards.get(c.cardId)?.annual_fee ?? 0,
                c,
              )}
            </p>
          ))}
        </details>
      ) : null}
    </>
  )
}

const membershipFee = (cardId: string) =>
  membership(catalog, cards.get(cardId)?.requires_membership ?? '')?.annual_fee

// `fee`: the membership's dollars a year.
const needsText = (
  cardId: string,
  membersOnly: { cardId: string }[],
  fee = 0,
) => {
  const id = cards.get(cardId)?.requires_membership
  return id !== undefined && membersOnly.some((m) => m.cardId === cardId)
    ? `With ${withArticle(membershipName(id))}${fee > 0 ? ` (${wholeDollars(fee)} a year)` : ''}, which it needs, `
    : ''
}

// What the amounts rest on where nothing above them says it: the spending
// assumed, and the no-fee card they're counted next to.
function basisText(spending: SpendingAmounts, against: WorthAgainst) {
  const beside = against.kind === 'baseline' ? againstText(against) : null
  const parts = [
    ...(spending.kind === 'typical' ? [spendingLine(spending)] : []),
    ...(beside === null ? [] : [beside]),
  ]
  return parts.length === 0 ? null : capitalize(parts.join(', '))
}

function TwoYears({
  worth,
  spending,
  focus,
  wallet,
  startingOut,
  shown,
  moreButton,
  row,
}: {
  worth: WorthComparison
  spending: SpendingAmounts
  focus: string[]
  wallet: Wallet
  startingOut: boolean
  shown: (list: string) => boolean // all its rows
  moreButton: (list: string, left: number) => ComponentChildren
  row: (o: WorthOffer, rank: number, basis: string | null) => ComponentChildren
}) {
  const basis = basisText(spending, worth.against)
  const only = worth.keep.length === 0 ? SHOWN : GROUP_SHOWN
  const lists = [
    { name: 'keep', offers: worth.keep, rows: GROUP_SHOWN },
    { name: 'bonus', offers: worth.bonus, rows: only },
    { name: 'unlikely', offers: worth.unlikely, rows: GROUP_SHOWN },
  ].map((l) => ({
    ...l,
    top: shown(l.name) ? l.offers : l.offers.slice(0, l.rows),
  }))
  const top = lists.flatMap((l) => l.top)
  const first = top[0]
  // The cost only where it's counted: a free membership has none to name.
  const memberText = (o: WorthComparison['membersOnly'][number]) =>
    `${shortName(o.cardId)} +${wholeDollars(o.plan.twoYears)}${o.membershipFee > 0 ? ` (${membershipName(o.membership)}, ${wholeDollars(o.membershipFee)} a year)` : ''}`
  const members = (group: 'keep' | 'bonus') => {
    const ranked = lists.find((l) => l.name === group)
    return placedAmong(
      worth.membersOnly.filter(
        (o) => o.group === group && o.ineligible === null,
      ),
      ranked?.offers ?? [],
      ranked?.top.length ?? 0,
      offerOrder,
    ).map(memberText)
  }
  const every = [
    ...worth.keep,
    ...worth.bonus,
    ...worth.unlikely,
    ...worth.leftOut,
    ...worth.membersOnly,
  ]
  const asked = focus.filter((id) => !top.some((o) => o.cardId === id))
  const list = (name: string) => {
    const l = lists.find((x) => x.name === name)
    if (!l || l.offers.length === 0) return null
    return (
      <>
        <ol class="result-list">
          {l.top.map((o, i) => row(o, i + 1, o === first ? basis : null))}
        </ol>
        {moreButton(name, l.offers.length - l.top.length)}
      </>
    )
  }
  return (
    <>
      {asked.map((id) => {
        const offer = every.find((o) => o.cardId === id)
        // FocusCard names the membership itself.
        const needs =
          offer && offer.group !== null
            ? needsText(id, worth.membersOnly, offer.membershipFee)
            : ''
        return (
          <Fragment key={id}>
            {needs === '' ? null : (
              <p class="muted">
                {needs}
                {shortName(id)}:
              </p>
            )}
            {offer && offer.group !== null ? (
              <ol class="result-list">
                {row(
                  offer,
                  every.filter(
                    (o) => o.group === offer.group && offerOrder(o, offer) < 0,
                  ).length + 1,
                  basis,
                )}
              </ol>
            ) : (
              <FocusCard
                cardId={id}
                wallet={wallet}
                spending={spending}
                startingOut={startingOut}
              />
            )}
          </Fragment>
        )
      })}
      {worth.none === null ? null : (
        <div class="worth-none">
          <h3>{worth.none.title}</h3>
          <p>{worth.none.line}</p>
        </div>
      )}
      {worth.keep.length === 0 ? null : <h3>{VERDICT_TITLES.keep}</h3>}
      {list('keep')}
      <MemberLine items={members('keep')} per="over two years" />
      {worth.bonus.length === 0 ? null : <h3>{VERDICT_TITLES.bonus}</h3>}
      {list('bonus')}
      <MemberLine items={members('bonus')} per="over two years" />
      {worth.unlikely.length === 0 ? null : <h3>{VERDICT_TITLES.unlikely}</h3>}
      {list('unlikely')}
      <p class="muted small">
        {OFFERS_MAY_DIFFER} {APPLYING_AFFECTS_CREDIT}
      </p>
      <details class="filters whatif-more">
        <summary>{HOW_RANKED}</summary>
        {worth.notes.map((n) => (
          <p class="muted small" key={n}>
            <CardText text={n} ids={wallet.cards.map((c) => c.id)} />
          </p>
        ))}
      </details>
    </>
  )
}

// A new card for the saved wallet: what each would add to it (or, with no
// cards saved, to a no-fee card) over its first two years with its welcome
// offer, as worth keeping or just for the bonus, or a year after its fee.
export function NewCard({
  wallet,
  additions,
  spending,
  working,
  startingOut,
  locked,
  onChange,
  focus,
  skeleton,
}: {
  wallet: Wallet
  additions: Additions | null
  spending: SpendingAmounts // what the answer is for
  working: boolean
  startingOut: boolean
  locked: boolean
  onChange: (op: LocalOp) => void
  // A card or comparison page's "See what it adds to your cards": shown,
  // and the first one open, even when they aren't in the top rows.
  focus: string[]
  // Stand-ins for the answer while the first one is worked out.
  skeleton: ComponentChildren
}) {
  const hasCards = wallet.cards.length > 0
  const [open, setOpen] = useState<string | null>(focus[0] ?? null)
  const [chosen, setView] = useState<View>('two-years')
  const view = hasCards ? chosen : 'two-years'
  const [more, setMore] = useState<string[]>([])
  const [scrolled, setScrolled] = useState(false)
  useEffect(() => {
    const [first] = focus
    if (first === undefined || scrolled || !additions) return
    setScrolled(true)
    requestAnimationFrame(() => {
      document
        .querySelector(`[data-whatif="${CSS.escape(first)}"]`)
        ?.scrollIntoView({ block: 'center' })
    })
  }, [focus, additions])

  const viewSwitch = hasCards ? (
    <div
      class="segments whatif-view"
      role="radiogroup"
      aria-label="What to count"
    >
      {VIEWS.map((v) => (
        <label key={v.view}>
          <input
            type="radio"
            name="whatif-view"
            checked={view === v.view}
            onChange={() => {
              if (v.view === 'two-years') track('wallet-two-years')
              setView(v.view)
            }}
          />
          {v.label}
        </label>
      ))}
    </div>
  ) : null
  const skip = (
    <SkipIssuers
      wallet={wallet}
      locked={locked}
      views={hasCards}
      onChange={onChange}
    />
  )
  if (!additions)
    return (
      <section class="results new-card" aria-busy="true">
        {viewSwitch}
        {skeleton}
        {skip}
      </section>
    )
  const { whatIf, worth } = additions
  const moreButton = (list: string, left: number) =>
    left > 0 && !more.includes(list) ? (
      <button
        type="button"
        class="more"
        onClick={() => setMore([...more, list])}
      >
        {showMoreText(left)}
      </button>
    ) : null
  return (
    <section class="results new-card" aria-busy={working}>
      {viewSwitch}
      {view === 'yearly' && whatIf !== null ? (
        <Yearly
          whatIf={whatIf}
          focus={focus}
          open={open}
          setOpen={setOpen}
          all={more.includes('yearly')}
          moreButton={(left) => moreButton('yearly', left)}
        />
      ) : (
        <TwoYears
          worth={worth}
          spending={spending}
          focus={focus}
          wallet={wallet}
          startingOut={startingOut}
          shown={(list) => more.includes(list)}
          moreButton={moreButton}
          row={(offer, rank, basis) => (
            <OfferRow
              key={offer.cardId}
              offer={offer}
              place={rank}
              basis={basis}
              open={open === offer.cardId}
              setOpen={setOpen}
              wallet={wallet}
              locked={locked}
              onChange={onChange}
            />
          )}
        />
      )}
      {skip}
    </section>
  )
}

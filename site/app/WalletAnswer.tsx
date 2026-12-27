import { Fragment, type ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import { catalog } from 'virtual:catalog'
import { afterIrsFee } from '../../src/engine/irs-fee.ts'
import { localToday } from '../../src/engine/periods.ts'
import { ABROAD, noteOnly, recommend } from '../../src/engine/recommend.ts'
import {
  brandOnlyHeadline,
  cantUseLines,
  CREDIT_LEFT,
  creditCoversAll,
  creditLeadLine,
  creditPlus,
  creditShort,
  FOR_WELCOME_BONUS,
  lowerFirst,
  money,
  NONE_OF_YOURS,
  shopperAssumptions,
  shortDate,
  onlyCosts,
  USE_CARD,
  verdictDetail,
} from '../../src/engine/text.ts'
import type { RankedCard, Recommendation } from '../../src/engine/types.ts'
import {
  resolvePlace,
  withCallerCategory,
} from '../../src/merchants/resolve.ts'
import type { PaymentMethod } from '../../src/schema/card.ts'
import type { Wallet } from '../../src/schema/wallet.ts'
import {
  answerReason,
  foldedAssumptions,
  rowReminder,
  verdictReminder,
  walletNotes,
} from './answer-page.ts'
import { CardArt } from './CardArt.tsx'
import { CardLink, CardText } from './CardLink.tsx'
import {
  costVerdict,
  returnCostMark,
  rowReturnText,
  rowWarning,
  shortName,
} from './format.ts'
import { PayingHints } from './PayingWith.tsx'
import { kindCategory } from './place-kinds.ts'
import { tapKindNotice } from './PlaceKinds.tsx'
import { Protections } from './Protections.tsx'

// A lower-ranked card still shows when it has a credit to use here.
const creditHere = (c: RankedCard['credit']) =>
  c !== null && c.enrolled && (c.left ?? 0) > 0 && c.dollars !== 0

const SHOWN = 3

// The ranking with the rows it hides folded into "N more" where they'd be,
// so a row's rank never skips a number without saying why.
type Item = { row: RankedCard; rank: number } | { more: number; rank: number }
function rankedItems(rec: Recommendation, all: boolean): Item[] {
  const items: Item[] = []
  rec.ranked.forEach((row, i) => {
    const rank = i + 1
    if (
      all ||
      rank <= SHOWN ||
      row.cardId === rec.bonus?.cardId ||
      creditHere(row.credit)
    ) {
      items.push({ row, rank })
      return
    }
    const last = items[items.length - 1]
    if (last && 'more' in last) last.more += 1
    else items.push({ more: 1, rank })
  })
  return items
}

// Which of the wallet's cards to use for one purchase: the engine's
// recommend() with the saved wallet as it is, so memberships, picks,
// activations, caps used and how you pay all count. A question about booking
// travel counts each card's own travel site; recording a purchase never
// comes through here.
export function askWallet(
  wallet: Wallet,
  merchant: string,
  amount: number | null,
  abroad: boolean,
  payment: PaymentMethod | null,
  kind: string | null,
): Recommendation {
  return recommend(
    catalog,
    wallet,
    {
      merchant,
      amount,
      channel: null,
      date: localToday(),
      country: abroad ? ABROAD : 'US',
      payment,
    },
    withCallerCategory(
      resolvePlace(catalog, merchant, null),
      kind === null ? null : kindCategory(kind),
      catalog,
    ),
    { savedValues: Object.keys(wallet.valuations), travelSites: true },
  )
}

// What an answer assumed, one tap away. The merchant code is for Claude
// and the command line; it says nothing to a shopper.
export function Assumes({ lines: all }: { lines: string[] }) {
  const lines = shopperAssumptions(all)
  if (lines.length === 0) return null
  return (
    <details class="how assumes">
      <summary>How this is worked out</summary>
      <ul class="assumptions">
        {lines.map((a) => (
          <li key={a}>{a}</li>
        ))}
      </ul>
    </details>
  )
}

// The travel site a rate needs, kept in sight wherever that rate is shown.
// data-tone, not a class: what it says depends on the search.
export function SiteOnly({ text }: { text: string }) {
  return <p data-tone="site">{text}</p>
}

export function WalletAnswer({
  wallet,
  rec,
  amount,
  onPayment,
  kinds,
}: {
  wallet: Wallet
  rec: Recommendation
  amount: number | null
  onPayment: (payment: PaymentMethod) => void
  kinds: ComponentChildren
}) {
  const decided = rec.decision
  const top = rec.ranked.find((r) => r.cardId === decided?.cardId)
  const held = wallet.cards.find((c) => c.id === decided?.cardId)
  const cost = decided
    ? costVerdict(
        decided.effectiveReturnPct,
        top?.earned ?? null,
        top?.credit?.dollars ?? null,
      )
    : null
  const brandHeadline = decided
    ? brandOnlyHeadline(decided.effectiveReturnPct, top?.brandOnly)
    : null
  const { callouts, notes, why } = walletNotes(catalog, rec)
  const lead = rec.creditLead
  // With an amount, what Uber Cash pays goes right under the pick.
  const balanceLine = rec.balance && !lead ? rec.balance.text : null
  // Opened for this answer only: the next search folds again.
  const [allFor, setAllFor] = useState<Recommendation | null>(null)
  const costs = onlyCosts(rec)
  if (noteOnly(rec))
    return (
      <div class="answer">
        <p class="callout">{rec.categoryNote}</p>
        <Assumes lines={rec.assumptions} />
      </div>
    )
  return (
    <div class="answer">
      {decided && held && lead && top?.credit?.from ? (
        <>
          <p class="verdict">{lead.detail}.</p>
          {lead.after === null ? null : <p class="muted">{lead.after}</p>}
        </>
      ) : decided && held && lead ? (
        <>
          <p class="verdict">
            {USE_CARD}{' '}
            <strong>
              <CardLink id={held.id} />
            </strong>
            : {lead.detail}.
          </p>
          {lead.after === null ? null : <p class="muted">{lead.after}</p>}
        </>
      ) : decided && held && top?.credit?.dollars && creditCoversAll(top) ? (
        <p class="verdict">
          {USE_CARD}{' '}
          <strong>
            <CardLink id={held.id} />
          </strong>
          : {creditPlus(top.credit, top.credit.dollars)} covers all of it.
        </p>
      ) : decided && held ? (
        <p class="verdict">
          {costs ? null : `${USE_CARD} `}
          <strong>
            <CardLink id={held.id} />
          </strong>
          {rec.bonus && !costs ? ` ${FOR_WELCOME_BONUS}` : ''}
          {rec.taxNet
            ? `${costs ? '' : ':'} ${lowerFirst(rec.taxNet.headline)}.`
            : brandHeadline
              ? `: ${brandHeadline}.`
              : cost === null
                ? `${costs ? '' : ':'} ${verdictDetail(
                    decided.effectiveReturnPct,
                    top?.earned ?? null,
                    top?.credit ?? null,
                  )}.`
                : `. ${cost}.`}
        </p>
      ) : (
        <p class="verdict">{rec.noneSpendable ?? NONE_OF_YOURS}</p>
      )}
      {(() => {
        const reminder = verdictReminder(rec)
        return reminder === null ? null : <SiteOnly text={reminder} />
      })()}
      {rec.categoryNote ? <p class="callout">{rec.categoryNote}</p> : null}
      {balanceLine ? <p class="muted">{balanceLine}</p> : null}
      {rec.perks.map((p) => (
        <p class="muted" key={p.perkId}>
          {p.text}
        </p>
      ))}
      {rec.ifEnrolled.map((e) => (
        <p class="muted" key={e.cardId}>
          <CardText text={e.text} ids={[e.cardId]} />
        </p>
      ))}
      <Protections notes={rec.protections} />
      {cantUseLines(rec.excluded, shortName).map((line) => (
        <p class="callout" key={line}>
          <CardText text={line} ids={rec.excluded.map((e) => e.cardId)} />
        </p>
      ))}
      {/* The engine warns about a store it doesn't know first, and what kind
          of place it is gets asked right under that. */}
      {rec.warnings.map((w, i) => (
        <Fragment key={w}>
          <p class="callout">{tapKindNotice(w, rec.merchant)}</p>
          {i === 0 ? kinds : null}
        </Fragment>
      ))}
      {rec.warnings.length === 0 ? kinds : null}
      <PayingHints answer={rec} onPick={onPayment} />
      {callouts.map((line) => (
        <p class="callout" key={line}>
          {line}
        </p>
      ))}
      {notes
        .filter((n) => n !== balanceLine)
        .map((n) => (
          <p class="muted" key={n}>
            {n}
          </p>
        ))}
      <ol class="result-list">
        {rankedItems(rec, allFor === rec).map((item) => {
          if ('more' in item)
            return (
              <li key={`more-${String(item.rank)}`}>
                <button
                  type="button"
                  class="more"
                  onClick={() => setAllFor(rec)}
                >
                  Show {item.more} more {item.more === 1 ? 'card' : 'cards'}
                </button>
              </li>
            )
          const { row: r, rank } = item
          const card = catalog.cards.find((c) => c.id === r.cardId)
          const left = afterIrsFee(catalog, rec.merchant, r, amount)
          const reason =
            r.cardId === rec.bonus?.cardId
              ? 'The pick, for its welcome bonus'
              : card
                ? answerReason(catalog, card, r, localToday())
                : null
          return (
            <li class="result" key={r.cardId}>
              <div class="result-top">
                <span class="rank">{rank}</span>
                <CardArt id={r.cardId} />
                <div class="result-name card-tap">
                  <strong>
                    <CardLink id={r.cardId} />
                  </strong>
                  {reason ? <span class="muted">{reason}</span> : null}
                </div>
                {r.leadsOnCredit && r.credit?.left != null ? (
                  <span class="rate">
                    {money(r.credit.left)}{' '}
                    <small>
                      {r.credit.called
                        ? `${r.credit.called} left`
                        : CREDIT_LEFT}
                    </small>
                  </span>
                ) : (
                  <span
                    class="rate"
                    data-cost={returnCostMark(left.effectiveReturnPct)}
                  >
                    {rowReturnText(left.effectiveReturnPct, r.brandOnly)}
                  </span>
                )}
              </div>
              {(() => {
                const reminder = rowReminder(rec, r)
                return reminder === null ? null : <SiteOnly text={reminder} />
              })()}
              {r.credit ? (
                <p class="upgrade">
                  {r.leadsOnCredit
                    ? creditLeadLine(r.credit)
                    : creditShort(r.credit, r.credit.dollars)}
                </p>
              ) : null}
              {(() => {
                // A rotating or promotional rate says when it ends.
                const ends = card?.rules.find(
                  (rule) => rule.id === r.matchedRule,
                )?.valid_to
                return ends === undefined ? null : (
                  <p class="muted">This rate runs through {shortDate(ends)}</p>
                )
              })()}
              {r.warnings.map((w) => (
                <p class="warn" key={w}>
                  {rowWarning(w, r.effectiveReturnPct)}
                </p>
              ))}
              <details>
                <summary>Why</summary>
                {r.cardId === decided?.cardId
                  ? why.map((line) => <p key={line}>{line}</p>)
                  : null}
                {r.reasoning
                  .filter((line) => line !== r.reminder)
                  .map((line) => (
                    <p key={line}>{line}</p>
                  ))}
                <p class="muted">
                  Wrong rate? <a href="/support">Tell us</a>.
                </p>
              </details>
            </li>
          )
        })}
      </ol>
      <Assumes
        lines={[
          ...(rec.sensitivity ? [rec.sensitivity] : []),
          ...foldedAssumptions(catalog, rec),
        ]}
      />
    </div>
  )
}

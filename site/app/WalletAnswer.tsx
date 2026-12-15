import { Fragment, type ComponentChildren } from 'preact'
import { useState } from 'preact/hooks'
import { catalog } from 'virtual:catalog'
import { localToday } from '../../src/engine/periods.ts'
import type { Exploration, ExploreEntry } from '../../src/engine/explore.ts'
import { cardChecked, checkedLine } from '../../src/engine/checked.ts'
import {
  ABROAD,
  noteOnly,
  recommend,
  type answerWording,
  rowWording,
} from '../../src/engine/recommend.ts'
import {
  brandOnlyHeadline,
  hostname,
  CREDIT_LEFT,
  creditLeadLine,
  creditPlus,
  creditShort,
  FOR_WELCOME_BONUS,
  lowerFirst,
  money,
  NONE_OF_YOURS,
  shopperAssumptions,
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
  foldedAssumptions,
  rowConditions,
  walletRows,
  verdictReminder,
} from './answer-page.ts'
import { CardArt } from './CardArt.tsx'
import {
  cards,
  issuerName,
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
function rankedItems(rows: RankedCard[], all: boolean): Item[] {
  const items: Item[] = []
  rows.forEach((row, i) => {
    const rank = i + 1
    if (all || rank <= SHOWN || creditHere(row.credit)) {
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

export function Explanation({
  answer,
  row,
  details,
}: {
  answer: Recommendation | Exploration
  row?: RankedCard | ExploreEntry | undefined
  details?: ReturnType<typeof answerWording>['details'] | undefined
}) {
  const why = details ?? (row && rowWording(catalog, answer.merchant, row))
  const card = row && cards.get(row.cardId)
  const evidence = why?.evidence
  const lines = [
    ...new Set(
      [
        ...(why?.rule ?? []).filter((line) => line !== row?.reminder),
        details?.bonus,
        details?.threshold,
        ...(details
          ? shopperAssumptions(foldedAssumptions(catalog, answer))
          : []),
        details?.confidence,
      ].filter((line) => !!line),
    ),
  ]
  if (!lines.length && !evidence && !card) return null
  return (
    <details class="how assumes">
      <summary>{details?.title ?? 'Why'}</summary>
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {evidence && (
        <blockquote>
          “{evidence.quote}”{' '}
          <a href={evidence.url} rel="noopener" target="_blank">
            {hostname(evidence.url)}
          </a>
        </blockquote>
      )}
      {card && (
        <p class="muted">
          {checkedLine(cardChecked(card, catalog), issuerName(card.issuer))}.
          Wrong rate? <a href="/support">Tell us</a>.
        </p>
      )}
    </details>
  )
}

// The travel site a rate needs, kept in sight wherever that rate is shown.
// data-tone, not a class: what it says depends on the search.
// Every card has its own page.
export function CardLink({ id }: { id: string }) {
  return (
    <a class="card-link" href={`/cards/${id}`}>
      {shortName(id)}
    </a>
  )
}

export function SiteOnly({ text }: { text: string }) {
  return <p data-tone="site">{text}</p>
}

export function WalletAnswer({
  wallet,
  rec,
  onPayment,
  kinds,
}: {
  wallet: Wallet
  rec: Recommendation
  onPayment: (payment: PaymentMethod) => void
  kinds: ComponentChildren
}) {
  const decided = rec.decision
  const { top, alternatives, notes, view } = walletRows(catalog, rec)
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
  const lead = rec.creditLead
  // Opened for this answer only: the next search folds again.
  const [allFor, setAllFor] = useState<Recommendation | null>(null)
  if (noteOnly(rec))
    return (
      <div class="answer">
        <p class="callout">{rec.categoryNote}</p>
        <Explanation answer={rec} details={view.details} />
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
      ) : decided && held && top?.charged === 0 && top.credit?.dollars ? (
        <p class="verdict">
          {USE_CARD}{' '}
          <strong>
            <CardLink id={held.id} />
          </strong>
          : {creditPlus(top.credit, top.credit.dollars)} covers all of it.
        </p>
      ) : decided && held ? (
        <p class="verdict">
          {USE_CARD}{' '}
          <strong>
            <CardLink id={held.id} />
          </strong>
          {rec.bonus ? ` ${FOR_WELCOME_BONUS}` : ''}
          {rec.taxNet
            ? `: ${lowerFirst(rec.taxNet.headline)}.`
            : brandHeadline
              ? `: ${brandHeadline}.`
              : cost === null
                ? `: ${verdictDetail(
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
      {notes.map((line) => (
        <p class="callout" key={line}>
          {line}
        </p>
      ))}
      {top?.credit && !lead && !top.credit.dollars && (
        <p class="upgrade">{creditShort(top.credit, top.credit.dollars)}</p>
      )}
      {view.conditions.some((line) => line !== top?.reminder) && (
        <p class="small">
          {view.conditions
            .filter((line) => line !== top?.reminder)
            .map((line) =>
              top?.warnings.includes(line)
                ? rowWarning(line, top.effectiveReturnPct)
                : line,
            )
            .join(' ')}
        </p>
      )}
      {rec.perks.map((p) => (
        <p class="muted" key={p.perkId}>
          {p.text}
        </p>
      ))}
      <Protections notes={rec.protections} />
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
      <Explanation answer={rec} row={top} details={view.details} />
      {alternatives.length > 0 && top && <h4>Other cards</h4>}
      <ol class="result-list">
        {rankedItems(alternatives, allFor === rec).map((item) => {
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
          return (
            <li class="result" key={r.cardId}>
              <div class="result-top">
                <span class="rank">{rank + (top ? 1 : 0)}</span>
                <CardArt id={r.cardId} />
                <div class="result-name">
                  <strong>{shortName(r.cardId)}</strong>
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
                    data-cost={returnCostMark(r.effectiveReturnPct)}
                  >
                    {rowReturnText(r.effectiveReturnPct, r.brandOnly)}
                  </span>
                )}
              </div>
              {rowConditions(
                r,
                rowWording(catalog, rec.merchant, r).conditions,
                rec.assumptions,
              ).map((line) => (
                <p class="small" key={line}>
                  {r.warnings.includes(line)
                    ? rowWarning(line, r.effectiveReturnPct)
                    : line}
                </p>
              ))}
              {r.credit ? (
                <p class="upgrade">
                  {r.leadsOnCredit
                    ? creditLeadLine(r.credit)
                    : creditShort(r.credit, r.credit.dollars)}
                </p>
              ) : null}
              <Explanation answer={rec} row={r} />
            </li>
          )
        })}
      </ol>
    </div>
  )
}

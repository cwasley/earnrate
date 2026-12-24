import { catalog } from 'virtual:catalog'
import { HALF_CENT } from '../../src/engine/compare.ts'
import {
  dollarsAndCents,
  feeText,
  monthYear,
  num,
  roundCents,
  shortDate,
  shortMonth,
  wholeDollars,
} from '../../src/engine/text.ts'
import type { StatementAnalysis } from '../../src/import/analyze.ts'
import {
  feeShare,
  type BestCards as Best,
} from '../../src/import/best-cards.ts'
import type { YearRecap as Recap } from '../../src/import/year.ts'
import type { Wallet } from '../../src/schema/wallet.ts'
import { CardLink } from '../app/CardLink.tsx'
import { cards } from '../app/format.ts'
import { Bar, DataTable } from './charts.tsx'
import { monthSpan } from './check.ts'
import { recapFees } from './recap-fees.ts'
import { valuesFor } from './Result.tsx'
import { SaveYearImage } from './SaveImage.tsx'
import { recapYear, yearPictureText } from './year-picture-text.ts'

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

const categoryName = (id: string) =>
  catalog.categories.find((c) => c.id === id)?.name ?? id

// The year told as a recap: what was earned, what the best of the cards
// held and the best single card would have earned, the year's standouts and
// a column a month. It leads the answer when the files cover a year.
export function YearRecap({
  recap,
  analysis,
  best,
  wallet,
  nameOf,
  lastTwelve = false,
}: {
  recap: Recap
  analysis: StatementAnalysis
  best: Best | null
  wallet: Wallet
  nameOf: (id: string) => string
  lastTwelve?: boolean
}) {
  const year = recapYear(recap)
  const used = analysis.byCard.map((t) => t.cardId)
  const fees = recapFees(
    recap.from,
    recap.to,
    used.map((id) => cards.get(id)?.annual_fee ?? 0),
  )
  const gain = roundCents(recap.best - recap.earned)
  const differs = gain > HALF_CENT
  const top = best?.singles[0] ?? null
  const topId = top?.cardIds[0] ?? null
  const topFee = topId ? (cards.get(topId)?.annual_fee ?? 0) : 0
  const usedFees = best
    ? roundCents(
        used.reduce(
          (sum, id) =>
            sum + feeShare(cards.get(id)?.annual_fee ?? 0, best.days),
          0,
        ),
      )
    : 0
  const scale = Math.max(recap.earned, recap.best, top?.earned ?? 0)
  const values = valuesFor(wallet, [
    ...used,
    ...analysis.missed.map((m) => m.bestCardId),
    ...(topId ? [topId] : []),
  ])
  const picture = yearPictureText(recap, used.map(nameOf), values)
  const monthName = (month: string) =>
    year ? monthYear(`${month}-01`).replace(/ \d{4}$/, '') : shortMonth(month)
  const purchase = recap.topPurchase
  return (
    <section class="panel arrive year-recap" aria-labelledby="year-title">
      <h2 id="year-title">
        {year ? `Your ${year} in rewards` : 'Your year in rewards'}
      </h2>
      <p class="muted small">
        {lastTwelve ? 'Your last 12 months, ' : ''}
        {monthSpan(recap.from, recap.to)} ·{' '}
        {plural(recap.purchases, 'purchase')} · {wholeDollars(recap.spend)}{' '}
        spent
      </p>
      <div class="hero">
        <p class="hero-figure">{dollarsAndCents(recap.earned)}</p>
        <p class="hero-caption">
          {fees > 0
            ? `earned before ${wholeDollars(fees)} in fees`
            : `earned on ${used.length === 1 ? nameOf(used[0] ?? '') : 'the cards you used'}`}
        </p>
        <p class="hero-pace">
          {differs
            ? `+${dollarsAndCents(gain)} with the best of your cards`
            : 'You used the best of your cards all year.'}
        </p>
      </div>
      <div class="compare">
        <div class="compare-row">
          <span class="compare-label">What you earned</span>
          <Bar value={recap.earned} max={scale} tone="quiet" />
          <span class="compare-amount">{dollarsAndCents(recap.earned)}</span>
        </div>
        <div class="compare-row">
          <span class="compare-label">With the best of your cards</span>
          <Bar value={recap.best} max={scale} />
          <span class="compare-amount">{dollarsAndCents(recap.best)}</span>
        </div>
        {top && topId ? (
          <div class="compare-row">
            <span class="compare-label">
              <CardLink newTab id={topId} name={nameOf(topId)} />
              <span class="sub">
                Best single card ·{' '}
                {feeText({ annualFee: topFee, firstYearFee: null })}
              </span>
            </span>
            <Bar value={top.earned} max={scale} />
            <span class="compare-amount">{dollarsAndCents(top.earned)}</span>
          </div>
        ) : (
          <p class="muted small">Checking every card earnrate knows…</p>
        )}
      </div>
      {top && topId && best ? (
        <FeeCompare
          mine={{ earned: analysis.earned, fees: usedFees }}
          theirs={{ earned: top.earned, fees: top.feeShare }}
          name={nameOf(topId)}
          days={best.days}
        />
      ) : null}
      <SaveYearImage text={picture} />

      {recap.category || recap.bestMonth || purchase ? (
        <dl class="year-facts">
          {recap.category ? (
            <div>
              <dt>Biggest category</dt>
              <dd>
                <strong>{categoryName(recap.category.category)}</strong>
                <span class="sub">
                  {wholeDollars(recap.category.spend)} · earned{' '}
                  {dollarsAndCents(recap.category.earned)}
                </span>
              </dd>
            </div>
          ) : null}
          {recap.bestMonth ? (
            <div>
              <dt>Best month</dt>
              <dd>
                <strong>{monthName(recap.bestMonth.month)}</strong>
                <span class="sub">
                  {dollarsAndCents(recap.bestMonth.earned)} earned
                </span>
              </dd>
            </div>
          ) : null}
          {purchase ? (
            <div>
              <dt>Top purchase</dt>
              <dd>
                <strong>{dollarsAndCents(purchase.earned)}</strong> at{' '}
                {purchase.merchant}
                <span class="sub">
                  {dollarsAndCents(purchase.amount)} on{' '}
                  <CardLink
                    newTab
                    id={purchase.cardId}
                    name={nameOf(purchase.cardId)}
                  />
                  , {shortDate(purchase.date)}
                </span>
              </dd>
            </div>
          ) : null}
        </dl>
      ) : null}

      <h3>Month by month</h3>
      <MonthChart months={recap.months} name={monthName} />
      <details class="small">
        <summary>Each month's figures</summary>
        <DataTable
          label="Each month"
          rows={recap.months}
          keyOf={(m) => m.month}
          first={13}
          columns={[
            { head: 'Month', cell: (m) => shortMonth(m.month) },
            { head: 'Spent', num: true, cell: (m) => wholeDollars(m.spend) },
            {
              head: 'Earned',
              num: true,
              cell: (m) => dollarsAndCents(m.earned),
            },
            {
              head: 'Best of your cards',
              num: true,
              cell: (m) => dollarsAndCents(m.best),
            },
          ]}
        />
      </details>
      <p class="muted small">Credits and bonuses aren't counted.</p>
    </section>
  )
}

// Rewards less the annual fees for the days the files cover, for the
// cards used and the best single card, so the gap after fees can be checked.
function FeeCompare({
  mine,
  theirs,
  name,
  days,
}: {
  mine: { earned: number; fees: number }
  theirs: { earned: number; fees: number }
  name: string
  days: number
}) {
  const net = (side: { earned: number; fees: number }) =>
    roundCents(side.earned - side.fees)
  const gap = roundCents(net(theirs) - net(mine))
  const fee = (n: number) => (n > HALF_CENT ? dollarsAndCents(-n) : '$0')
  const rows = [
    ['Rewards', dollarsAndCents(mine.earned), dollarsAndCents(theirs.earned)],
    [
      days < 365 ? `Fees, ${String(days)} days` : 'Annual fees',
      fee(mine.fees),
      fee(theirs.fees),
    ],
    ['After fees', dollarsAndCents(net(mine)), dollarsAndCents(net(theirs))],
  ]
  return (
    <>
      <table class="fees" aria-label="After annual fees">
        <thead>
          <tr>
            <td />
            <th scope="col" class="num">
              Your cards
            </th>
            <th scope="col" class="num">
              {name}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, a, b]) => (
            <tr key={label}>
              <th scope="row">{label}</th>
              <td class="num">{a}</td>
              <td class="num">{b}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p class="fee-gap">
        {gap > HALF_CENT
          ? `${name} alone: ${dollarsAndCents(gap)} more after fees.`
          : gap < -HALF_CENT
            ? `Your cards: ${dollarsAndCents(-gap)} more after fees.`
            : 'Even after fees.'}
      </p>
    </>
  )
}

// A column a month, from zero to that month's share of the best month. An
// SVG with its height as attributes: the page's policy allows no style
// attribute. Each column's amount is in text for screen readers.
function MonthChart({
  months,
  name,
}: {
  months: Recap['months']
  name: (month: string) => string
}) {
  const max = Math.max(0, ...months.map((m) => m.earned))
  return (
    <ol class="months" aria-label="Earned each month">
      {months.map((m) => {
        const pct =
          max > 0 && m.earned > 0 ? Math.max(2, (m.earned / max) * 100) : 0
        const short = shortMonth(m.month)
        return (
          <li key={m.month}>
            <svg
              class="month-bar"
              width="100%"
              height="96"
              aria-hidden="true"
              focusable="false"
            >
              {pct > 0 ? (
                <>
                  <rect
                    x="12%"
                    width="76%"
                    y={`${num(100 - pct)}%`}
                    height={`${num(pct)}%`}
                    rx="3"
                  />
                  <rect
                    x="12%"
                    width="76%"
                    y={`${num(100 - pct / 2)}%`}
                    height={`${num(pct / 2)}%`}
                  />
                </>
              ) : null}
            </svg>
            <span class="month-name" aria-hidden="true">
              <span class="m-short">{short.charAt(0)}</span>
              <span class="m-long">{short.slice(0, 3)}</span>
            </span>
            <span class="visually-hidden">
              {name(m.month)}: {dollarsAndCents(m.earned)}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

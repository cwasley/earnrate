// The taxes page's own parts (/welcome-offers/taxes, a life event): what
// the IRS's card processors charge (data/tax-payments.yaml), each welcome
// offer after the fee on its minimum, and the everyday rate against the
// fee. Every figure comes from that file or the engine.
import {
  cheapestFee,
  lowestPercent,
  offerAfterTaxFee,
  percentFee,
  type CardKind,
} from '../../src/engine/tax-payments.ts'
import type { RankedOffer } from '../../src/engine/welcome-offers.ts'
import { PICKER_AMOUNTS } from '../../src/engine/welcome-offers.ts'
import {
  aMoney,
  capitalize,
  costsBelowZero,
  inOrder,
  money,
  num,
  pct,
  returnWords,
  wholeDollars,
} from '../../src/engine/text.ts'
import type { TaxPayments } from '../../src/schema/tax-payments.ts'
import type { PageContext } from './context.ts'
import { quoteText } from './rules.ts'
import { costHtml, esc, finePrint } from './site.ts'
import type { OfferCost, OfferKind, Offers } from './welcome-offers.ts'

const CARD: Record<OfferKind, CardKind> = {
  personal: 'credit_card',
  business: 'commercial_card',
}

// The payment the everyday comparison is worked out on.
const EXAMPLE_PAYMENT = 10_000

const feeWords = (f: { percent: number; minimum: number }) =>
  `${pct(f.percent)} (${money(f.minimum)} minimum)`

export const taxCost =
  (tax: TaxPayments): OfferCost =>
  (o, kind) => {
    const { net } = offerAfterTaxFee(tax, o, CARD[kind])
    if (o.spend <= 0) return { net, text: 'It has no minimum to pay.' }
    const { processor, fee } = cheapestFee(tax, o.spend, CARD[kind])
    const left =
      net <= 0 && o.firstYearValue > 0
        ? 'more than the offer is worth after its fee'
        : Math.round(net) < 0
          ? `leaving a ${wholeDollars(-net)} cost`
          : `leaving ${wholeDollars(net)}`
    return {
      net,
      text: `Paying its ${wholeDollars(o.spend)} minimum as tax costs ${money(fee)} through ${processor.name}, ${left}.`,
    }
  }

// Offers worth something after their first-year fee that the processor's
// fee on the minimum outweighs.
export const outweighed = (
  tax: TaxPayments,
  offers: RankedOffer[],
  kind: OfferKind,
) =>
  offers.filter(
    (o) =>
      o.firstYearValue > 0 && offerAfterTaxFee(tax, o, CARD[kind]).net <= 0,
  )

// The best offer after the fee, highest value first.
const bestAfterFee = (tax: TaxPayments, offers: RankedOffer[]) =>
  offers
    .map((o) => ({ o, ...offerAfterTaxFee(tax, o, 'credit_card') }))
    .sort((a, b) => b.net - a.net)[0]

// The answer, first on the page. `best` is the everyday ranking's lead:
// "the Citi Double Cash and 5 more earn 2%".
export function taxAnswer(
  ctx: PageContext,
  tax: TaxPayments,
  offers: Offers,
  best: { html: string; pct: number },
): string {
  const fees = inOrder(
    tax.processors.map(
      (p) => `${pct(p.credit_card.percent)} through ${esc(p.name)}`,
    ),
    'or',
  )
  const minimums = [
    ...new Set(tax.processors.map((p) => p.credit_card.minimum)),
  ]
  const minimum =
    minimums.length === 1 ? ` (${money(minimums[0] ?? 0)} minimum)` : ''
  const top = bestAfterFee(tax, offers.personal)
  const offer =
    top === undefined
      ? ''
      : ` On a welcome offer's minimum spend that's small next to most bonuses: the <strong>${esc(ctx.shortName(top.o.cardId))}</strong> leads once the fee is paid, ${wholeDollars(top.net)} after ${money(top.fee)} on its ${wholeDollars(top.o.spend)} minimum.`
  const gap = best.pct - lowestPercent(tax, 'credit_card')
  const tile = (name: string, num: string, note: string, ahead = false) =>
    `<div${ahead ? ' class="ahead"' : ''}><span class="tile-name">${esc(name)}</span><span class="tile-num">${num}</span><span class="muted">${note}</span></div>`
  const tiles = `<div class="vs-tiles"${costsBelowZero(gap) ? ' data-costs' : ''}>${tile(
    'IRS card fee',
    esc(pct(lowestPercent(tax, 'credit_card'))),
    `${esc(cheapestProcessor(tax).name)}${minimum === '' ? '' : `, ${esc(minimum.slice(2, -1))}`}`,
  )}${
    top === undefined
      ? ''
      : tile(
          'Best offer after the fee',
          esc(wholeDollars(top.net)),
          `<a href="/cards/${esc(top.o.cardId)}">${esc(ctx.shortName(top.o.cardId))}</a>`,
          true,
        )
  }${tile(
    'Past the minimum',
    costsBelowZero(gap)
      ? costHtml(esc(capitalize(returnWords(gap))), true)
      : esc(`+${pct(gap)}`),
    `${esc(wholeDollars(Math.abs((gap / 100) * EXAMPLE_PAYMENT)))} ${gap >= 0 ? 'more' : 'less'} than the fee on ${esc(wholeDollars(EXAMPLE_PAYMENT))}, earning ${esc(pct(best.pct))}`,
  )}</div>`
  return `${tiles}${finePrint(`<p class="answer">Paying federal taxes by credit card costs ${fees}${minimum}, the processors the IRS approves.${offer} Past the minimum, ${best.html} on taxes, ${pastMinimum(tax, best.pct)}.</p>`, 'How it adds up')}`
}

// The processor with the lowest credit card fee.
const cheapestProcessor = (tax: TaxPayments) =>
  [...tax.processors].sort(
    (a, b) => a.credit_card.percent - b.credit_card.percent,
  )[0] ?? { name: '' }

// "0.25% more than the fee: $25 on a $10,000 payment"
function pastMinimum(tax: TaxPayments, rate: number): string {
  const gap = rate - lowestPercent(tax, 'credit_card')
  const on = `on ${aMoney(EXAMPLE_PAYMENT)} payment`
  return gap > 0
    ? `${pct(gap)} more than the fee: ${money((gap / 100) * EXAMPLE_PAYMENT)} ${on}`
    : gap === 0
      ? 'the same as the fee'
      : `${pct(-gap)} less than the fee: ${money((-gap / 100) * EXAMPLE_PAYMENT)} lost ${on}`
}

const processorLink = (tax: TaxPayments) => tax.source_urls[0] ?? ''

// What each processor charges, the fee at the picker's amounts, how often
// a card can pay, and what earnrate leaves out.
export function taxFeeSection(ctx: PageContext, tax: TaxPayments): string {
  const rows = tax.processors
    .map(
      (p) =>
        `<tr><th scope="row">${esc(p.name)}</th><td>${esc(feeWords(p.credit_card))}</td><td>${esc(money(p.debit_card))}</td><td>${esc(feeWords(p.commercial_card))}</td></tr>`,
    )
    .join('')
  const amounts = PICKER_AMOUNTS.map(
    (a) =>
      `<tr><th scope="row">${esc(wholeDollars(a))}</th>${tax.processors
        .map((p) => `<td>${esc(money(percentFee(p.credit_card, a)))}</td>`)
        .join('')}</tr>`,
  ).join('')
  const debit = [...tax.processors].sort(
    (a, b) => a.debit_card - b.debit_card,
  )[0]
  const limits = tax.limits.map(
    (l, i) =>
      `${String(l.count)}${i === 0 ? ' card payments' : ''} a ${l.per} toward ${l.form} ${l.payment}`,
  )
  const quotes = tax.evidence
    .map(
      (e) =>
        `<p>"${esc(quoteText(e.quote))}" <a href="${esc(e.url)}">irs.gov</a></p>`,
    )
    .join('')
  const read = ctx.pageCheckedOn(processorLink(tax))
  return `<h2 id="fees">What the IRS's card processors charge</h2>
      <p>The IRS takes cards only through these processors, and the fee goes to them. Their fees are from <a href="${esc(processorLink(tax))}">the IRS's card payment page</a>${read === null ? '' : `, read ${esc(ctx.dayWords(read))}`}.</p>
      <div class="table-box"><table class="compare"><thead><tr><th scope="col">Processor</th><th scope="col">Credit card</th><th scope="col">Debit card</th><th scope="col">Commercial card</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p>The fee on a credit card payment of:</p>
      <div class="table-box"><table class="compare"><thead><tr><th scope="col">Payment</th>${tax.processors.map((p) => `<th scope="col">${esc(p.name)}</th>`).join('')}</tr></thead><tbody>${amounts}</tbody></table></div>
      <ul class="change-notes">
        ${debit === undefined ? '' : `<li>On a big bill a debit card's flat fee costs less: ${esc(money(debit.debit_card))} through ${esc(debit.name)}.</li>`}
        ${limits.length === 0 ? '' : `<li>The IRS takes at most ${esc(inOrder(limits))}.</li>`}
        <li>A processor may treat a business card as a commercial card, so business offers here are counted at the commercial rate.</li>
        <li>Paying inside tax software while you e-file goes through the software's own processor, at <a href="${esc(tax.e_file_url)}">different fees</a>.</li>
        <li>State and local tax offices pick their own processors and fees, which differ from these and from each other. earnrate lists only the IRS's.</li>
      </ul>
      ${finePrint(quotes, "The IRS's words")}`
}

// When the fee on the minimum outweighs an offer, named; the picker below
// it gives every offer's figure.
export function taxWorthSection(
  ctx: PageContext,
  tax: TaxPayments,
  offers: Offers,
): string {
  const named = (kind: OfferKind) =>
    outweighed(tax, offers[kind], kind).map((o) => {
      const { fee } = offerAfterTaxFee(tax, o, CARD[kind])
      return `the <a href="/cards/${esc(o.cardId)}">${esc(ctx.shortName(o.cardId))}</a> (${esc(wholeDollars(o.firstYearValue))} after its first-year fee, ${esc(money(fee))} to pay its ${esc(wholeDollars(o.spend))} minimum)`
    })
  const personal = named('personal')
  const business = named('business')
  const count = (kind: OfferKind) =>
    `${String(offers[kind].filter((o) => offerAfterTaxFee(tax, o, CARD[kind]).net > 0).length)} of ${String(offers[kind].length)} ${kind} offers`
  const not =
    personal.length > 0
      ? ` The fee outweighs ${inOrder(personal)}${business.length > 0 ? `, and at the commercial rate ${inOrder(business)}` : ''}.`
      : business.length > 0
        ? ` At the commercial rate, the fee outweighs ${inOrder(business)}.`
        : ''
  return `<h2 id="worth">When the bonus beats the fee</h2>
      <p>The bonus still wins for ${esc(count('personal'))} and ${esc(count('business'))}.</p>
      ${finePrint(`<p>Paying a welcome offer's whole minimum as tax costs ${esc(pct(lowestPercent(tax, 'credit_card')))} of it on a personal card. For ${esc(count('personal'))} and ${esc(count('business'))}, the bonus is still worth more after that and the card's first-year fee.${not}</p>`, 'How it adds up')}`
}

export const taxEverydayNote = (tax: TaxPayments, rate: number) =>
  `<p>At ${esc(num(lowestPercent(tax, 'credit_card')))}%, a card earning ${esc(pct(rate))} on federal taxes comes out ${esc(pastMinimum(tax, rate))}.</p>`

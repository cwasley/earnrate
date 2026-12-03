import { ifMemberLines, placedAmong } from '../engine/memberships.ts'
import {
  offerOrder,
  offerTerms,
  type OfferComparison,
} from '../engine/offers.ts'
import type { Catalog } from '../schema/catalog.ts'
import {
  capitalize,
  feeText,
  minimumSpendText,
  offerPerksText,
  shortDate,
  twoYearText,
  wholeDollars,
} from '../engine/text.ts'

const TOP = 10

// "3 matching cards have", "1 matching card has"
const matching = (n: number) =>
  n === 1 ? '1 matching card has' : `${String(n)} matching cards have`

export function formatOffers(
  c: OfferComparison,
  currencyName: (id: string) => string,
  all: boolean,
  catalog?: Catalog,
): string {
  const members =
    catalog === undefined
      ? []
      : ifMemberLines(
          catalog,
          placedAmong(
            c.membersOnly.filter((o) => o.ineligible === null),
            c.offers.filter((o) => o.ineligible === null),
            all ? Infinity : TOP,
            offerOrder,
          ).map((o) => ({
            membership: o.membership,
            text: `${o.cardName}, ${o.plan ? `about ${wholeDollars(o.plan.twoYears)} over the first two years` : `about ${wholeDollars(o.firstYearValue)} the first year`}`,
          })),
        )
  if (c.offers.length === 0) {
    return `${[`No published welcome offers match.${c.withoutOffer.length > 0 ? ` ${matching(c.withoutOffer.length)} none on file.` : ''}`, ...members].join('\n')}\n`
  }
  const shown = all ? c.offers : c.offers.slice(0, TOP)
  const width = Math.max(...shown.map((o) => o.cardName.length))
  const lines: string[] = []
  const ineligibleText =
    shown.length > 1
      ? "likely not eligible, so it's listed last"
      : 'likely not eligible'
  shown.forEach((o, i) => {
    const weeks = (o.months * 52) / 12
    const pace =
      o.spend > 0 ? ` (about ${wholeDollars(o.spend / weeks)} a week)` : ''
    lines.push(
      `${String(i + 1).padStart(2)}. ${o.cardName.padEnd(width)}  ${o.ineligible !== null ? ineligibleText : o.plan ? twoYearText(o.plan) : `about ${wholeDollars(o.firstYearValue)} the first year`}${offerPerksText(
        o.credits,
        o.freeNights,
      )
        .map((t) => `; ${t}`)
        .join('')}`,
      `    ${offerTerms(o, currencyName(o.currency))}${pace}. ${capitalize(feeText(o))}.${o.held ? ' In your wallet.' : ''}`,
    )
    lines.push(
      `    ${o.validTo ? `Offer ends ${shortDate(o.validTo)}. ` : ''}Public offer as of ${shortDate(o.lastVerified)}; yours may differ. The bonus alone is worth about ${wholeDollars(o.firstYearValue)}${o.firstYearFee === 0 ? '' : " after the first year's fee"}.`,
    )
    if (o.offerHigh) lines.push(`    ${o.offerHigh.text}`)
    if (o.plan?.minimumSpend)
      lines.push(
        `    ${minimumSpendText(o.spend, o.months, o.plan.minimumSpend, c.typical)}`,
      )
    if (o.ineligible) lines.push(`    ${o.ineligible}`)
    if (o.eligibilityNote) lines.push(`    ${o.eligibilityNote}`)
    if (o.note) lines.push(`    ${o.note}`)
  })
  const ruledOut = c.offers.filter(
    (o) => o.ineligible !== null && !shown.includes(o),
  )
  if (ruledOut.length > 0)
    lines.push(
      `  ${String(ruledOut.length)} more left out as likely not eligible for you: ${ruledOut.map((o) => o.cardName).join(', ')}.`,
    )
  if (c.offers.length > shown.length + ruledOut.length)
    lines.push(
      `  + ${String(c.offers.length - shown.length - ruledOut.length)} more (--all lists them)`,
    )
  if (members.length > 0) lines.push('', ...members)
  if (c.withoutOffer.length > 0)
    lines.push(
      '',
      `${matching(c.withoutOffer.length)} no published offer on file.`,
    )
  lines.push('', ...c.notes)
  return `${lines.join('\n')}\n`
}

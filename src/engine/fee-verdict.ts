// "Is the fee worth it?" as one answer: a verdict, one yearly figure against
// the best no-fee card at typical spending, and for a card whose credits
// decide it, what using none, some or all of them comes to. The card pages
// on earnrate.dev and in the iPhone app and the card search answer all say
// it; the math is FeeWorth's.
import type { Catalog } from '../schema/catalog.ts'
import {
  WalletCardSchema,
  type Wallet,
  type WalletCard,
} from '../schema/wallet.ts'
import { aboutEvenGap, isClose } from './compare.ts'
import { creditChoices, usedCreditsYear } from './credits.ts'
import {
  EARNING_ONLY,
  feeWorthMix,
  feeWorthSites,
  lineWords,
  type FeeYear,
} from './fee-worth.ts'
import {
  capitalize,
  creditsOnlyIf,
  currencyName,
  FREE_NIGHT_NAME,
  feeYearFigure,
  feeYearResult,
  inOrder,
  midSentence,
  num,
  shortCardName,
  wholeDollars,
} from './text.ts'
import { currencyValuation } from './valuation.ts'
import { yearlyPointsCounted } from './yearly-points.ts'

export type FeeVerdictKind = 'worth' | 'not' | 'even' | 'if-credits'

export type FeeVerdictRow = {
  label: string // "Use none", "Use Uber and Grubhub", "Use them all"
  value: string // "Costs about $221", "About even", "About $203 ahead"
  net: number // dollars a year against the best no-fee card
  tone: 'good' | 'weak' | 'plain'
}

export type FeeVerdict = {
  kind: FeeVerdictKind
  held: boolean // read with the credits the person marked used
  verdict: string // "Worth it if you use the credits", "Worth it for you"
  tone: 'good' | 'weak' | 'plain'
  figure: string // "$221 of $424", "$99 ahead", "Costs about $105"
  figureNote: string // "in credits a year covers the $325 fee"
  // Dollars a year in credits: a bar to `max`, filled to `fill`, marked
  // where they make up the gap to the best no-fee card.
  meter: { max: number; mark: number; fill: number; maxLabel: string } | null
  rows: FeeVerdictRow[]
  typical: string // "A year, on typical spending of about $870 a month on …"
  counted: string[]
  sentence: string // the answer in one sentence, for search_cards
  // Its figure in a few words, as `sentence` says it: "Costs about $221 a
  // year more than the best no-fee card".
  headline: string
  net: number // dollars a year against the best no-fee card, as `figure`
  creditsNeeded: number | null // in credits a year to break even
}

export const FEE_VERDICT_TITLE = 'Is the fee worth it?'
export const WHATS_COUNTED = "What's counted"
export const BREAK_EVEN = 'Break even'

// More bonus lines than this are named as its bonus categories.
const NAMED_LINES = 4

const VERDICTS: Record<FeeVerdictKind, string> = {
  worth: 'Worth it',
  not: 'Not worth it',
  even: 'About even',
  'if-credits': 'Worth it if you use the credits',
}

const toneOf = (net: number, even: boolean): FeeVerdictRow['tone'] =>
  even ? 'plain' : net >= 0 ? 'good' : 'weak'

// `held` is the person's own copy of the card, when they hold it: its
// credits count as they marked them.
export function feeVerdict(
  catalog: Catalog,
  w: FeeYear,
  today: string,
  valuations: Wallet['valuations'] = {},
  held: WalletCard | null = null,
): FeeVerdict {
  const { card } = w
  const fee = wholeDollars(card.annual_fee ?? 0)
  const name = shortCardName(card.name)
  const { card: own, best } = w.at(w.typical)
  const at = w.yours ? 'On your spending' : 'At typical spending'
  const leader = catalog.cards.find((c) => c.id === best.cards[0]?.cardId)
  // The one "close to the best card" rule, as a share of the spending, and
  // a gap under ABOUT_EVEN_DOLLARS a year.
  const even = (net: number) => {
    const mine = best.net + net
    const [hi, lo] = mine >= best.net ? [mine, best.net] : [best.net, mine]
    return (
      aboutEvenGap(net) &&
      own.spend > 0 &&
      lo > 0 &&
      isClose((lo / own.spend) * 100, (hi / own.spend) * 100)
    )
  }
  const row = (label: string, net: number): FeeVerdictRow => {
    const e = even(net)
    return { label, value: feeYearResult(net, e), net, tone: toneOf(net, e) }
  }
  const base = own.net - best.net
  const choices = creditChoices(
    catalog,
    card,
    held ?? WalletCardSchema.parse({ id: card.id }),
    today,
    valuations,
  )
    .filter((c) => c.yearly !== null && c.yearly > 0)
    .sort((a, b) => (b.yearly ?? 0) - (a.yearly ?? 0))
    // Mid-sentence names: "the hotel credit", "Uber".
    .map((c) => ({
      ...c,
      name: w.credits?.names[w.credits.creditIds.indexOf(c.id)] ?? c.name,
    }))
  const all = w.credits?.yearly ?? 0
  const needed = base < 0 ? -base : 0
  const allNet = base + all
  const noCreditsFeeIsGap = (net: number, close: boolean) =>
    !close && all <= 0 && net < 0 && wholeDollars(-net) === fee

  const spentOn = w.everywhere
    ? 'on everything'
    : w.lines.length > NAMED_LINES
      ? 'in its bonus categories'
      : `on ${inOrder(w.lines.map(lineWords))}`
  const typical = `A year, on ${w.yours ? 'your' : 'typical'} spending of about ${wholeDollars(w.typical)} a month ${spentOn}.`
  const versus = `the best no-fee card${leader === undefined ? '' : `, the ${shortCardName(leader.name)},`}`
  const counted = whatsCounted(
    catalog,
    w,
    valuations,
    leader?.name ?? null,
    choices,
  )

  if (held !== null) {
    const used = usedCreditsYear(catalog, card, held, today, valuations).yearly
    const net = base + used
    const close = even(net)
    const kind: FeeVerdictKind = close ? 'even' : net >= 0 ? 'worth' : 'not'
    const lead =
      all <= 0
        ? at
        : used > 0
          ? `With the credits you've marked used (${wholeDollars(used)} a year), ${midSentence(at)}`
          : `With no credits marked used, ${midSentence(at)}`
    const feeIsGap =
      !close && used === 0 && all > 0 && wholeDollars(needed) === fee
    const figureNote =
      used > 0
        ? 'a year, with the credits you use'
        : all > 0
          ? 'a year, with no credits marked used'
          : 'a year'
    return {
      kind,
      held: true,
      verdict: `${VERDICTS[kind]} for you`,
      tone: toneOf(net, close),
      figure: feeYearFigure(net),
      figureNote,
      meter:
        all > 0 && needed > 0 && needed <= all
          ? meter(all, needed, Math.min(used, all))
          : null,
      rows: [],
      typical,
      counted,
      headline: headlineOf(net, close),
      sentence: feeIsGap
        ? `${lead} the ${name} earns about the same as ${versus} so its ${fee} fee isn't covered until you mark the credits you use.`
        : noCreditsFeeIsGap(net, close)
          ? `${lead} the ${name} earns about the same as ${versus} so its ${fee} fee isn't covered.`
          : `${lead} the ${name} ${netWords(net, close)} ${versus} after its ${fee} fee.`,
      net,
      creditsNeeded: all > 0 && needed > 0 ? needed : null,
    }
  }

  const close = even(base)
  const kind: FeeVerdictKind = close
    ? 'even'
    : base >= 0
      ? 'worth'
      : all > 0 && (allNet >= 0 || even(allNet))
        ? 'if-credits'
        : 'not'
  const [first] = choices
  const lone =
    choices.length === 1 && first !== undefined
      ? `its ${bareCredit(first.name)} credit`
      : 'its credits'
  if (kind === 'if-credits') {
    const some = middle(choices, needed)
    const none = row('Use none', base)
    const rows: FeeVerdictRow[] = [
      { ...none, value: `${none.value} vs. the best no-fee card` },
      ...(some === null
        ? []
        : [
            row(
              `Use ${creditsNamed(some.map((c) => c.name))}`,
              base + some.reduce((s, c) => s + (c.yearly ?? 0), 0),
            ),
          ]),
      row(choices.length === 1 ? 'Use it' : 'Use them all', allNet),
    ]
    const covers = needed <= all
    const such =
      some === null ? '' : `, such as ${creditsNamed(some.map((c) => c.name))}`
    const sentence =
      wholeDollars(needed) === fee
        ? `${at} the ${name} earns about the same as ${versus} so its ${fee} fee ${covers ? `is covered only if you use that much of its ${wholeDollars(all)} in credits a year${such}` : `comes out about even only if you use all ${wholeDollars(all)} of its credits a year`}.`
        : `${at} the ${name} costs about ${wholeDollars(needed)} a year more than ${versus} after its ${fee} fee, ${covers ? `unless you use about ${wholeDollars(needed)} of its ${wholeDollars(all)} in credits a year${such}` : `and comes out about even if you use all ${wholeDollars(all)} of its credits a year`}.`
    return {
      kind,
      held: false,
      verdict: VERDICTS[kind],
      tone: 'plain',
      figure: covers
        ? `${wholeDollars(needed)} of ${wholeDollars(all)}`
        : `All ${wholeDollars(all)}`,
      figureNote: `in credits a year ${covers ? 'covers' : 'about covers'} the ${fee} fee`,
      meter: covers ? meter(all, needed, 0) : null,
      rows,
      typical,
      counted,
      headline: headlineOf(base, close),
      sentence,
      net: base,
      creditsNeeded: needed,
    }
  }

  // Credits that don't decide it: said beside the figure.
  const aside =
    all <= 0
      ? ''
      : kind === 'not'
        ? `. Still about ${wholeDollars(-allNet)} short with ${lone}`
        : base >= 0
          ? `, even before ${lone}`
          : ''
  return {
    kind,
    held: false,
    verdict: VERDICTS[kind],
    tone: toneOf(base, close),
    figure: feeYearFigure(base),
    figureNote: `a year${aside}`,
    meter: null,
    rows: [],
    typical,
    counted,
    headline: headlineOf(base, close),
    sentence: noCreditsFeeIsGap(base, close)
      ? `${at} the ${name} earns about the same as ${versus} so its ${fee} fee isn't covered.`
      : `${at} the ${name} ${netWords(base, close)} ${versus} after its ${fee} fee${all <= 0 ? '' : kind === 'not' ? `, still about ${wholeDollars(-allNet)} short if you use ${lone}` : base >= 0 ? `, before ${lone}` : ''}.`,
    net: base,
    creditsNeeded: null,
  }
}

// "Uber and Grubhub", but "the hotel credit and the Resy credit" when a
// name isn't a brand on its own ("the hotel credit", "rideshare and taxis").
const bareCredit = (name: string) =>
  name.replace(/^the /, '').replace(/ credit$/, '')

function creditsNamed(names: string[]): string {
  const bare = names.map(bareCredit)
  return bare.some((n) => /^[a-z]/.test(n))
    ? inOrder(bare.map((n) => `the ${n} credit`))
    : inOrder(bare)
}

const meter = (max: number, mark: number, fill: number) => ({
  max: Math.round(max),
  mark: Math.round(mark),
  fill: Math.round(fill),
  maxLabel: wholeDollars(max),
})

// "nets about $99 a year more than", "costs about $105 a year more than",
// "comes out about even with"
function netWords(net: number, close: boolean): string {
  if (close) return 'comes out about even with'
  return net >= 0
    ? `nets about ${wholeDollars(net)} a year more than`
    : `costs about ${wholeDollars(-net)} a year more than`
}

const headlineOf = (net: number, close: boolean) =>
  `${capitalize(netWords(net, close))} the best no-fee card`

// The biggest credits first until they make up `needed`; null when that
// takes every one of them (the "Use them all" row says it).
function middle<T extends { yearly: number | null }>(
  choices: T[],
  needed: number,
): T[] | null {
  const some: T[] = []
  let sum = 0
  for (const c of choices) {
    if (sum >= needed) break
    some.push(c)
    sum += c.yearly ?? 0
  }
  return sum < needed || some.length >= choices.length ? null : some
}

// Behind "What's counted": what it's compared with, at what point values,
// on what spending.
function whatsCounted(
  catalog: Catalog,
  w: FeeYear,
  valuations: Wallet['valuations'],
  leader: string | null,
  choices: { name: string; yearly: number | null }[],
): string[] {
  const { card } = w
  const kind = card.business ? 'business' : 'personal'
  const { centsPerUnit } = currencyValuation(
    catalog,
    { valuations },
    card.currency,
  )
  const saved =
    card.currency !== 'cash' && valuations[card.currency] !== undefined
  const membership = w.at(w.typical).card.membershipFees > 0
  const yearly = yearlyPointsCounted(catalog, card)
  const credits = choices.map((c) => `${c.name} ${wholeDollars(c.yearly ?? 0)}`)
  const onlyIf = w.credits === null ? '' : creditsOnlyIf(w.credits, true)
  return [
    `Compared with ${leader === null ? 'the best no-fee card' : `the ${shortCardName(leader)}, the best`} of ${String(w.rivals)} no-fee ${kind} cards that need no membership, on the same spending.`,
    card.currency === 'cash'
      ? 'Cash back at face value.'
      : `${currencyName(catalog, card.currency)} at ${num(centsPerUnit)}¢ each, ${saved ? 'your saved value' : "earnrate's default"}.`,
    `${w.yours ? 'Your spending' : 'The spending'} is ${feeWorthMix(w)}, the same every month.`,
    feeWorthSites(w),
    credits.length === 0
      ? ''
      : `Credits at face value: ${inOrder(credits)}.${onlyIf === '' ? '' : ` ${onlyIf}`}`,
    w.unvaluedNights.length === 0
      ? ''
      : w.held
        ? `Its ${FREE_NIGHT_NAME} isn't counted until you say what it's worth to you.`
        : `Its ${FREE_NIGHT_NAME} isn't counted: with no point cap, what it's worth depends on the hotel.`,
    yearly === null ? '' : `It counts ${yearly}.`,
    `The regular ${wholeDollars(card.annual_fee ?? 0)} annual fee${membership ? ', and the membership it needs counted like a fee' : ''}; no welcome bonus or first-year rates.`,
    EARNING_ONLY,
  ].filter((s) => s !== '')
}

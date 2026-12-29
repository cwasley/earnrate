// "Is the fee worth it?" as one answer: a verdict, one yearly figure against
// the best no-fee card at typical spending, and for a card whose credits
// decide it, what using none, some or all of them comes to. The card pages
// on earnrate.dev and in the iPhone app and the card search answer all say
// it; the math is FeeWorth's.
import type { Catalog } from '../schema/catalog.ts'
import { type Wallet, type WalletCard } from '../schema/wallet.ts'
import { yearAhead } from './account-terms.ts'
import { ABOUT_EVEN_DOLLARS } from './compare.ts'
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
  MEMBERSHIP_AS_FEE,
  midSentence,
  num,
  roundCents,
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
  figure: string // "$99 ahead", "Costs about $105"
  figureNote: string // "a year with its credits"
  // With the bar: "$178 of $200 in credits a year matches a no-fee card".
  creditsLine: string | null
  // Dollars a year in credits: a bar to `max`, filled to `fill`, marked
  // where they make up the gap to the best no-fee card.
  meter: { max: number; mark: number; fill: number; maxLabel: string } | null
  rows: FeeVerdictRow[]
  typical: string // "A year, on typical spending of about $870 a month on …"
  counted: string[]
  sentence: string // the answer in one sentence, for search_cards
  // Its figure in a few words, with the credits it counts: "Nets about
  // $203 a year more than the best no-fee card if you use its credits".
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

// The verdict and its figure, the one rule on every surface (Collin's
// calls, 2026-12-09 and 2026-12-11): whole dollars a year, what the card
// earns beyond the alternative plus the credits counted less its fee, and
// the verdict follows that figure alone. "Worth it if you use the credits"
// is a card counted with every one of its credits that isn't worth it
// without them.
export type FeeCall = {
  kind: 'worth' | 'not' | 'even'
  ifCredits: boolean
  net: number // whole dollars a year
}

const feeKind = (dollars: number): FeeCall['kind'] =>
  dollars >= ABOUT_EVEN_DOLLARS
    ? 'worth'
    : dollars <= -ABOUT_EVEN_DOLLARS
      ? 'not'
      : 'even'

export function feeCall(
  extra: number,
  credits: number,
  fee: number,
  everyCredit: boolean,
): FeeCall {
  const earned = Math.round(extra)
  const net = earned + Math.round(credits) - Math.round(fee)
  const kind = feeKind(net)
  return {
    kind,
    net,
    ifCredits:
      everyCredit &&
      kind === 'worth' &&
      feeKind(earned - Math.round(fee)) !== kind,
  }
}

// "Worth it if you use the credit", "About even for you"
export function feeCallVerdict(
  call: FeeCall,
  credits: number,
  forYou: boolean,
): string {
  if (call.ifCredits)
    return `Worth it if you use the ${credits === 1 ? 'credit' : 'credits'}`
  return `${VERDICTS[call.kind]}${forYou ? ' for you' : ''}`
}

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
  // What it earns beyond the best no-fee card before its fee, as the
  // iPhone's spending levels count it.
  const extra = roundCents(own.net - best.net + (card.annual_fee ?? 0))
  const callOf = (credits: number, every = false) =>
    feeCall(extra, credits, card.annual_fee ?? 0, every)
  const row = (label: string, call: FeeCall): FeeVerdictRow => {
    const e = call.kind === 'even'
    return {
      label,
      value: feeYearResult(call.net, e),
      net: call.net,
      tone: toneOf(call.net, e),
    }
  }
  const choices = creditChoices(
    catalog,
    card,
    held && yearAhead(catalog, card, held, today),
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
  const n = choices.length
  const all = choices.reduce((s, c) => s + (c.yearly ?? 0), 0)
  const none = callOf(0)
  // Whole dollars a year in credits that make up the gap.
  const needed = none.net < 0 ? -none.net : 0
  const noCreditsFeeIsGap = (call: FeeCall) =>
    call.kind !== 'even' &&
    n === 0 &&
    call.net < 0 &&
    wholeDollars(-call.net) === fee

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
  // "its $300 credit", "$424 in credits"
  const allCredits = (its: boolean) =>
    n === 1
      ? `its ${wholeDollars(all)} credit`
      : `${its ? 'its ' : ''}${wholeDollars(all)} in credits`
  const creditsLine = (shown: boolean) =>
    shown
      ? `${wholeDollars(needed)} of ${allCredits(false)} a year matches a no-fee card`
      : null

  if (held !== null) {
    const used = usedCreditsYear(catalog, card, held, today, valuations).yearly
    const call = callOf(used)
    const { net } = call
    const close = call.kind === 'even'
    const lead =
      n === 0
        ? at
        : used > 0
          ? `With the credits you've marked used (${wholeDollars(used)} a year), ${midSentence(at)}`
          : `With no credits marked used, ${midSentence(at)}`
    const feeIsGap =
      !close && used === 0 && n > 0 && wholeDollars(needed) === fee
    const figureNote =
      used > 0
        ? 'a year, with the credits you use'
        : n > 0
          ? 'a year, with no credits marked used'
          : 'a year'
    const meterShown = n > 0 && needed > 0 && needed <= all
    return {
      kind: call.kind,
      held: true,
      verdict: feeCallVerdict(call, n, true),
      tone: toneOf(net, close),
      figure: feeYearFigure(net),
      figureNote,
      creditsLine: creditsLine(meterShown),
      meter: meterShown ? meter(all, needed, Math.min(used, all)) : null,
      rows: [],
      typical,
      counted,
      headline: headlineOf(
        net,
        close,
        used > 0 ? ' counting the credits you use' : '',
      ),
      sentence: feeIsGap
        ? `${lead} the ${name} earns about the same as ${versus} so its ${fee} fee isn't covered until you mark the credits you use.`
        : noCreditsFeeIsGap(call)
          ? `${lead} the ${name} earns about the same as ${versus} so its ${fee} fee isn't covered.`
          : `${lead} the ${name} ${netWords(net, close)} ${versus} after its ${fee} fee.`,
      net,
      creditsNeeded: n > 0 && needed > 0 ? needed : null,
    }
  }

  // A card not held: counted with every credit, as the iPhone opens it.
  const call = callOf(all, n > 0)
  const { net } = call
  const close = call.kind === 'even'
  const kind: FeeVerdictKind = call.ifCredits ? 'if-credits' : call.kind
  const [first] = choices
  // A name of a word or two, "its Hilton credit"; else "its credit".
  const lone =
    n === 1 && first !== undefined
      ? bareCredit(first.name).split(' ').length <= 2
        ? `its ${bareCredit(first.name)} credit`
        : 'its credit'
      : 'its credits'
  // Credits that change the verdict get a row each for using none, the
  // biggest until the gap is made up, and all, and the bar.
  const decided = n > 0 && none.kind !== call.kind
  const meterShown = decided && needed > 0 && needed <= all
  const some = decided ? middle(choices, needed) : null
  const rows: FeeVerdictRow[] = decided
    ? [
        (({ value, ...r }) => ({
          ...r,
          value: `${value} vs. the best no-fee card`,
        }))(row('Use none', none)),
        ...(some === null
          ? []
          : [
              row(
                `Use ${creditsNamed(some.map((c) => c.name))}`,
                callOf(some.reduce((s, c) => s + (c.yearly ?? 0), 0)),
              ),
            ]),
        row(n === 1 ? 'Use it' : 'Use them all', call),
      ]
    : []
  const such =
    some === null ? '' : `, such as ${creditsNamed(some.map((c) => c.name))}`
  const them = n === 1 ? 'it' : 'them'
  // Its figure first, as the headline says it.
  const ahead = `${at} the ${name} nets about ${wholeDollars(net)} a year more than ${versus} after its ${fee} fee if you use ${lone}`
  const sentence =
    n === 0
      ? noCreditsFeeIsGap(call)
        ? `${at} the ${name} earns about the same as ${versus} so its ${fee} fee isn't covered.`
        : `${at} the ${name} ${netWords(net, close)} ${versus} after its ${fee} fee.`
      : kind === 'if-credits'
        ? none.kind === 'even'
          ? `${ahead}, and comes out about even without ${them}.`
          : wholeDollars(needed) === fee
            ? `${ahead}. On earning alone it matches that card, so you'd need to use the fee's worth of ${allCredits(true)} a year${such}.`
            : `${ahead}. It costs about ${wholeDollars(needed)} a year more without ${them}, so it takes about ${wholeDollars(needed)} of ${allCredits(true)} a year${such === '' ? '' : `${such},`} to come out even.`
        : kind === 'even'
          ? none.kind === 'even'
            ? `${at} the ${name} comes out about even with ${versus} after its ${fee} fee, with or without ${lone}.`
            : `${at} the ${name} comes out about even with ${versus} after its ${fee} fee if you use ${lone}, and costs about ${wholeDollars(needed)} a year more if you don't.`
          : kind === 'worth'
            ? `${ahead}, and about ${wholeDollars(none.net)} if you don't.`
            : `${at} the ${name} costs about ${wholeDollars(-net)} a year more than ${versus} after its ${fee} fee, even if you use ${lone}.`
  return {
    kind,
    held: false,
    verdict: feeCallVerdict(call, n, false),
    tone: call.ifCredits ? 'plain' : toneOf(net, close),
    figure: feeYearFigure(net),
    figureNote:
      n === 0
        ? 'a year'
        : kind === 'not'
          ? `a year, even with ${lone}`
          : `a year with ${lone}`,
    creditsLine: creditsLine(meterShown),
    meter: meterShown ? meter(all, needed, 0) : null,
    rows,
    typical,
    counted,
    headline: headlineOf(
      net,
      close,
      n === 0 ? '' : `${kind === 'not' ? ' even' : ''} if you use ${lone}`,
    ),
    sentence,
    net,
    creditsNeeded: n > 0 && needed > 0 ? needed : null,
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

const headlineOf = (net: number, close: boolean, counted: string) =>
  `${capitalize(netWords(net, close))} the best no-fee card${counted}`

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
    `The regular ${wholeDollars(card.annual_fee ?? 0)} annual fee${membership ? `, and ${MEMBERSHIP_AS_FEE}` : ''}; no welcome bonus or first-year rates.`,
    EARNING_ONLY,
  ].filter((s) => s !== '')
}

import type { Catalog } from '../schema/catalog.ts'
import type { Wallet } from '../schema/wallet.ts'
import {
  cardChangesUrl,
  changeSeen,
  changeWhat,
  datedChanges,
  type DatedChange,
  HOLDER_NEWS_DAYS,
  holderChangeText,
  holderFixesAcrossText,
  holderFixesText,
  holderNews,
} from './changes.ts'
import { addDays, currentPeriodEnd, daysBetween } from './periods.ts'
import {
  activationOpensText,
  CAP_PERIODS,
  capitalize,
  choiceName,
  pickCalled,
  FREE_NIGHT_NAME,
  listedFew,
  nearDate,
  askCreditText,
  creditCalled,
  enrollCreditRow,
  enrollCreditText,
  introEndsText,
  listed,
  aMoney,
  money,
  shortDate,
  siteFirst,
  renewalText,
  useCreditText,
  wholeDollars,
  monthYear,
  possessive,
  capNamed,
  quarterName,
  setUpCreditText,
  periodKeyWords,
} from './text.ts'
import { bonusPace } from './held-text.ts'
import {
  chooseAskFrom,
  lateBusinessDays,
  lateStartRow,
  lateStartText,
  changeMonthsNow,
  countsFromActivationText,
  nextChooseWindow,
  notBackdatedRate,
} from './dated-actions.ts'
import { milestonePays } from './milestones.ts'
import { renewalCheck, renewalDue, type Spending } from './renewal.ts'
import { effectiveMemberships, pickRate } from './memberships.ts'
import { creditLabel, optionName } from './rule-text.ts'
import {
  activationsDue,
  type CreditSummary,
  walletSummary,
  type WalletSummary,
} from './wallet-summary.ts'
import { picksWaiting, walletForYear } from './wallet-on.ts'

// Node-free: earnrate.dev builds the same list from its browser wallet.

const issuerLabel = (catalog: Catalog, id: string) =>
  catalog.issuers.find((i) => i.id === id)?.name ?? id

export type ChecklistItem = {
  kind:
    | 'activate'
    | 'pick'
    | 'cap'
    | 'bonus'
    | 'milestone'
    | 'rotation'
    | 'intro'
    | 'credit'
    | 'enroll'
    | 'renewal'
    | 'change'
    | 'bonus-again'
  cardId: string
  // Tells apart a card's items of the same kind and date (two credits).
  ref?: string
  text: string
  due: string | null // YYYY-MM-DD: the deadline, or when a cap resets
  url?: string // where a change came from, also at the end of its text
}

// The same item in a few words, for a list with one button a row
// (earnrate.dev's to-do): what to do, the card apart, a date and an amount.
// Only `checklistRows` gives it; Claude and the CLI get the sentences.
export type ChecklistRow = {
  setupIds?: string[]
  title: string // "Use Dunkin' credit"
  card: string
  when: string | null // "by Nov 30", "resets Jan 1"
  amount: string | null // "$7 left", "$2,100 to go"
  button: string | null // what the row's button says: "Mark used"
  url?: string // where the button goes, when it's a link
  next?: true // its picks are next quarter's (nextPicks), not this one's
  note?: true // earnrate's own corrections: nothing to do
  // YYYY-MM-DD: a bonus that pays only from the day it's activated starts
  // then, so activating after it loses days. Set only while it's ahead.
  starts?: string
}

export type ChecklistRowItem = ChecklistItem & { row: ChecklistRow }

// An activation the issuer hasn't opened yet: the iPhone app's to-do and the
// Apple Wallet pass leave it off until the day it opens.
export const activationNotOpen = (item: ChecklistRowItem, today: string) =>
  item.kind === 'activate' &&
  item.row.when?.startsWith('from ') === true &&
  item.due !== null &&
  item.due > today

const issuerOf = (catalog: Catalog, id: string) =>
  catalog.issuers.find((i) => i.id === id)?.name ?? id

// "Uber credit", "Lululemon, Resy and 4 more credits", "Uber credit and
// anniversary free night": for a row, so long lists are cut short.
function creditsNamed(names: string[], nights = 0): string {
  const few = listedFew(names)
  const credits =
    names.length === 0
      ? []
      : [`${few} ${names.length === 1 ? 'credit' : 'credits'}`]
  return listed([...credits, ...(nights === 0 ? [] : [FREE_NIGHT_NAME])])
}

// "5% and 2% categories", "top category": a choice already named for its
// category isn't followed by "categories" again.
function pickWhat(names: string[]): string {
  const [only] = names
  if (names.length === 1 && only !== undefined && / category$/.test(only))
    return only
  return `${listed(names)} categories`
}

// What the wallet's cards need this period, soonest first: bonuses to
// activate, categories to pick, caps running low, welcome bonuses to finish,
// merchant credits to enroll in or use, and rotating categories the issuer
// hasn't posted yet; then, newest first, the issuers' recent changes to the
// cards and earnrate's corrections to them.
export function checklist(
  ...args: Parameters<typeof checklistRows>
): ChecklistItem[] {
  return checklistRows(...args).map(({ row: _row, ...item }) => item)
}

// The checklist with each item's row.
export function checklistRows(
  catalog: Catalog,
  wallet: Wallet,
  today: string,
  summary: WalletSummary = walletSummary(catalog, wallet, today),
  // A shorter card name than the issuer's full one, where the caller has it.
  shortName?: (cardId: string) => string,
  // For the renewal check; typical amounts when not given.
  spending?: Spending,
): ChecklistRowItem[] {
  const items: ChecklistRowItem[] = []
  const names = new Map<string, string>()
  const has = effectiveMemberships(
    catalog,
    wallet.memberships,
    wallet.cards.map((c) => c.id),
  )
  for (const held of wallet.cards) {
    const card = catalog.cards.find((c) => c.id === held.id)
    const s = summary.cards.find((c) => c.cardId === held.id)
    if (!card || !s) continue
    const name = s.checkoutLabel ?? shortName?.(card.id) ?? s.cardName
    names.set(card.id, name)
    const row = (
      title: string,
      button: string | null,
      when: string | null = null,
      amount: string | null = null,
    ): ChecklistRow => ({ title, card: name, when, amount, button })
    const near = (date: string) => nearDate(date, today)

    for (const a of activationsDue(catalog, card, held, today)) {
      const starts =
        a.from !== null && a.from > today
          ? ` (it starts ${shortDate(a.from)})`
          : ''
      const opens =
        a.activateFrom !== null && a.activateFrom > today
          ? a.activateFrom
          : null
      const quarter =
        a.from !== null && a.to !== null ? quarterName(a.from, a.to) : null
      const title = `Activate ${quarter !== null && (opens !== null || (a.from !== null && a.from > today)) ? `${quarter} ` : ''}bonus: ${listedFew(a.parts)}`
      const opensText =
        opens === null
          ? null
          : activationOpensText(name, a.where, opens, {
              from: a.from,
              to: a.to,
              by: a.activateBy,
            })
      const due =
        opens ??
        a.activateBy ??
        (a.from !== null && a.from > today ? a.from : a.to)
      // Activating late loses the days before: say to do it early.
      const ahead = a.from !== null && a.from > today ? a.from : null
      const rate = notBackdatedRate(catalog, card, a, held, today)
      if (rate !== null) {
        const counts = countsFromActivationText(rate)
        const open =
          a.activateBy === null
            ? ''
            : ` (activation is open through ${shortDate(a.activateBy)})`
        items.push({
          kind: 'activate',
          cardId: card.id,
          text:
            opensText !== null
              ? `${opensText} ${capitalize(counts)}.`
              : ahead !== null
                ? `Activate ${possessive(name)} bonus ${a.where} before it starts ${shortDate(ahead)}: ${counts}${open}.`
                : `Activate ${possessive(name)} bonus ${a.where} now: ${counts}${open}.`,
          due,
          row: {
            ...row(
              title,
              'Activate',
              opens !== null
                ? `from ${near(opens)}`
                : ahead !== null
                  ? `before ${near(ahead)}`
                  : 'now',
              `${rate} from the day you activate`,
            ),
            ...(ahead === null ? {} : { starts: ahead }),
          },
        })
        continue
      }
      items.push({
        kind: 'activate',
        cardId: card.id,
        text:
          opensText ??
          `Activate ${possessive(name)} bonus ${a.where}${a.activateBy === null ? '' : ` by ${shortDate(a.activateBy)}`}${starts}.`,
        due,
        row: row(
          title,
          'Activate',
          opens !== null
            ? `from ${near(opens)}`
            : a.activateBy === null
              ? null
              : `by ${near(a.activateBy)}`,
        ),
      })
    }

    const picked = (id: string) => s.chosen?.picks[id] !== undefined
    const current = s.chosen?.current === true
    const waiting = picksWaiting(card, held, today)
    const unpicked = card.choices.filter(
      (c) =>
        !c.default &&
        !(current && picked(c.id)) &&
        !(waiting?.now && waiting.picks[c.id]) &&
        c.period !== 'until_changed',
    )
    const [first] = unpicked
    // Picks made at the issuer in a window before each quarter: the window's
    // last day, and once it's past, that late picks start later.
    const ahead = nextChooseWindow(catalog, card.id, today)
    const late = lateBusinessDays(catalog, card.id)
    // Each choice has picks for next quarter, none since dropped by the bank.
    const nextPicked =
      waiting?.now === false &&
      card.choices.every(
        (c) =>
          c.default !== undefined ||
          c.period === 'until_changed' ||
          (waiting.picks[c.id] && !waiting.dropped.includes(c.id)),
      )
    if (first) {
      const due =
        first.period === 'until_changed'
          ? null
          : currentPeriodEnd(first.period, today, null)
      const what = pickWhat(unpicked.map((c) => choiceName(c.id)))
      const automatic = unpicked.every((c) => c.automatic)
      const chooseLate =
        !automatic && first.period === 'quarter' && late !== null
      items.push({
        kind: 'pick',
        cardId: card.id,
        text: automatic
          ? `Set ${possessive(name)} ${what} for this ${first.period.replace('_', ' ')}: ${issuerOf(catalog, card.issuer)} gives the bonus where you spend the most. Until you say where, answers for one purchase count the everyday rate.`
          : chooseLate
            ? `Pick ${possessive(name)} ${what} for this quarter; until then they earn the everyday rate. If you haven't chosen them at ${issuerOf(catalog, card.issuer)} yet, choose them there now: ${lateStartText(late)}.`
            : `Pick ${possessive(name)} ${what} for this ${first.period.replace('_', ' ')}; until then they earn the everyday rate.`,
        due,
        // Most people chose at the issuer on time and only need to say so
        // here, so the short row stays neutral.
        row: row(
          `${automatic ? 'Set' : 'Pick'} ${what}`,
          automatic ? 'Set' : 'Pick',
          `this ${first.period.replace('_', ' ')}`,
          null,
        ),
      })
    }
    if (ahead !== null && !nextPicked) {
      const at = issuerOf(catalog, card.issuer)
      const title = `Choose next quarter's categories at ${at}`
      if (today >= chooseAskFrom(ahead) && today <= ahead.by)
        items.push({
          kind: 'pick',
          cardId: card.id,
          text: `Choose ${possessive(name)} categories for next quarter at ${at} by ${shortDate(ahead.by)}, its last day to choose them. Pick them here too. They start ${shortDate(ahead.quarterStart)}.`,
          due: ahead.by,
          row: { ...row(title, 'Pick', `by ${near(ahead.by)}`), next: true },
        })
      else if (today > ahead.by)
        items.push({
          kind: 'pick',
          cardId: card.id,
          text: `${possessive(at)} last day to choose ${possessive(name)} categories for next quarter was ${shortDate(ahead.by)}. If you haven't chosen them, choose them there now: ${lateStartText(ahead.lateBusinessDays)}. Pick them here too.`,
          due: addDays(ahead.quarterStart, -1),
          row: {
            ...row(title, 'Pick', 'now', lateStartRow(ahead.lateBusinessDays)),
            next: true,
          },
        })
    } else if (ahead === null && !first) {
      // Picks made at the issuer: near the period's end, a reminder to make
      // next period's there. No button, since a pick saved in earnrate now
      // would replace this period's.
      const ending = card.choices.find(
        (c) =>
          c.period !== 'until_changed' && !c.default && !c.automatic && current,
      )
      const end =
        ending === undefined || ending.period === 'until_changed'
          ? null
          : currentPeriodEnd(ending.period, today, null)
      if (ending && end !== null && daysBetween(today, end) <= 14) {
        const period = ending.period.replace('_', ' ')
        const at = issuerOf(catalog, card.issuer)
        items.push({
          kind: 'pick',
          cardId: card.id,
          text: `Choose ${possessive(name)} categories for next ${period} at ${at} by ${shortDate(end)}. Then pick them here on ${shortDate(addDays(end, 1))}.`,
          due: end,
          row: row(
            `Choose next ${period}'s categories at ${at}`,
            null,
            `by ${near(end)}`,
          ),
        })
      }
    }

    // A kept pick the issuer lets the cardholder change only in some months:
    // in one of them, a row with nothing to tap, folded into the assumed
    // pick's row when there's one.
    const changeable = changeMonthsNow(catalog, card.id, today)
    const assumed = card.choices.filter((c) => c.default && !picked(c.id))
    for (const c of changeable) {
      const choice = card.choices.find((x) => x.id === c.choice)
      const picks = s.chosen?.picks[c.choice]
      if (!choice || assumed.includes(choice) || picks === undefined) continue
      const what = choiceName(choice.id)
      const now = listed(
        picks.map((o) => optionName(catalog, card, c.choice, o)),
      )
      items.push({
        kind: 'pick',
        cardId: card.id,
        ref: `${c.choice}.change-months`,
        text: `${c.months} is the only month ${possessive(name)} ${what} can be changed. It's ${now} here, kept until you change it; if you change it, change it here too.`,
        due: null,
        row: row(
          `${capitalize(what)} changes only in ${c.months}`,
          null,
          null,
          `now ${now}`,
        ),
      })
    }
    const changeNote = changeable.find((c) =>
      assumed.some((a) => a.id === c.choice),
    )
    // A pick earnrate assumes because none was saved: worth confirming.
    if (assumed.length > 0) {
      const rates = assumed.map((c) =>
        pickRate(catalog, card, c.id, has, today),
      )
      const tiers = [
        ...new Set(
          rates.flatMap((r) => (r.withYour === null ? [] : r.withYour)),
        ),
      ]
      const which = pickCalled(listed(rates.map((r) => r.rate)))
      items.push({
        kind: 'pick',
        cardId: card.id,
        text: `${possessive(name)} ${which}${tiers.length === 0 ? '' : `, ${listed(tiers)},`} is assumed to be ${listed(assumed.flatMap((c) => (c.default ?? []).map((o) => optionName(catalog, card, c.id, o))))}; set it if ${assumed.every((c) => c.automatic) ? 'you expect another to have the most spending' : 'you picked something else'}.${changeNote === undefined ? '' : ` ${changeNote.months} is the only month it can be changed.`}`,
        due: null,
        row: row(
          `Check ${which}`,
          assumed.every((c) => c.automatic) ? 'Set' : 'Pick',
          null,
          `assumed ${listed(assumed.flatMap((c) => (c.default ?? []).map((o) => optionName(catalog, card, c.id, o))))}`,
        ),
      })
    }

    for (const cap of s.caps) {
      // Only caps nearly used up: the rest aren't something to do.
      if (cap.remaining === null || cap.remaining > cap.amount * 0.25) continue
      const resets = cap.until === null ? null : addDays(cap.until, 1)
      items.push({
        kind: 'cap',
        cardId: card.id,
        text:
          cap.remaining === 0
            ? `${capNamed(possessive(name), cap.label)} is used up${resets === null ? '' : ` until ${shortDate(resets)}`}; another card may earn more there.`
            : `${name}: ${money(cap.remaining)} left of ${money(cap.amount)} ${CAP_PERIODS[cap.period]} at the bonus rate on ${cap.label}.`,
        due: cap.until,
        row: row(
          `${capitalize(capNamed('', cap.label).trim())} ${cap.remaining === 0 ? 'used up' : 'nearly used'}`,
          null,
          resets === null ? null : `resets ${near(resets)}`,
          cap.remaining === 0 ? null : `${money(cap.remaining)} left`,
        ),
      })
    }

    for (const m of s.milestones) {
      // Like caps: only once at least 75% of the way there.
      if (!m.tracked || m.spent < m.spend * 0.75 || m.spent >= m.spend) continue
      items.push({
        kind: 'milestone',
        cardId: card.id,
        text: `${name}: ${money(m.spent)} of ${wholeDollars(m.spend)} spent toward ${milestonePays(m)}; ${money(m.spend - m.spent)} to go${m.until === null ? '' : ` by ${shortDate(m.until)}`}.`,
        due: m.until,
        row: row(
          `Spend for ${milestonePays(m)}`,
          null,
          m.until === null ? null : `by ${near(m.until)}`,
          `${money(m.spend - m.spent)} to go`,
        ),
      })
    }

    const toAsk = s.credits.filter(
      (c) => !c.enroll && !c.confirmed && !c.skipped,
    )
    // A night with no cap counts only at a value the user gives: not asked.
    const nightsToAsk = s.freeNights.filter(
      (n) =>
        !n.confirmed && !n.skipped && (n.value !== null || n.ownValue !== null),
    )
    if (toAsk.length + nightsToAsk.length > 0) {
      const asked = toAsk.map((c) => {
        const credit = card.credits.find((x) => x.id === c.id)
        return siteFirst(credit ? creditLabel(catalog, credit) : c.name)
      })
      items.push({
        kind: 'enroll',
        cardId: card.id,
        ref: [...toAsk, ...nightsToAsk].map((c) => c.id).join(','),
        text: askCreditText(name, asked, nightsToAsk.length),
        due: null,
        row: row(
          `Do you use the ${creditsNamed(asked, nightsToAsk.length)}?`,
          'Answer',
        ),
      })
    }
    // One item per way the issuer has them set up: enrolled in, activated,
    // or activated with a membership (DashPass).
    const toEnroll = new Map<string, CreditSummary[]>()
    for (const c of s.credits)
      if (!c.enrolled && !c.skipped && !c.listed) {
        const key = `${c.setup.verb} ${c.setup.with ?? ''}`
        toEnroll.set(key, [...(toEnroll.get(key) ?? []), c])
      }
    for (const group of toEnroll.values()) {
      const setup = group[0]?.setup
      const named = enrollCreditRow(
        creditsNamed(group.map((c) => c.name)),
        setup,
      )
      items.push({
        kind: 'enroll',
        cardId: card.id,
        ref: group.map((c) => c.id).join(','),
        text: enrollCreditText(
          name,
          group.map((c) => c.name),
          setup,
          issuerOf(catalog, card.issuer),
        ),
        due: null,
        row: {
          ...row(named.text, named.button),
          setupIds: group.map((c) => c.id),
        },
      })
    }
    for (const c of s.credits) {
      const on = card.credits.find((x) => x.id === c.id)?.listed?.on
      if (c.enrolled || c.skipped || on === undefined) continue
      items.push({
        kind: 'enroll',
        cardId: card.id,
        ref: c.id,
        text: setUpCreditText(
          name,
          issuerOf(catalog, card.issuer),
          c,
          on,
          (card.annual_fee ?? 0) > 0,
        ),
        due: null,
        row: {
          ...row(`Set up ${creditsNamed([c.name])}`, 'Set up'),
          setupIds: [c.id],
        },
      })
    }
    for (const c of s.credits) {
      if (!c.enrolled || c.skipped || c.subscription) continue
      // One that needs no enrolling shows once the cardholder says they use
      // it or uses it, so a card's every credit isn't a to-do for someone
      // who never shops there.
      if (
        c.left !== null &&
        c.left > 0 &&
        (c.enroll || c.tracked || c.confirmed)
      )
        items.push({
          kind: 'credit',
          cardId: card.id,
          ref: c.id,
          text: useCreditText(name, c, c.left),
          due: c.until,
          row: row(
            `Use ${creditCalled(c)}`,
            'Mark used',
            c.until === null
              ? c.by
                ? 'now'
                : null
              : (c.by ?? `by ${near(c.until)}`),
            `${money(c.left)} left`,
          ),
        })
    }

    const b = s.bonus
    const pace = b ? bonusPace(b, today) : null
    if (b && pace && b.remaining !== null && b.deadline !== null) {
      items.push({
        kind: 'bonus',
        cardId: card.id,
        text: `${possessive(name)} welcome bonus: ${pace.text}`,
        due: b.deadline,
        row: row(
          'Spend for the welcome bonus',
          null,
          `by ${near(b.deadline)}`,
          `${money(b.remaining)} to go`,
        ),
      })
    }

    const quarterEnd = currentPeriodEnd('quarter', today, null)
    if (
      s.intro?.state === 'active' &&
      s.intro.until !== null &&
      quarterEnd !== null &&
      s.intro.until <= quarterEnd
    )
      items.push({
        kind: 'intro',
        cardId: card.id,
        text: introEndsText(name, s.intro.days, s.intro.until),
        due: s.intro.until,
        row: row(
          'First-year rate ending',
          null,
          `after ${near(s.intro.until)}`,
        ),
      })

    const due = (card.annual_fee ?? 0) > 0 ? renewalDue(held, today) : null
    if (due !== null) {
      const now = walletForYear(catalog, wallet, due, today)
      const r = renewalCheck(catalog, now, card, due, spending, true, today)
      items.push({
        kind: 'renewal',
        cardId: card.id,
        text: renewalText(name, issuerLabel(catalog, card.issuer), r),
        due,
        row: row(
          `Renews with ${aMoney(r.fee)} fee`,
          'Review',
          `around ${near(due)}`,
        ),
      })
    }

    if (s.rotationGap !== null) {
      items.push({
        kind: 'rotation',
        cardId: card.id,
        text: `${possessive(name)} ${periodKeyWords(s.rotationGap)} categories aren't out yet; earnrate adds them once ${issuerOf(catalog, card.issuer)} posts them.`,
        due: null,
        row: row(
          `${periodKeyWords(s.rotationGap)} categories not out yet`,
          null,
        ),
      })
    }
  }
  // A card the person used to have whose repeat-bonus wait ends within
  // BONUS_AGAIN_DAYS, or ends this month: said once a card, however many
  // times it's in the history (each entry gives the same answer), and never
  // as advice to apply.
  const said = new Set<string>()
  for (const p of summary.pastCards) {
    const again = p.bonusAgain
    if (again?.from == null || said.has(p.cardId)) continue
    const starts = `${again.from}-01`
    const soon = addDays(today, BONUS_AGAIN_DAYS)
    const thisMonth = again.from === today.slice(0, 7)
    if (!(thisMonth || (again.state === 'not-yet' && starts <= soon))) continue
    said.add(p.cardId)
    const name = shortName?.(p.cardId) ?? p.cardName
    const issuer = issuerOf(
      catalog,
      catalog.cards.find((c) => c.id === p.cardId)?.issuer ?? '',
    )
    const ends = `${thisMonth ? 'ends this month' : `ends in ${monthYear(starts)}`}${again.earliest ? ' at the earliest' : ''}`
    items.push({
      kind: 'bonus-again',
      cardId: p.cardId,
      text: `${possessive(name)} welcome bonus: ${possessive(issuer)} wait for it ${ends}, by the card history you gave.`,
      due: starts,
      row: {
        title: 'Its bonus again',
        card: name,
        when: `${again.earliest ? 'no earlier than' : 'from'} ${monthYear(starts)}`,
        amount: null,
        button: 'See the offer',
        url: `https://earnrate.dev/cards/${p.cardId}`,
      },
    })
  }
  return [
    ...items.sort(
      (a, b) =>
        (a.due ?? '9999').localeCompare(b.due ?? '9999') ||
        a.cardId.localeCompare(b.cardId),
    ),
    ...changeItems(catalog, wallet, today, summary, names),
  ]
}

// How far ahead the to-do mentions a past card's bonus coming back.
const BONUS_AGAIN_DAYS = 31

function changeItems(
  catalog: Catalog,
  wallet: Wallet,
  today: string,
  summary: WalletSummary,
  names: Map<string, string>,
): ChecklistRowItem[] {
  const from = addDays(today, -HOLDER_NEWS_DAYS)
  const news = datedChanges(catalog.changes ?? [])
    .filter(
      (d) => holderNews(d.change) && d.date <= today && changeSeen(d) >= from,
    )
    .sort((a, b) => changeSeen(b).localeCompare(changeSeen(a)))
  const dated: { seen: string; item: ChecklistRowItem }[] = []
  const note = (cardId: string | null, title: string): ChecklistRow => ({
    title,
    card: cardId === null ? '' : (names.get(cardId) ?? cardId),
    when: null,
    amount: null,
    button: cardId === null ? null : 'What changed',
    ...(cardId === null ? {} : { url: cardChangesUrl(cardId) }),
    note: true,
  })
  const fixes = new Map<string, DatedChange[]>()
  // A correction made before the card was saved was in its answers from
  // the start.
  const addedOn = new Map(wallet.cards.map((c) => [c.id, c.added]))
  for (const d of news) {
    const ids = (d.change.cards ?? []).filter((id) => names.has(id))
    if (d.change.cause === 'correction') {
      for (const id of ids) {
        const added = addedOn.get(id)
        if (added === undefined || changeSeen(d) > added)
          fixes.set(id, [...(fixes.get(id) ?? []), d])
      }
      continue
    }
    const [cardId] = ids
    if (cardId === undefined) continue
    // A new offer matters to a holder only while a bonus is tracked from the
    // published one, opened before the change.
    if (d.change.field === 'welcome_offer') {
      const b = wallet.cards.find((c) => c.id === cardId)?.bonus
      const open =
        summary.cards.find((c) => c.cardId === cardId)?.bonus?.state === 'open'
      const fromOffer = [b?.spend, b?.by, b?.points, b?.dollars].every(
        (v) => v === undefined,
      )
      if (!b || !open || !fromOffer || b.opened >= changeSeen(d)) continue
    }
    dated.push({
      seen: changeSeen(d),
      item: {
        kind: 'change',
        cardId,
        ref: `${d.version}:${d.change.field ?? ''}`,
        text: holderChangeText(catalog, d),
        due: null,
        ...(d.change.source === undefined ? {} : { url: d.change.source }),
        row: {
          title: capitalize(changeWhat(catalog, d.change)),
          card: names.get(cardId) ?? cardId,
          when: null,
          amount: null,
          button: d.change.source === undefined ? null : 'Details',
          ...(d.change.source === undefined ? {} : { url: d.change.source }),
        },
      },
    })
  }
  const fixed = [...fixes]
  const newestFix = fixed
    .flatMap(([, list]) => list.slice(0, 1))
    .sort((a, b) => changeSeen(b).localeCompare(changeSeen(a)))[0]
  if (fixed.length > 1 && newestFix !== undefined)
    dated.push({
      seen: changeSeen(newestFix),
      item: {
        kind: 'change',
        cardId: fixed[0]?.[0] ?? '',
        ref: 'corrections',
        text: holderFixesAcrossText(fixed.map(([id]) => names.get(id) ?? id)),
        due: null,
        row: note(
          null,
          `Answers for ${listedFew(
            fixed.map(([id]) => names.get(id) ?? id),
            60,
          )} now use corrected terms.`,
        ),
      },
    })
  else
    for (const [cardId, list] of fixed) {
      const [newest] = list
      if (newest === undefined) continue
      dated.push({
        seen: changeSeen(newest),
        item: {
          kind: 'change',
          cardId,
          ref:
            list.length === 1
              ? `${newest.version}:${newest.change.field ?? ''}`
              : 'corrections',
          ...holderFixesText(
            catalog,
            cardId,
            names.get(cardId) ?? cardId,
            list,
          ),
          due: null,
          row: note(
            cardId,
            `Answers for ${names.get(cardId) ?? cardId} now use corrected terms.`,
          ),
        },
      })
    }
  return dated
    .sort((a, b) => b.seen.localeCompare(a.seen))
    .map(({ item }) => item)
}

// An all-day calendar event for each dated action (activations, picks,
// welcome-bonus deadlines, credits to use), with a reminder two days before.
// Built on the device: nothing is sent anywhere.
export function checklistCalendar(
  items: ChecklistItem[],
  stamp: string, // YYYYMMDDTHHMMSSZ
): string {
  const escape = (t: string) =>
    t.replace(/\\/g, '\\\\').replace(/[,;]/g, (c) => `\\${c}`)
  const fold = (line: string) => {
    const parts: string[] = []
    for (let i = 0; i < line.length; i += 73) parts.push(line.slice(i, i + 73))
    return parts.join('\r\n ')
  }
  const day = (d: string) => d.replace(/-/g, '')
  const events = items
    .filter((i) => i.due !== null && i.kind !== 'cap' && i.kind !== 'rotation')
    .flatMap((i) => {
      const due = i.due ?? ''
      return [
        'BEGIN:VEVENT',
        `UID:${i.kind}-${i.cardId}${i.ref === undefined ? '' : `-${i.ref}`}-${due}@earnrate.dev`,
        `DTSTAMP:${stamp}`,
        `DTSTART;VALUE=DATE:${day(due)}`,
        `DTEND;VALUE=DATE:${day(addDays(due, 1))}`,
        fold(`SUMMARY:${escape(i.text)}`),
        'BEGIN:VALARM',
        'TRIGGER:-P2D',
        'ACTION:DISPLAY',
        fold(`DESCRIPTION:${escape(i.text)}`),
        'END:VALARM',
        'END:VEVENT',
      ]
    })
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//earnrate//checklist//EN',
    'CALSCALE:GREGORIAN',
    ...events,
    'END:VCALENDAR',
    '',
  ].join('\r\n')
}

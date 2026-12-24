// "Is it worth it for you?" on a card page, for a card the visitor doesn't
// have: `cardWorthView` next to a no-fee card at `fee_baseline`'s rate, one
// block per monthly amount, built here and switched with radio buttons and
// :has(). A small script remembers the amount, in the entry Next card keeps
// it in, and site/cards/credits.ts counts the credits ticked. A static page
// can't know the visitor's cards, so "Your cards" is a link to /rate, and a
// card they hold shows its yearly fee section instead (fee-worth.ts).
import type { Card } from '../../src/schema/card.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import { FEE_CHECK_COMPARED } from '../../src/engine/fee-check.ts'
import { HOW_RANKED } from '../../src/engine/next-card-text.ts'
import {
  cardWorthBasis,
  cardWorthView,
  worthRuns,
  type CardWorthBasis,
  type CardWorthView,
  type WorthRuns,
} from '../../src/engine/offer-worth.ts'
import {
  againstText,
  WORTH_CREDITS,
  WORTH_TITLE,
} from '../../src/engine/offer-worth-text.ts'
import {
  SPENDING_ASK,
  SPENDING_RANGES,
  SPENDING_ROW,
  spendingAmounts,
  spendingLine,
  type SpendingAmounts,
} from '../../src/engine/spending-range.ts'
import { capitalize } from '../../src/engine/text.ts'
import { EMPTY_WALLET } from '../../src/engine/transient.ts'
import { PAST_TYPICAL } from '../../site/app/spending-rows.ts'
import { offerToday } from '../../site/cards/offer.ts'
import {
  worthNotesHtml,
  worthTilesHtml,
  worthTopHtml,
} from '../../site/cards/worth-html.ts'
import { whenVisitor } from './actions.ts'
import type { PageContext } from './context.ts'
import {
  FEE_ANCHOR,
  feeWorthSection,
  YOUR_CARDS,
  yourCardsHref,
} from './fee-worth.ts'
import { esc } from './site.ts'

// What the page hands its script: one basis per amount, "typical" first.
export type WorthData = {
  offer: string | null
  levels: Record<string, CardWorthBasis>
}

const TYPICAL = 'typical'

type LevelView = { id: string; basis: CardWorthBasis; view: CardWorthView }

type Level = { id: string; spending: SpendingAmounts; runs: WorthRuns }

// Every card is tried beside the same no-fee card, so the runs are shared.
const kept = new WeakMap<Catalog, Map<string, Level[]>>()

function levelsFor({ catalog, today }: PageContext): Level[] {
  const days = kept.get(catalog) ?? new Map<string, Level[]>()
  kept.set(catalog, days)
  const found =
    days.get(today) ??
    [null, ...SPENDING_RANGES].map((range) => {
      const spending = spendingAmounts(catalog, { range: range?.id })
      return {
        id: range?.id ?? TYPICAL,
        spending,
        runs: worthRuns(catalog, EMPTY_WALLET, spending, today),
      }
    })
  days.set(today, found)
  return found
}

// Null for a card closed to applicants, or whose fee isn't on file: its two
// years would count none.
export function worthData(ctx: PageContext, card: Card): WorthData | null {
  const { catalog, today } = ctx
  if (card.annual_fee === undefined) return null
  const levels: Record<string, CardWorthBasis> = {}
  for (const { id, spending, runs } of levelsFor(ctx)) {
    const basis = cardWorthBasis(
      catalog,
      EMPTY_WALLET,
      card.id,
      today,
      spending,
      { runs },
    )
    if (basis === null) return null
    levels[id] = basis
  }
  return { offer: offerToday(catalog, card, today), levels }
}

// Rows equal to a set Next card started with were never the person's own
// (`savedRows` in site/rate/source.ts). The script makes the same key.
const TYPICAL_KEYS = PAST_TYPICAL.map((rows) =>
  rows
    .map((r) => `${r.what}:${String(r.monthly)}`)
    .sort()
    .join(),
)

// Remembers the amount tapped, and shows the one remembered before the page
// paints. A tap on a phone or with a mouse folds the question; arrow keys,
// which pass through each choice, don't. Amounts set by category always win
// over a tap, so with those there's no question.
const RANGE_SCRIPT = `(() => {
  const box = document.currentScript?.previousElementSibling
  if (!box || !box.hasAttribute('data-worth')) return
  const key = 'earnrate:spending-range'
  const ownKey = 'earnrate:spending'
  const typical = ${JSON.stringify(TYPICAL_KEYS)}
  const spend = box.querySelector('[data-worth-spend]')
  const note = box.querySelector('[data-worth-own]')
  const hasOwn = () => {
    try {
      const rows = JSON.parse(localStorage.getItem(ownKey))
      return (
        rows.length > 0 &&
        rows.every((r) => typeof r.what === 'string' && typeof r.monthly === 'number') &&
        !typical.includes(rows.map((r) => r.what + ':' + r.monthly).sort().join())
      )
    } catch {
      return false
    }
  }
  const inputs = [...spend.querySelectorAll('input')]
  const said = (yes) => {
    spend.querySelector('[data-ask]').hidden = yes
    spend.querySelector('[data-said]').hidden = !yes
  }
  const show = () => {
    let saved = null
    try {
      saved = JSON.parse(localStorage.getItem(key))
    } catch {}
    const own = hasOwn()
    spend.hidden = own
    note.hidden = !own
    for (const i of inputs) i.checked = !own && i.value === saved
    const yes = inputs.some((i) => i.checked)
    said(yes)
    spend.open = !yes
  }
  show()
  const say = () => {
    const level = spend.querySelector('input:checked')?.value ?? '${TYPICAL}'
    const top = box.querySelector('[data-worth-top][data-level="' + level + '"]')
    box.querySelector('[data-worth-status]').textContent = ['.worth-title', '.worth-amount']
      .map((part) => top?.querySelector(part)?.textContent)
      .filter(Boolean)
      .join('. ')
  }
  // On the box, so it runs after card-credits.js has counted the tick.
  box.addEventListener('click', (e) => {
    if (e.target.closest('[data-credit]')) say()
  })
  spend.addEventListener('change', (e) => {
    said(true)
    say()
    try {
      localStorage.setItem(key, JSON.stringify(e.target.value))
    } catch {}
  })
  spend.addEventListener('click', (e) => {
    if (e.detail > 0 && e.target.closest('label'))
      setTimeout(() => {
        spend.open = false
      })
  })
  addEventListener('storage', (e) => {
    if (e.key === null || e.key === key || e.key === ownKey) show()
  })
  addEventListener('pageshow', (e) => {
    if (e.persisted) show()
  })
})()`

export function worthSection(ctx: PageContext, card: Card): string {
  const data = worthData(ctx, card)
  if (data === null) return ''
  const levels = Object.entries(data.levels).map(([id, basis]): LevelView => ({
    id,
    basis,
    view: cardWorthView(basis),
  }))
  const [first] = levels
  if (first === undefined) return ''
  const each = (render: (l: LevelView) => string, tag = 'div', what = '') =>
    levels
      .map(
        (l) =>
          `<${tag} class="fee-level" data-level="${esc(l.id)}"${l === first ? ' data-first' : ''}${what}>${render(l)}</${tag}>`,
      )
      .join('')
  const beside = againstText(first.basis.against)?.replace(/^next to /, '')
  const against =
    beside === undefined
      ? ''
      : `<p class="fee-label">${esc(FEE_CHECK_COMPARED)}</p><div class="seg fee-against"><a href="${esc(yourCardsHref(card.id))}">${YOUR_CARDS}</a><span aria-current="true">${esc(capitalize(beside))}</span></div>`
  const top = each(
    ({ basis, view }) =>
      worthTopHtml(view, {
        offer: data.offer,
        assumes:
          basis.spending.kind === 'typical'
            ? spendingLine(basis.spending)
            : null,
      }),
    'div',
    ' data-worth-top',
  )
  const spend = `<details class="fee-more worth-spend" data-worth-spend open><summary><span data-ask>${esc(SPENDING_ASK)}</span><span data-said hidden>${esc(SPENDING_ROW)} ${each(({ basis }) => esc(basis.spending.range === null ? '' : spendingLine(basis.spending)), 'span')}</span></summary><div class="worth-ranges" role="radiogroup" aria-label="${esc(SPENDING_ASK)}">${SPENDING_RANGES.map((r) => `<label><input type="radio" name="worth-range" value="${r.id}" autocomplete="off" />${esc(r.name)}</label>`).join('')}</div></details><p class="fee-note" data-worth-own hidden><a href="${esc(yourCardsHref(card.id))}">${YOUR_CARDS}</a> uses the amounts you set.</p>`
  const { credits } = first.view
  const tiles =
    credits === null
      ? ''
      : `<details class="fee-more"><summary>${esc(WORTH_CREDITS)} <span class="fee-sum" data-worth-sum>${esc(credits.summary)}</span></summary><ul class="worth-credits" data-worth-credits>${worthTilesHtml(first.view)}</ul></details><script type="application/json" data-worth-data>${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`
  const notes = `<details class="fee-more"><summary>${esc(HOW_RANKED)}</summary>${each(({ view }) => worthNotesHtml(view), 'div', ' data-worth-notes')}</details>`
  return `<h2>${esc(WORTH_TITLE)}</h2>${against}<div class="fee-check worth" data-worth>${top}${spend}${tiles}${notes}<p class="visually-hidden" role="status" data-worth-status></p></div><script>${RANGE_SCRIPT}</script>${credits === null ? '' : '<script type="module" src="/card-credits.js"></script>'}`
}

// The section a visitor sees: a card they hold keeps its yearly fee check,
// and a card nobody can apply for shows only that.
export function cardWorthSection(ctx: PageContext, card: Card): string {
  const worth = worthSection(ctx, card)
  if (worth === '') return feeWorthSection(ctx, card)
  return whenVisitor(
    [
      { when: ['none', 'other'], html: worth },
      { when: ['holds'], html: feeWorthSection(ctx, card, false) },
    ],
    card.id,
    FEE_ANCHOR,
  )
}

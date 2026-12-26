// The visitor's own cards on /abroad, as HTML: the engine's trip answer for
// one country, drawn in the browser from the saved wallet.
import { esc } from '../../scripts/pages/site.ts'
import { categoryResolution } from '../../src/merchants/resolve.ts'
import { countryOf } from '../../src/engine/countries.ts'
import { placesLeftOut } from '../../src/engine/protections.ts'
import { ABROAD } from '../../src/engine/recommend.ts'
import {
  confidenceText,
  costsBelowZero,
  foreignFeeText,
  NETWORK_SHORT,
  NONE_USABLE,
  pct,
} from '../../src/engine/text.ts'
import {
  tripPlan,
  type TripCard,
  type TripCoverage,
  type TripPackRow,
} from '../../src/engine/trip.ts'
import { protectionLabel } from '../protection-text.ts'
import { cardArtSvg, cardColor } from '../../src/format/card-art.ts'
import { cardText } from '../../src/format/card-text.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import type { Wallet } from '../../src/schema/wallet.ts'

export const HOW_WORKED_OUT = 'How this is worked out'
export const NO_NETWORK_DATA =
  'earnrate has no data on where each network is taken abroad.'

// "No foreign fee", "3% foreign fee"
const feeWords = (fee: number | null) =>
  foreignFeeText(fee).replace(' transaction', '')

const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// `status` is the answer in a line, for a screen reader.
export function yourCards(
  catalog: Catalog,
  wallet: Wallet,
  country: string,
  today: string,
): { html: string; status: string } {
  const { shortName, cards } = cardText(catalog)
  const plan = tripPlan(catalog, {
    wallet,
    country,
    place: countryOf(country),
    today,
    nameOf: shortName,
  })
  const { best } = plan
  if (best === null)
    return { html: `<p>${esc(NONE_USABLE)}</p>`, status: NONE_USABLE }

  const byName = new Map(
    wallet.cards.flatMap(({ id }) =>
      [cards.get(id)?.name, shortName(id)].flatMap((n) =>
        n ? [[n, id] as const] : [],
      ),
    ),
  )
  const names = [...byName.keys()].sort((a, b) => b.length - a.length)
  // A sentence of the engine's, with the cards it names linked.
  const linked = (s: string) =>
    s
      .split(new RegExp(`(${names.map(escaped).join('|')})(?!\\w)`))
      .map((part, i) => {
        const id = i % 2 === 1 ? byName.get(part) : undefined
        return id === undefined
          ? esc(part)
          : `<a href="/cards/${id}">${esc(part)}</a>`
      })
      .join('')

  const row = (
    card: TripCard,
    rate: { text: string; cost: boolean },
    chips: string[] = [],
  ) =>
    `<li><span class="card-art">${cardArtSvg(cardColor(catalog, card.cardId), 48)}</span><div><span class="row-head"><a class="row-link" href="/cards/${card.cardId}">${esc(card.name)}</a> <span class="rate">${rate.cost ? `<span data-cost>${esc(rate.text)}</span>` : esc(rate.text)}</span></span><span class="muted row-note">${esc(NETWORK_SHORT[card.network] ?? card.network)} · ${esc(feeWords(card.foreignFee))}</span>${chips.length === 0 ? '' : `<ul class="rate-chips">${chips.map((c) => `<li>${c}</li>`).join('')}</ul>`}</div></li>`

  const everyday = (card: TripCard) => ({
    text: card.rate,
    cost: costsBelowZero(card.effectiveReturnPct),
  })
  // The rate shown is the best kind's; another kind at a lower one says its
  // own.
  const packed = ({ card, kinds, backup }: TripPackRow) => {
    const top = Math.max(...kinds.map((k) => k.effectiveReturnPct))
    return row(
      card,
      kinds.length === 0 ? everyday(card) : { text: pct(top), cost: false },
      [
        ...[...kinds]
          .sort((a, b) => b.effectiveReturnPct - a.effectiveReturnPct)
          .map((k) =>
            pct(k.effectiveReturnPct) === pct(top)
              ? esc(k.label)
              : `${esc(k.label)} <b>${esc(pct(k.effectiveReturnPct))}</b>`,
          ),
        ...(backup ? ['<b>Backup</b>'] : []),
      ],
    )
  }
  const pack =
    plan.alsoPack.length === 0 && plan.noBackup === null
      ? ''
      : `<h3>Also pack</h3>${plan.alsoPack.length === 0 ? '' : `<ol class="cards">${plan.alsoPack.map(packed).join('')}</ol>`}${plan.noBackup === null ? '' : `<p class="muted">${esc(plan.noBackup)}</p>`}`

  const rental = (t: TripCoverage): { html: string; how: string[] } => {
    const title = `<h3>${esc(protectionLabel(t.kind, null))} ${esc(t.where ?? '')}</h3>`
    if (t.cardId === null || t.cardName === null || t.note === null)
      return { html: `${title}<p>${linked(t.text)}</p>`, how: [] }
    const { text, lead = '', how = '' } = t.note
    const at = text.indexOf(lead)
    // Any other card's own coverage comes before the lead; the bank's
    // condition comes after it, on either side of what the cover needs.
    const others = text.slice(0, at).trim()
    const condition = text
      .slice(at + lead.length)
      .replace(how, '')
      .trim()
    const said = condition === '' || (t.terms?.includes(condition) ?? false)
    // With a country picked, a list of others left out isn't about this trip.
    const elsewhere =
      condition === placesLeftOut(catalog, t.cardId, ABROAD) && !said
    const card = `<a href="/cards/${t.cardId}">${esc(t.cardName)}</a>`
    return {
      html: `${title}<p>${t.coverage === null ? '' : `<span class="cover">${t.coverage === 'primary' ? 'Primary' : 'Secondary'}</span> `}${card}${t.terms === null ? '' : ` · ${esc(t.terms)}`}${said || elsewhere ? '' : `. ${esc(condition)}`}</p>`,
      how: [
        `${card} for a rental car: ${elsewhere ? `${esc(condition)} ` : ''}${esc(how)}`,
        ...(others === '' ? [] : [linked(others)]),
      ],
    }
  }
  const covered = plan.coverage.find((t) => t.kind === 'car_rental')
  const car = covered === undefined ? { html: '', how: [] } : rental(covered)

  const how = [
    `${linked(best.name)}: ${esc(best.reason)}.`,
    ...best.assumptions.map(linked),
    esc(
      confidenceText(
        best.confidence,
        categoryResolution(catalog, 'other', null),
      ),
    ),
    esc(NO_NETWORK_DATA),
    ...car.how,
  ]
  const title = `Your best card ${plan.where}`
  return {
    html: `<h3>${esc(title)}</h3><ol class="cards">${row(best, everyday(best))}</ol>${best.intro === undefined ? '' : `<p class="muted">${esc(best.intro)}</p>`}${plan.allCharge === null ? '' : `<p class="muted">${esc(plan.allCharge)}</p>`}${pack}${car.html}<details class="fine"><summary>${HOW_WORKED_OUT}</summary>${how.map((l) => `<p>${l}</p>`).join('')}</details>`,
    status: `${title}: ${best.name}, ${best.rate}`,
  }
}

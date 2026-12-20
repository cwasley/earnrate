import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'

const catalog = await loadCatalog()
const listed = new Set(
  (catalog.perks?.payment_rule_notes ?? []).map((n) => `${n.card} ${n.rule}`),
)

const PAYMENT_KEYWORDS = [
  /\b(?:apple pay|google pay|samsung pay|amazon pay|paypal|cash app)\b/i,
  /\b(?:(?:mobile|digital|contactless|e)[ -]wallets?|tap[ -]to[ -]pay|mobile card readers?|contactless (?:methods?|payments?))\b/i,
  /\b(?:financing|financed|afterpay|klarna|affirm|extendpay|installments?|equal monthly payments|buy[ -]now[ -]pay[ -]later|pay[ -]later)\b/i,
  /\b(?:pay|paid) (?:with (?:this|the) card )?in full\b|\bin full (?:with|on) (?:this|the) card\b/i,
  /\b(?:third[ -]party (?:payment|bill payment|processor)|charged to (?:the room|those bills)|(?:the part|any part).*paid with|purchases paid with .*credits?|covered by .*credit and earns no)\b/i,
  /(?<!entertainment to )\bvenmo\b(?!'s pages)/i,
]

test('every rule note with payment keywords is in payment_rule_notes', () => {
  const missing = catalog.cards.flatMap((card) =>
    card.rules
      .filter(
        (rule) =>
          PAYMENT_KEYWORDS.some((keyword) => keyword.test(rule.note ?? '')) &&
          !listed.has(`${card.id} ${rule.id}`),
      )
      .map((rule) => `${card.id} ${rule.id}`),
  )
  expect(missing).toEqual([])
})

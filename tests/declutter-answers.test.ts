import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { resolvePlace } from '../src/merchants/resolve.ts'
import { answerWording, recommend } from '../src/engine/recommend.ts'

const catalog = await loadCatalog()
const date = '2026-12-15'
const wallet = (...ids: string[]) =>
  WalletSchema.parse({ cards: ids.map((id) => ({ id })) })
const at = (
  merchant: string,
  held = wallet('amex-blue-cash-preferred', 'amex-gold'),
  day = date,
) =>
  recommend(
    catalog,
    held,
    { merchant, date: day, channel: null, amount: null, country: 'US' },
    resolvePlace(catalog, merchant, null),
    { travelSites: true },
  )

test('the closed explanation uses the decision confidence, bank quote and switch value', () => {
  const rec = at('Whole Foods')
  expect(rec.decision?.cardId).toBe('amex-blue-cash-preferred')
  expect(rec.sensitivity).toMatch(/more than 1\.5¢/)
  const { details, compact } = answerWording(catalog, rec)
  expect(details).toMatchObject({
    title: 'How this is worked out',
    open: false,
    confidence: 'This is a sure answer.',
    threshold: rec.sensitivity,
    rule: rec.ranked[0]?.reasoning,
  })
  expect(details.evidence?.url).toMatch(/^https:/)
  expect(compact.join(' ')).not.toContain('a point')
  const stale = answerWording(
    catalog,
    at('Whole Foods', undefined, '2028-01-01'),
  )
  expect(stale.compact.join(' ')).toContain('last verified')
  expect(stale.details.confidence).toContain('likely')
})

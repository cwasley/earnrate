import { expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { WalletSchema } from '../src/schema/wallet.ts'
import { passForm } from '../site/app/pass-request.ts'
import { passDiffers, PASS_VALUES_NOTE } from '../site/app/pass-values.ts'

const catalog = await loadCatalog()
const date = '2026-12-05'
const cards = [
  { id: 'amex-gold' },
  { id: 'amex-platinum' },
  { id: 'chase-freedom-flex' },
  { id: 'chase-sapphire-reserve' },
]

test('the pass request carries no point values', () => {
  const wallet = WalletSchema.parse({ valuations: { MR: 1.7 }, cards })
  expect(passForm(wallet, date).wallet).not.toMatch(/valuations|MR|1\.7/)
})

test('point values that change the sheet are said to be left off the pass', () => {
  const wallet = WalletSchema.parse({ valuations: { MR: 1.7 }, cards })
  expect(passDiffers(catalog, wallet, date)).toBe(true)
  expect(PASS_VALUES_NOTE).not.toMatch(/[;—]/)
})

test('without point values, or with ones that change nothing, nothing is said', () => {
  expect(passDiffers(catalog, WalletSchema.parse({ cards }), date)).toBe(false)
  const same = WalletSchema.parse({ valuations: { MR: 1 }, cards })
  expect(passDiffers(catalog, same, date)).toBe(false)
})

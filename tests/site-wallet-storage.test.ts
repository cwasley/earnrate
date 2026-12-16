import { afterEach, expect, test, vi } from 'vitest'
import { WalletSchema, type Wallet } from '../src/schema/wallet.ts'

vi.mock('virtual:catalog', () => ({ catalog: {} }))

const { saveWallet } = await vi.importActual<{
  saveWallet: (wallet: Wallet | null) => boolean
}>('../site/app/settings.ts')

afterEach(() => {
  vi.unstubAllGlobals()
})

test('a fixed credit cannot overwrite the wallet shared with older tabs', () => {
  const setItem = vi.fn()
  vi.stubGlobal('localStorage', { setItem })
  const id = 'chase-freedom-unlimited'
  const bonus = { opened: '2026-10-01', dollars: 100 }
  const ordinary = WalletSchema.parse({ cards: [{ id, bonus }] })
  const fixed = WalletSchema.parse({
    cards: [{ id, bonus: { ...bonus, statement_credit: true } }],
  })
  expect(saveWallet(ordinary)).toBe(true)
  expect(saveWallet(fixed)).toBe(false)
  expect(setItem).toHaveBeenCalledExactlyOnceWith(
    'earnrate:wallet',
    JSON.stringify(ordinary),
  )
})

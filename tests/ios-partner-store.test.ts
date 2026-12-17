import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeAll, expect, test } from 'vitest'
import {
  useCatalog,
  whoPaysPartner,
  whoPaysScreen,
} from '../ios/engine/entry.ts'
import { loadCatalog } from '../src/data/load.ts'

const APP = path.join(import.meta.dirname, '..', 'ios/earnrate/earnrate')
const swift = (name: string) => readFileSync(path.join(APP, name), 'utf8')
const ids = ['capital-one-savor', 'wells-fargo-active-cash']

beforeAll(async () => useCatalog(await loadCatalog()))

test('a kept list is used only while every card in it is known', () => {
  const kept = whoPaysPartner({ ids, saved: '2026-12-16', today: '2026-12-16' })
  expect(kept.ok).toBe(true)
  expect(kept.cards?.map((c) => c.id)).toEqual(ids)
  expect(kept.saved).toBe('Saved today')
  expect(
    whoPaysPartner({ ids, saved: '2026-11-02', today: '2026-12-16' }).saved,
  ).toBe('Saved Nov 2, 2026')
  for (const bad of [[], ['not-a-card'], [ids[0], ids[0]], [...ids, 'gone']])
    expect(
      whoPaysPartner({ ids: bad as string[], saved: '2026-12-16' }),
    ).toEqual({ ok: false, cards: null, saved: null })
})

test('the partner file is fully protected, out of backups and written whole', () => {
  const store = swift('PartnerStore.swift')
  expect(store).toContain('protection: FileProtectionType = .complete')
  expect(store).toContain(
    'current.fileProtection?.rawValue != Self.protection.rawValue',
  )
  expect(store).toContain(
    'verified.fileProtection?.rawValue == Self.protection.rawValue',
  )
  expect(store).toContain('isExcludedFromBackup = true')
  expect(store).toContain('.applicationSupportDirectory')
  expect(store).toMatch(/rename\(temporary\.path, url\.path\)/)
  expect(store).not.toMatch(/UserDefaults|suiteName|NSUbiquitous|group\./)
})

test('only the partner store reads or writes the partner file', () => {
  const files = readdirSync(APP).filter((f) => f.endsWith('.swift'))
  const naming = files.filter((f) => swift(f).includes('partner.json'))
  expect(naming).toEqual(['PartnerStore.swift', 'PartnerStoreChecks.swift'])
  for (const f of ['WalletCopy.swift', 'CardData.swift', 'Ledger.swift'])
    expect(swift(f)).not.toMatch(/partner/i)
})

test('keeping and forgetting a partner never touch My wallet or its iCloud copy', () => {
  const model = swift('AppModel.swift')
  for (const name of ['keepPartner', 'forgetPartner']) {
    const start = model.indexOf(`func ${name}(`)
    const body = model.slice(start, model.indexOf('\n    }\n', start))
    expect(body).not.toMatch(/wallet\.(save|clear)|walletCopy|spending/)
  }
  expect(swift('WalletCopy.swift')).not.toMatch(/PartnerStore|partner\./)
})

test('Their cards for a guest, Partner once kept, and Forget to clear', () => {
  const text = whoPaysScreen()
  expect(text.sides).toMatchObject({
    guest: 'Their cards',
    saved: 'Partner’s cards',
  })
  expect(text.partner).toMatchObject({
    keep: 'Keep as partner',
    keepNote:
      'Future store answers use both sets of cards on this iPhone. Nothing is sent back.',
    saved: "Saved on this iPhone. Updates aren't automatic.",
    forget: 'Forget',
  })
})

test('a protected replacement cannot report failure after rename commits it', () => {
  const replace = swift('PartnerStore.swift')
    .split('func replace(')[1]
    ?.split('} catch')[0]
  expect(replace).toMatch(
    /try handle\.close\(\)\s+try secure\(temporary\)[\s\S]*guard rename\(temporary\.path, url\.path\) == 0 else \{ throw PartnerFailure\.failed \}\s*$/,
  )
})

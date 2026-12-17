import { catalog } from 'virtual:catalog'
import type { CardFilters } from '../../src/engine/explore.ts'
import { ALL_PERSONAL_CARDS } from '../../src/engine/explore.ts'
import { effectiveMemberships } from '../../src/engine/memberships.ts'
import { VALUATION_PROFILES } from '../../src/engine/profiles.ts'
import { hasFixedWelcomeCredit, type Wallet } from '../../src/schema/wallet.ts'
import { loadWallet } from './saved-wallet.ts'
import { walletSaved } from './wallet-events.ts'

export type Settings = {
  kind: CardFilters['kind']
  noFee: boolean
  noForeignFee: boolean
  business: boolean
  issuer: string | null
  pointsHeavy: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  kind: 'any',
  noFee: false,
  noForeignFee: false,
  business: false,
  issuer: null,
  pointsHeavy: false,
}

// The memberships and point values saved in the wallet, which every tab
// shares, and its cards, whose own memberships their holder has.
export type Saved = Pick<Wallet, 'memberships' | 'valuations'> &
  Partial<Pick<Wallet, 'cards'>>

export function engineOptions(
  s: Settings,
  saved: Saved,
): {
  filters: CardFilters
  memberships: string[]
  valuations: Wallet['valuations']
  savedValues: string[]
  heldCards: Wallet['cards']
} {
  return {
    filters: {
      ...ALL_PERSONAL_CARDS,
      kind: s.kind,
      noAnnualFee: s.noFee,
      noForeignFee: s.noForeignFee,
      business: s.business,
      issuer: s.issuer,
    },
    memberships: effectiveMemberships(
      catalog,
      saved.memberships,
      (saved.cards ?? []).map((c) => c.id),
    ),
    valuations: s.pointsHeavy
      ? VALUATION_PROFILES['points-heavy']
      : saved.valuations,
    savedValues: s.pointsHeavy ? [] : Object.keys(saved.valuations),
    heldCards: saved.cards ?? [],
  }
}

// Browser storage can be missing or blocked (private windows, previews), so
// every read and write falls back quietly; the page works without it.
export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`earnrate:${key}`)
    return raw === null ? fallback : { ...fallback, ...(JSON.parse(raw) as T) }
  } catch {
    return fallback
  }
}

export function loadList<T>(key: string, fallback: T[]): T[] {
  try {
    const raw = localStorage.getItem(`earnrate:${key}`)
    const parsed: unknown = raw === null ? null : JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as T[]) : fallback
  } catch {
    return fallback
  }
}

export function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(`earnrate:${key}`, JSON.stringify(value))
  } catch {
    // Storage is a convenience; without it settings last until reload.
  }
}

export { loadWallet }

// False when the browser wouldn't store it.
export function saveWallet(wallet: Wallet | null): boolean {
  if (wallet && hasFixedWelcomeCredit(wallet)) return false
  let stored = true
  try {
    if (wallet === null) localStorage.removeItem('earnrate:wallet')
    else localStorage.setItem('earnrate:wallet', JSON.stringify(wallet))
  } catch {
    // Without storage the wallet lasts until the page closes.
    stored = false
  }
  walletSaved()
  return stored
}

// Memberships used to be saved with the filters. They belong to the wallet
// now, which every tab reads, so any saved there move over once.
export function loadState(): { settings: Settings; wallet: Wallet | null } {
  const { memberships, ...settings } = load<
    Settings & { memberships?: unknown }
  >('settings', DEFAULT_SETTINGS)
  const moved = Array.isArray(memberships)
    ? memberships.filter((m): m is string => typeof m === 'string')
    : []
  let wallet = loadWallet()
  if (moved.length > 0) {
    const base = wallet ?? { valuations: {}, memberships: [], cards: [] }
    wallet = {
      ...base,
      memberships: [...new Set([...base.memberships, ...moved])],
    }
    saveWallet(wallet)
    save('settings', settings)
  }
  return { settings, wallet }
}

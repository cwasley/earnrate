import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { catalog } from 'virtual:catalog'
import { clearedIn, forgetCleared } from './cleared-picks.ts'
import { BestFor, type Scope } from './BestFor.tsx'
import { MyWallet } from './MyWallet.tsx'
import { answerFor, jobFor } from './find/run.ts'
import { Spending, type FindMode } from './Spending.tsx'
import { loadSpendingBasis } from './spending-range.ts'
import {
  ANY_PURCHASE,
  purchaseCount,
  ThisPurchase,
  type Purchase,
} from './ThisPurchase.tsx'
import { useToday } from './today.ts'
import { track } from './track.ts'
import {
  TABS,
  addsStep,
  tabFor,
  tabHash,
  type Change,
  type Tab,
} from '../tabs.ts'
import { cardCount, cards, issuerName, issuers } from './format.ts'
import {
  load,
  loadState,
  loadWallet,
  save,
  saveWallet,
  type Settings,
} from './settings.ts'
import {
  applyLocally,
  combineOps,
  disconnect,
  editState,
  firstConnection,
  importOp,
  keepClaudeSettings,
  changeLanded,
  ENDED,
  LIMITED,
  NEEDS_CONNECTION,
  NOT_SAVED,
  membershipsOp,
  newCodePage,
  type Outcome,
  type SignIn,
  signInStarted,
  syncRequest,
  syncReturn,
  takeSignInStarted,
  type SyncReturn,
  type SyncSaved,
  type WalletOp,
} from './sync.ts'
import {
  ConnectPanel,
  ConnectTop,
  Connecting,
  Ended,
  FirstChoice,
  CodeChanged,
  SyncStatus,
  type Choice,
  type SyncMoment,
  type SyncView,
} from './Sync.tsx'
import { askText, tierGroups } from '../../src/engine/memberships.ts'
import { highestTier, oneTierEach } from './tiers.ts'
import { shownMemberships } from './memberships-shown.ts'
import { membershipsFor } from '../../src/engine/setup.ts'
import { localToday } from '../../src/engine/periods.ts'
import { VALUATION_PROFILES } from '../../src/engine/profiles.ts'
import { listed } from '../../src/engine/text.ts'
import { EMPTY_WALLET } from '../../src/engine/transient.ts'
import type { Wallet } from '../../src/schema/wallet.ts'

// Someone with saved cards who opens the bare address lands on My wallet.
// Only the first load decides, from the wallet cached in this browser, so a
// sync coming back doesn't move them; links to the first tab say #best.
const holdsCards = () => (loadWallet()?.cards.length ?? 0) > 0

type View = {
  tab: Tab
  query: string
  // A link sent a store from its page ("Check with your own cards"), so At
  // a store opens at the answer from the visitor's own cards.
  focus?: boolean
  scope?: Scope
  find?: FindMode
}

// State lives in the URL fragment, which browsers never send to a server.
function readHash(landing = false): View {
  const tab = tabFor(location.hash, landing && holdsCards())
  const hash = new URLSearchParams(location.hash.slice(1))
  // A card page's "See where it ranks on your spending" and "See what it
  // adds to your cards".
  if (tab === 'spending')
    return hash.has('spending')
      ? {
          tab,
          query: '',
          ...(hash.has('card') ? { find: 'scratch' as const } : {}),
        }
      : { tab, query: '', find: 'add' }
  if (tab === 'wallet') return { tab, query: '' }
  // A store sent from a search page is asked of the visitor's own cards.
  // With none saved yet, At a store's Your cards takes them first and
  // answers once they're in: the page already gave the all-cards ranking.
  const query = hash.get('wallet') ?? ''
  return query !== ''
    ? { tab, query, focus: true, scope: 'yours' }
    : { tab, query: hash.get('best') ?? '' }
}

// A link to a section of the page below the app (/#claude) keeps its
// fragment, and scrolls there once the app above it has rendered.
function linkedSection(): HTMLElement | null {
  const id = location.hash.slice(1)
  return /^[a-z-]+$/.test(id) && !TABS.some((t) => t.id === id)
    ? document.getElementById(id)
    : null
}

// A step made by typing is marked in its history state, so the next letters
// rewrite it rather than add another.
function writeHash(tab: Tab, query: string, change: Change) {
  const from = `${location.pathname}${location.hash}`
  const to = `${location.pathname}${tabHash(tab, query, holdsCards())}`
  const typedHere =
    (history.state as { typed?: boolean } | null)?.typed === true
  if (addsStep(change, typedHere, from, to))
    history.pushState(change === 'typed' ? { typed: true } : null, '', to)
  else history.replaceState(history.state, '', to)
}

// Memberships the site asks about, from data/memberships.yaml: one checkbox
// each (its `ask`, or for one a card needs, "I have a ..."), and one menu per
// group of tiers (BofA Preferred Rewards).
const ASKED = catalog.memberships.flatMap((m) => {
  const ask = askText(catalog, m)
  return ask === null ? [] : [{ id: m.id, ask }]
})
const TIER_GROUPS = tierGroups(catalog)
// One checkbox per membership, then one menu per group of tiers.
const MEMBERSHIP_ITEMS = [
  ...ASKED.map((m) => ({ key: m.id, ids: [m.id] })),
  ...TIER_GROUPS.map((g) => ({ key: g.label, ids: g.tiers.map((t) => t.id) })),
]

// "Values Amex Membership Rewards and Chase Ultimate Rewards points at 1.7¢
// instead of 1¢": the profiles' own numbers, with the programs' names.
const POINTS_HEAVY_HINT = (() => {
  const heavy = Object.entries(VALUATION_PROFILES['points-heavy'])
  const names = heavy.map(
    ([id]) => catalog.currencies.find((c) => c.id === id)?.name ?? id,
  )
  const cents = (values: Record<string, number>) =>
    listed([...new Set(Object.values(values))].map((v) => `${String(v)}¢`))
  return `Values ${listed(names)} points at ${cents(VALUATION_PROFILES['points-heavy'])} instead of ${cents(VALUATION_PROFILES.flat)}.`
})()

// Memberships here are the wallet's, the same list My wallet shows. How one
// purchase is made sits here too, out of the search tile, where most
// visitors never need it.
function Filters({
  settings,
  onChange,
  memberships,
  onMemberships,
  used,
  synced,
  locked,
  note,
  purchase,
  onPurchase,
  allCards = true,
}: {
  settings: Settings
  onChange: (s: Settings) => void
  memberships: string[]
  onMemberships: (memberships: string[]) => void
  // Memberships the saved cards earn more with.
  used: string[]
  synced: boolean
  locked: boolean
  note: string | null
  purchase?: Purchase
  onPurchase?: (p: Purchase) => void
  // Off for an answer from the saved wallet: its cards and point values are
  // the wallet's own, so only memberships and the purchase apply.
  allCards?: boolean
}) {
  const set = (patch: Partial<Settings>) => onChange({ ...settings, ...patch })
  const [allShown, setAllShown] = useState(false)
  const { shown, more } = shownMemberships(MEMBERSHIP_ITEMS, memberships, used)
  const visible = new Set(
    (allShown ? MEMBERSHIP_ITEMS : shown).map((i) => i.key),
  )
  const groups = TIER_GROUPS.filter((g) => visible.has(g.label))
  const has = (m: string) => memberships.includes(m)
  const toggle = (m: string, on: boolean) =>
    onMemberships(on ? [...memberships, m] : memberships.filter((x) => x !== m))
  const active =
    (allCards
      ? (settings.noFee ? 1 : 0) +
        (settings.noForeignFee ? 1 : 0) +
        (settings.kind !== 'any' ? 1 : 0) +
        (settings.issuer !== null ? 1 : 0) +
        (settings.business ? 1 : 0) +
        (settings.pointsHeavy ? 1 : 0)
      : 0) +
    memberships.length +
    (purchase ? purchaseCount(purchase) : 0)

  return (
    <details class="filters">
      <summary>
        {!purchase
          ? 'Filters and memberships'
          : allCards
            ? 'Abroad, filters, memberships'
            : 'Abroad, Apple Pay, memberships'}
        {active > 0 ? <span class="badge">{active}</span> : null}
      </summary>
      <div class="filter-panel">
        {purchase && onPurchase ? (
          <ThisPurchase
            name="best-for-paying"
            purchase={purchase}
            onChange={onPurchase}
          />
        ) : null}
        {allCards ? (
          <fieldset class="filter-group">
            <legend>Which cards</legend>
            <div class="filter-row">
              <label>
                Rewards
                <select
                  value={settings.kind}
                  onChange={(e) =>
                    set({ kind: e.currentTarget.value as Settings['kind'] })
                  }
                >
                  <option value="any">Cash back and points</option>
                  <option value="cash">Cash back only</option>
                  <option value="points">Points and miles only</option>
                </select>
              </label>
              <label>
                Bank
                <select
                  value={settings.issuer ?? ''}
                  onChange={(e) =>
                    set({ issuer: e.currentTarget.value || null })
                  }
                >
                  <option value="">Any bank</option>
                  {issuers.map((i) => (
                    <option value={i} key={i}>
                      {issuerName(i)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div class="filter-checks">
              <label class="check">
                <input
                  type="checkbox"
                  checked={settings.noFee}
                  onChange={(e) => set({ noFee: e.currentTarget.checked })}
                />
                No annual fee
              </label>
              <label class="check">
                <input
                  type="checkbox"
                  checked={settings.noForeignFee}
                  onChange={(e) =>
                    set({ noForeignFee: e.currentTarget.checked })
                  }
                />
                No foreign transaction fee
              </label>
              <label class="check">
                <input
                  type="checkbox"
                  checked={settings.business}
                  onChange={(e) => set({ business: e.currentTarget.checked })}
                />
                Business cards instead
              </label>
            </div>
          </fieldset>
        ) : null}
        <fieldset class="filter-group">
          <legend>About you</legend>
          <p class="hint">
            {synced
              ? 'Saved in your synced wallet, and used on every tab.'
              : 'Saved in this browser with My wallet, and used on every tab.'}
            {note ? ` ${note}` : ''}
          </p>
          <fieldset class="lock" disabled={locked}>
            <div class="filter-checks">
              {ASKED.filter((m) => visible.has(m.id)).map((m) => (
                <label class="check" key={m.id}>
                  <input
                    type="checkbox"
                    checked={has(m.id)}
                    onChange={(e) => toggle(m.id, e.currentTarget.checked)}
                  />
                  {m.ask}
                </label>
              ))}
            </div>
            {groups.length > 0 ? (
              <div class="filter-row">
                {groups.map(({ label, tiers }) => {
                  const ids = tiers.map((t) => t.id)
                  return (
                    <label key={label}>
                      {label}
                      <select
                        value={highestTier(ids, memberships) ?? ''}
                        onChange={(e) =>
                          onMemberships([
                            ...memberships.filter((m) => !ids.includes(m)),
                            ...(e.currentTarget.value
                              ? [e.currentTarget.value]
                              : []),
                          ])
                        }
                      >
                        <option value="">None</option>
                        {tiers.map((t) => (
                          <option value={t.id} key={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  )
                })}
              </div>
            ) : null}
            {!allShown && more.length > 0 ? (
              <button
                type="button"
                class="link more-memberships"
                onClick={() => setAllShown(true)}
              >
                {more.length} more
              </button>
            ) : null}
          </fieldset>
          {allCards ? (
            <label class="check">
              <input
                type="checkbox"
                checked={settings.pointsHeavy}
                onChange={(e) => set({ pointsHeavy: e.currentTarget.checked })}
              />
              <span>
                I transfer points to airlines and hotels
                <span class="hint">{POINTS_HEAVY_HINT}</span>
              </span>
            </label>
          ) : null}
        </fieldset>
      </div>
    </details>
  )
}

const CANCELED = 'Sign-in was canceled. Nothing changed.'
const FAILED = "Couldn't connect to your Claude or ChatGPT wallet. Try again."
const NOT_REACHED =
  "Couldn't reach earnrate's server. Try again when you're online."
const UNREACHABLE =
  "Couldn't reach earnrate's server to finish connecting. Try again when you're online."

// Sign-in coming back (#wallet&sync=on) and earnrate.dev/connect
// (#wallet&connect) are read once and dropped from the address, before
// anything else reads the hash.
function takeArrival(): {
  back: SyncReturn | null
  signIn: SignIn | null
  top: boolean // sent by earnrate.dev/connect, or back without connecting
} {
  const { sync, connect, hash } = syncReturn(location.hash)
  if (sync || connect)
    history.replaceState(null, '', `${location.pathname}${hash}`)
  const signIn = takeSignInStarted()
  const back = signIn ? sync : null
  const stayed = back === 'canceled' || back === 'failed'
  return { back, signIn, top: connect || (stayed && signIn !== 'new-code') }
}

function initialSync(back: SyncReturn | null): SyncView {
  if (back === 'on') return { state: 'connecting' }
  if (savedSync().on) return { state: 'on', note: null }
  return {
    state: 'off',
    note: back === 'canceled' ? CANCELED : back === 'failed' ? FAILED : null,
  }
}

const savedSync = () => load<SyncSaved>('sync', { on: false })

const WATCHED = ['earnrate:wallet', 'earnrate:sync']

function storageWorks(): boolean {
  try {
    localStorage.getItem('earnrate:wallet')
    return true
  } catch {
    return false
  }
}

async function yamlOf(wallet: Wallet): Promise<string> {
  const { walletYaml } = await import('../../src/format/wallet-yaml.ts')
  return walletYaml(wallet)
}

export function App() {
  // Draws every tab's answers again when the day turns.
  useToday()
  const [{ tab, query, focus, ...asked }, setView] = useState<View>(() =>
    readHash(true),
  )
  // At a store ranks the visitor's own cards when they've saved some, and
  // Best setups looks for one to add to them, until either is switched.
  const [scopeSet, setScope] = useState<Scope | null>(asked.scope ?? null)
  const [findSet, setFind] = useState<FindMode | null>(asked.find ?? null)
  const [initial] = useState(loadState)
  const [settings, setSettings] = useState<Settings>(initial.settings)
  const [wallet, setWallet] = useState<Wallet | null>(initial.wallet)
  const [arrival] = useState(takeArrival)
  const [sync, setSync] = useState<SyncView>(() => initialSync(arrival.back))
  const [moment, setMoment] = useState<SyncMoment>(arrival.top ? 'sent' : 'any')
  const [codeChanged, setCodeChanged] = useState<string | null>(null)
  const [online, setOnline] = useState(() => navigator.onLine)
  const [busy, setBusy] = useState(false)
  // A change can run later than the render that made it (Undo), so it
  // reads the wallet as it is now.
  const walletRef = useRef(wallet)
  walletRef.current = wallet
  const syncRef = useRef(sync)
  syncRef.current = sync
  // Whether this browser's storage holds the wallet. Without it (blocked,
  // or full) the wallet lives in this page only.
  const stores = useRef(storageWorks())

  const showWallet = (next: Wallet | null) => {
    walletRef.current = next
    setWallet(next)
  }
  // clearedIn isn't in showWallet: a synced change shows before it's saved,
  // and one that fails must still find the day a cleared pick counted from.
  const replaceWallet = (next: Wallet | null) => {
    showWallet(next)
    clearedIn(next)
    stores.current = saveWallet(next)
  }
  // Other tabs save to the same storage, so a change starts from what's
  // saved now, not from what this page loaded.
  const savedNow = () => (stores.current ? loadWallet() : walletRef.current)
  const synced = sync.state === 'on'
  const edit = editState({ synced, online, busy })
  const locked =
    edit.locked || sync.state === 'connecting' || sync.state === 'choose'

  // Synced: the server's copy wins, cached here for answers offline.
  const finish = (next: Wallet, note: string | null) => {
    forgetCleared()
    replaceWallet(next)
    save('sync', { ...savedSync(), on: true })
    setOnline(true)
    setSync({ state: 'on', note })
  }
  const ended = () => {
    save('sync', { on: false })
    setSync({ state: 'ended' })
  }

  // Saved too, so this browser can still say it after it stops syncing.
  const showCodeChanged = (at: string | null) => {
    setCodeChanged(at)
    save('sync', { ...savedSync(), codeChanged: at })
  }

  const refresh = async () => {
    const result = await syncRequest(null)
    if (result.kind === 'ok') {
      replaceWallet(result.wallet)
      showCodeChanged(result.codeChanged ?? null)
      setOnline(true)
    } else if (result.kind === 'ended') ended()
    else if (result.kind === 'offline') setOnline(false)
  }

  // Replaces the Claude wallet with this browser's, through import_wallet.
  const replaceClaude = async (local: Wallet): Promise<string | null> => {
    const result = await syncRequest(importOp(await yamlOf(local)))
    if (result.kind === 'ok') return null
    if (result.kind === 'refused') return result.error
    if (result.kind === 'ended') return FAILED
    if (result.kind === 'limited') return LIMITED
    return UNREACHABLE
  }

  const connectFirst = async () => {
    const result = await syncRequest(null)
    if (result.kind !== 'ok') {
      setSync({
        state: 'off',
        note: result.kind === 'offline' ? UNREACHABLE : FAILED,
      })
      return
    }
    const claude = result.wallet
    const local = wallet
    showCodeChanged(result.codeChanged ?? null)
    // A new code for the wallet this browser already showed.
    if (arrival.signIn === 'new-code') {
      finish(claude, null)
      return
    }
    // The bar says the cards are in, so no note says it again.
    const first = arrival.signIn === 'new'
    if (first) setMoment('finish')
    switch (firstConnection(claude, local)) {
      case 'same':
        finish(
          claude,
          first ? null : 'Synced with your Claude or ChatGPT wallet.',
        )
        return
      case 'claude':
        finish(
          claude,
          `Synced: My wallet now shows your Claude or ChatGPT wallet (${cardCount(claude.cards.length)}).`,
        )
        return
      case 'browser': {
        if (!local) return
        const merged = keepClaudeSettings(claude, local)
        const error = await replaceClaude(merged)
        if (error) setSync({ state: 'off', note: error })
        else
          finish(
            merged,
            first
              ? null
              : "Synced: your Claude or ChatGPT wallet had no cards, so it now holds this browser's.",
          )
        return
      }
      case 'ask':
        setSync({ state: 'choose', claude, error: null, busy: false })
    }
  }

  const choose = async (choice: Choice) => {
    if (sync.state !== 'choose' || !wallet) return
    const { claude } = sync
    if (choice === 'claude') {
      finish(
        claude,
        'Synced: My wallet now shows your Claude or ChatGPT wallet.',
      )
      return
    }
    setSync({ ...sync, busy: true, error: null })
    if (choice === 'browser') {
      const error = await replaceClaude(wallet)
      if (error) setSync({ ...sync, busy: false, error })
      else
        finish(
          wallet,
          "Synced: your Claude or ChatGPT wallet now holds this browser's.",
        )
      return
    }
    let latest = claude
    const refused: string[] = []
    for (const op of combineOps(catalog, claude, wallet, localToday())) {
      const result = await syncRequest(op)
      if (result.kind === 'ok') latest = result.wallet
      else if (result.kind === 'refused') refused.push(result.error)
      else {
        setSync({
          ...sync,
          busy: false,
          error:
            result.kind === 'limited'
              ? LIMITED
              : `${UNREACHABLE} Your Claude or ChatGPT wallet may already have some of this browser's cards.`,
        })
        return
      }
    }
    finish(
      latest,
      refused.length > 0
        ? `Combined, except: ${refused.join(' ')}`
        : `Combined: your wallet now has every card from both (${cardCount(latest.cards.length)}).`,
    )
  }

  const stop = async () => {
    const signedOut = await disconnect()
    save('sync', synced ? { ...savedSync(), on: false } : { on: false })
    setCodeChanged(null)
    setSync({
      state: 'off',
      note: signedOut
        ? 'Stopped syncing. Your wallet stays in this browser.'
        : "Stopped syncing here; your wallet stays in this browser. earnrate's server couldn't be reached to sign this browser out, so connecting again later replaces that sign-in.",
    })
  }

  const askNewCode = async () => {
    const asked = await newCodePage()
    if (asked.kind === 'go') {
      signInStarted('new-code')
      location.assign(asked.to)
    } else if (asked.kind === 'ended') ended()
    else
      setSync({
        state: 'on',
        note: asked.kind === 'limited' ? LIMITED : NOT_REACHED,
      })
  }

  // Another tab may have turned sync on or off since this one loaded; this
  // tab follows it. Without storage there's no other tab to follow.
  const followSync = (): SyncView['state'] => {
    const current = syncRef.current
    if (
      !stores.current ||
      current.state === 'connecting' ||
      current.state === 'choose'
    )
      return current.state
    const on = savedSync().on
    const next: SyncView | null =
      on && current.state !== 'on'
        ? { state: 'on', note: null }
        : !on && current.state === 'on'
          ? { state: 'off', note: null }
          : null
    if (!next) return current.state
    if (next.state === 'on') forgetCleared()
    syncRef.current = next
    setSync(next)
    return next.state
  }

  // Every change on the page goes through here: applied in this browser
  // with the shared rules, or, synced, made on the server and shown back.
  const perform = async (op: WalletOp): Promise<Outcome> => {
    const now = followSync()
    if (now === 'connecting' || now === 'choose')
      return {
        ok: false,
        error: 'Finish connecting to your Claude or ChatGPT wallet first.',
      }
    if (now === 'on') {
      if (!online) return { ok: false, error: NEEDS_CONNECTION }
      // Shown at once by the same rules; the server's answer then replaces
      // it, or the wallet goes back as it was.
      const before = walletRef.current
      const local =
        op.tool === 'import_wallet'
          ? null
          : applyLocally(catalog, walletRef.current, op, localToday())
      if (local?.ok) showWallet(local.wallet)
      setBusy(true)
      try {
        const result = await syncRequest(op)
        if (result.kind === 'ok') {
          if (op.tool === 'import_wallet') forgetCleared()
          replaceWallet(result.wallet)
          return { ok: true, notes: local?.ok ? local.notes : [] }
        }
        showWallet(before)
        switch (result.kind) {
          case 'refused':
            // Often a newer wallet than this page has.
            await refresh()
            return { ok: false, error: result.error }
          case 'ended':
            ended()
            return { ok: false, error: ENDED }
          case 'limited':
            return { ok: false, error: LIMITED }
          case 'offline': {
            // The change may have been made with only its answer lost.
            const check = await syncRequest(null)
            if (check.kind !== 'ok') {
              setOnline(false)
              return { ok: false, error: NEEDS_CONNECTION }
            }
            replaceWallet(check.wallet)
            return changeLanded(catalog, before, check.wallet, op, localToday())
              ? { ok: true, notes: local?.ok ? local.notes : [] }
              : { ok: false, error: NOT_SAVED }
          }
        }
      } finally {
        setBusy(false)
      }
    }
    if (op.tool === 'import_wallet') {
      const { parseWalletYaml } =
        await import('../../src/format/wallet-yaml.ts')
      const parsed = parseWalletYaml(op.input.yaml, catalog)
      if (typeof parsed === 'string') return { ok: false, error: parsed }
      forgetCleared()
      replaceWallet(parsed)
      return { ok: true, notes: [] }
    }
    const change = applyLocally(catalog, savedNow(), op, localToday())
    if (!change.ok) return { ok: false, error: change.error }
    replaceWallet(change.wallet)
    return { ok: true, notes: change.notes }
  }

  useEffect(() => {
    if (sync.state === 'connecting') void connectFirst()
    // Only the sign-in coming back starts this, once.
  }, [])

  // While synced: fetch the wallet now, when the page comes back into view,
  // when the connection returns, and every half minute while it's away.
  useEffect(() => {
    if (sync.state !== 'on') return
    void refresh()
    const back = () => {
      setOnline(true)
      void refresh()
    }
    const gone = () => setOnline(false)
    const seen = () => {
      if (document.visibilityState === 'visible') void refresh()
    }
    addEventListener('online', back)
    addEventListener('offline', gone)
    document.addEventListener('visibilitychange', seen)
    return () => {
      removeEventListener('online', back)
      removeEventListener('offline', gone)
      document.removeEventListener('visibilitychange', seen)
    }
  }, [sync.state])
  useEffect(() => {
    if (sync.state !== 'on' || online) return
    const timer = setInterval(() => void refresh(), 30_000)
    return () => clearInterval(timer)
  }, [sync.state, online])

  // Other tabs: a wallet one saves shows here at once, and sync turned on
  // or off there is followed here (turned on, the effect above fetches).
  // Unsynced, the page also reads storage again when it comes back into
  // view; synced, the fetch above covers that.
  useEffect(() => {
    const reread = () => {
      if (!stores.current) return
      const next = loadWallet()
      showWallet(next)
      clearedIn(next)
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key !== null && !WATCHED.includes(e.key)) return
      const state = followSync()
      if (state === 'connecting' || state === 'choose') return
      if (e.key !== 'earnrate:sync') reread()
    }
    const onSeen = () => {
      if (document.visibilityState !== 'visible') return
      const state = followSync()
      if (state === 'off' || state === 'ended') reread()
    }
    const onShow = (e: PageTransitionEvent) => {
      if (e.persisted) onSeen()
    }
    addEventListener('storage', onStorage)
    addEventListener('pageshow', onShow)
    document.addEventListener('visibilitychange', onSeen)
    return () => {
      removeEventListener('storage', onStorage)
      removeEventListener('pageshow', onShow)
      document.removeEventListener('visibilitychange', onSeen)
    }
  }, [])

  const syncTop =
    sync.state === 'connecting' ? (
      <Connecting />
    ) : sync.state === 'choose' && wallet ? (
      <FirstChoice
        claude={sync.claude}
        browser={wallet}
        error={sync.error}
        busy={sync.busy}
        onChoose={(c) => void choose(c)}
        onCancel={() => void stop()}
      />
    ) : sync.state === 'ended' ? (
      <Ended onKeep={() => setSync({ state: 'off', note: null })} />
    ) : sync.state === 'on' ? (
      <SyncStatus
        online={online}
        busy={busy}
        note={sync.note}
        moment={moment}
        cards={wallet?.cards.length ?? 0}
        codeChanged={codeChanged}
        onNewCode={askNewCode}
        onStop={() => void stop()}
      />
    ) : sync.state === 'off' ? (
      <>
        <CodeChanged />
        {arrival.top ? (
          <ConnectTop note={sync.note} cards={wallet?.cards.length ?? 0} />
        ) : null}
      </>
    ) : null
  const connect =
    sync.state === 'off' && !arrival.top ? (
      <ConnectPanel note={sync.note} />
    ) : null

  const saved = wallet ?? EMPTY_WALLET
  const hasCards = saved.cards.length > 0
  const scope: Scope = scopeSet ?? (hasCards ? 'yours' : 'every')
  const find: FindMode = findSet ?? 'add'
  const [purchase, setPurchase] = useState<Purchase>(ANY_PURCHASE)
  const filterProps = {
    settings,
    onChange: setSettings,
    memberships: saved.memberships,
    used: saved.cards.flatMap((h) => {
      const card = cards.get(h.id)
      return card ? membershipsFor(card) : []
    }),
    onMemberships: (memberships: string[]) =>
      void perform(membershipsOp(oneTierEach(catalog, memberships))),
    synced,
    locked,
    note: edit.note,
  }
  const filters = <Filters {...filterProps} />
  useEffect(() => save('settings', settings), [settings])
  const section = useRef(linkedSection())
  useEffect(() => {
    section.current?.scrollIntoView()
  }, [])
  // Set by the change a visitor makes, read by the address it writes.
  const step = useRef<Change>('none')
  useEffect(() => {
    if (section.current) section.current = null
    else writeHash(tab, query, step.current)
    step.current = 'none'
  }, [tab, query])
  useEffect(() => {
    track(`tab-${tab}`)
  }, [tab])
  // A store asked about with Your cards before any were saved: My wallet's
  // Done comes back to its answer. Kept only in the page, and dropped once
  // another tab opens.
  const [returnTo, setReturnTo] = useState<string | null>(null)
  useEffect(() => {
    if (tab !== 'wallet') setReturnTo(null)
  }, [tab])
  const backToStore =
    returnTo === null
      ? null
      : () => {
          setReturnTo(null)
          setScope('yours')
          step.current = 'sent'
          setView({ tab: 'best', query: returnTo, focus: true })
        }
  // The home page's story below the app shows with At a store only
  // (app.css, by main's data-tab). Without the app it all shows.
  const tabNow = useRef(tab)
  const opened = useRef(false)
  useLayoutEffect(() => {
    tabNow.current = tab
    const main = document.querySelector('main')
    if (main) main.dataset.tab = tab
    // A link that opens another tab from further down the page (My wallet's
    // "Would another card help?", a to-do row) lands at the tabs, unless
    // it's for a section below the app.
    if (!opened.current) opened.current = true
    else if (!section.current) {
      const tabs = document.querySelector('.tabs')
      if (tabs && tabs.getBoundingClientRect().top < 0)
        tabs.scrollIntoView({ block: 'start' })
    }
  }, [tab])
  // A tab's panel animates only what arrives after it has rendered, so
  // opening a tab or loading the page shows it at rest.
  const [settled, setSettled] = useState<Tab | null>(null)
  useEffect(() => {
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setSettled(tab))
    })
    return () => cancelAnimationFrame(frame)
  }, [tab])
  // Best setups' answer, started off the page's thread while the page is
  // idle and again when its tab is pressed, so the tab opens with it.
  const prepareFind = () => {
    if (tab !== 'spending')
      answerFor(
        catalog,
        jobFor(
          loadSpendingBasis(),
          settings,
          saved,
          localToday(),
          find === 'add',
        ),
      )
  }
  const prepareRef = useRef(prepareFind)
  prepareRef.current = prepareFind
  useEffect(() => {
    const later = () => prepareRef.current()
    if ('requestIdleCallback' in window) {
      const id = requestIdleCallback(later, { timeout: 4000 })
      return () => cancelIdleCallback(id)
    }
    // Safari has no idle callback; the work runs in a worker, so soon is fine.
    const timer = setTimeout(later, 300)
    return () => clearTimeout(timer)
  }, [])
  useEffect(() => {
    // An address typed or followed on the page reads like a fresh load. A
    // link to a section below (#claude) opens At a store, which shows those
    // sections, and scrolls there.
    const onHash = () => {
      const below = linkedSection()
      if (below) {
        if (tabNow.current !== 'best') {
          // The address keeps the section's name.
          section.current = below
          setView({ tab: 'best', query: '' })
        }
        requestAnimationFrame(() => below.scrollIntoView())
        return
      }
      const next = readHash(true)
      setView(next)
      setScope(next.scope ?? null)
      setFind(next.find ?? null)
      // After a section below was in view, the answer is up in the app.
      requestAnimationFrame(() => {
        const app = document.getElementById('app')
        if (app && app.getBoundingClientRect().bottom < 0) app.scrollIntoView()
      })
    }
    addEventListener('hashchange', onHash)
    return () => removeEventListener('hashchange', onHash)
  }, [])

  return (
    <div class="app">
      <div class="tabs" role="tablist">
        {TABS.map((t) => (
          <button
            type="button"
            role="tab"
            key={t.id}
            aria-selected={tab === t.id}
            onPointerDown={t.id === 'spending' ? prepareFind : undefined}
            onFocus={t.id === 'spending' ? prepareFind : undefined}
            onClick={() => {
              step.current = 'sent'
              setView({ tab: t.id, query })
            }}
          >
            {t.name}
          </button>
        ))}
      </div>
      <div role="tabpanel" class={settled === tab ? 'settled' : undefined}>
        {tab === 'best' ? (
          <BestFor
            settings={settings}
            saved={saved}
            wallet={wallet}
            filters={
              <Filters
                {...filterProps}
                purchase={purchase}
                onPurchase={setPurchase}
                allCards={scope === 'every'}
              />
            }
            purchase={purchase}
            onPurchase={setPurchase}
            query={query}
            onQuery={(q, sent) => {
              step.current = sent ? 'sent' : 'typed'
              setView({ tab: 'best', query: q })
            }}
            scope={scope}
            onScope={setScope}
            onStartWallet={(q) => setReturnTo(q === '' ? null : q)}
            focus={focus === true}
          />
        ) : tab === 'spending' ? (
          <Spending
            // Each way of asking starts at its own answer.
            key={find}
            settings={settings}
            saved={saved}
            wallet={wallet}
            filters={filters}
            mode={find}
            onMode={setFind}
            perform={perform}
            locked={locked}
          />
        ) : (
          <MyWallet
            wallet={wallet}
            perform={perform}
            onDelete={() => replaceWallet(null)}
            synced={synced}
            locked={locked}
            lockNote={edit.note}
            syncTop={syncTop}
            connect={connect}
            afterDone={backToStore}
          />
        )}
      </div>
    </div>
  )
}

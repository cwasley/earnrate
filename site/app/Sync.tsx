import { useState } from 'preact/hooks'
import type { Wallet } from '../../src/schema/wallet.ts'
import { shortName } from './format.ts'
import { load, save } from './settings.ts'
import {
  changeAfterStop,
  changedDay,
  monthDay,
  signInStarted,
  type SignIn,
  type SyncSaved,
  walletDifferences,
} from './sync.ts'

// Where sign-in starts. A navigation, never a fetch: the Worker sends the
// browser on to earnrate's sign-in page.
const CONNECT = '/api/connect'

export type SyncView =
  | { state: 'off'; note: string | null }
  | { state: 'connecting' }
  | { state: 'choose'; claude: Wallet; error: string | null; busy: boolean }
  | { state: 'on'; note: string | null }
  | { state: 'ended' }

export type Choice = 'claude' | 'browser' | 'combine'

function ConnectButton({
  label,
  which = 'plain',
  primary = true,
}: {
  label: string
  which?: Exclude<SignIn, 'new-code'>
  primary?: boolean
}) {
  const [going, setGoing] = useState(false)
  return (
    <button
      type="button"
      class={primary ? 'primary' : undefined}
      data-count="wallet-sync-on"
      disabled={going}
      onClick={() => {
        setGoing(true)
        signInStarted(which)
        location.assign(
          which === 'plain' ? CONNECT : `${CONNECT}?start=${which}`,
        )
      }}
    >
      {going ? 'Connecting…' : label}
    </button>
  )
}

const Stored = () => <a href="/privacy#sync">What's stored</a>

// For someone not syncing: one wallet for this site, Claude and ChatGPT. What sync
// stores is listed on the privacy page.
export function ConnectPanel({ note }: { note: string | null }) {
  return (
    <section class="panel sync-panel">
      <h3>Sync with Claude or ChatGPT</h3>
      <p class="muted small">
        Use one wallet here and in earnrate in Claude or ChatGPT. It's stored
        encrypted on earnrate's server, and your searches never leave your
        browser. <Stored />
      </p>
      <div class="row-buttons">
        <ConnectButton
          label="Use the same wallet as Claude or ChatGPT"
          primary={false}
        />
      </div>
      {note ? <p class="callout">{note}</p> : null}
    </section>
  )
}

// The same, first on the page, for someone sent here by earnrate.dev/connect.
export function ConnectTop({
  note,
  cards,
}: {
  note: string | null
  cards: number
}) {
  return (
    <section class="panel sync-panel sync-top">
      <h3>
        Use {cards === 0 ? 'this wallet' : 'these cards'} in Claude or ChatGPT
      </h3>
      <p>Get a code here, then type it there.</p>
      <div class="row-buttons">
        <ConnectButton label="Get a code" which="new" />
        <ConnectButton label="I have a code" which="code" primary={false} />
      </div>
      {note ? <p class="callout">{note}</p> : null}
      <p class="muted small">
        Your wallet is stored encrypted on earnrate's server. Your searches
        never leave your browser. <Stored />
      </p>
    </section>
  )
}

export function Connecting() {
  return (
    <section class="panel sync-panel" aria-live="polite">
      <p class="sync-status">
        <span class="sync-dot busy" aria-hidden="true" />
        Connecting to your Claude or ChatGPT wallet…
      </p>
    </section>
  )
}

// 'sent': earnrate.dev/connect brought them here. 'finish': they just got
// their first code, and it still has to be typed in the other app.
export type SyncMoment = 'any' | 'sent' | 'finish'

export function SyncStatus({
  online,
  busy,
  note,
  moment,
  cards,
  codeChanged,
  onNewCode,
  onStop,
}: {
  online: boolean
  busy: boolean
  note: string | null
  moment: SyncMoment
  cards: number
  codeChanged: string | null
  onNewCode: () => Promise<void>
  onStop: () => void
}) {
  const [asking, setAsking] = useState(false)
  const newCode = (label: string, look: string) => (
    <button
      type="button"
      class={look}
      disabled={asking}
      onClick={() => {
        setAsking(true)
        void onNewCode().finally(() => setAsking(false))
      }}
    >
      {label}
    </button>
  )
  const sent = online && moment === 'sent'
  const finish = online && moment === 'finish'
  const status = !online
    ? 'Offline'
    : sent
      ? cards === 0
        ? 'This wallet is already synced'
        : 'These cards are already synced'
      : finish
        ? cards === 0
          ? 'Synced'
          : `Synced. Your ${count(cards)} ${cards === 1 ? 'is' : 'are'} in.`
        : 'Synced with Claude or ChatGPT'
  return (
    <div class="sync-bar" aria-live="polite">
      <p class="sync-status">
        <span class={online ? 'sync-dot' : 'sync-dot off'} aria-hidden="true" />
        <span>
          {status}
          {busy ? <span class="muted"> · saving…</span> : null}
        </span>
      </p>
      {online ? null : (
        <p class="muted small">
          Showing your wallet as it was when you were last connected; answers
          and the cheat sheet still work. Changes need a connection.
        </p>
      )}
      {codeChanged === null ? null : (
        <p class="sync-changed">
          Recovery code changed {changedDay(codeChanged)}.
          {online && !sent ? (
            <> Not you? {newCode('Get a new one', 'link')}</>
          ) : null}
        </p>
      )}
      {note && online ? <p class="muted small">{note}</p> : null}
      {finish ? <p>Type your code in Claude or ChatGPT to finish.</p> : null}
      {sent ? (
        <>
          <p>Type your recovery code in Claude or ChatGPT. Lost it?</p>
          <div class="row-buttons">{newCode('Get a new code', 'primary')}</div>
        </>
      ) : null}
      {sent || finish ? null : (
        <p class="sync-links">
          {online && codeChanged === null
            ? newCode('Lost your code?', 'link')
            : null}
          <button
            type="button"
            class="link"
            data-count="wallet-sync-off"
            onClick={onStop}
          >
            Stop syncing
          </button>
        </p>
      )}
    </div>
  )
}

// After Stop syncing. It offers no new code: that would sync this browser again.
export function CodeChanged() {
  const [at, setAt] = useState(() =>
    changeAfterStop(load<SyncSaved>('sync', { on: false })),
  )
  if (at === null) return null
  return (
    <p class="callout code-changed">
      <span>
        Your recovery code changed on {monthDay(at).replace(' ', '\u00a0')}.
      </span>
      <button
        type="button"
        class="link"
        onClick={() => {
          save('sync', { on: false })
          setAt(null)
        }}
      >
        Dismiss
      </button>
    </p>
  )
}

const cardList = (w: Wallet) => w.cards.map((c) => shortName(c.id)).join(', ')

const count = (n: number) => `${String(n)} card${n === 1 ? '' : 's'}`

// The first connection, when this browser and the synced wallet both have
// cards: nothing is merged without asking.
export function FirstChoice({
  claude,
  browser,
  error,
  busy,
  onChoose,
  onCancel,
}: {
  claude: Wallet
  browser: Wallet
  error: string | null
  busy: boolean
  onChoose: (choice: Choice) => void
  onCancel: () => void
}) {
  const also = walletDifferences(claude, browser, shortName)
  const sameCards =
    claude.cards.length === browser.cards.length &&
    cardList(claude) === cardList(browser)
  return (
    <section class="panel sync-panel sync-choice" aria-live="polite">
      <h3>Which wallet should earnrate keep?</h3>
      <p>
        {sameCards
          ? 'Your Claude or ChatGPT wallet has the same cards as this browser, set up differently.'
          : 'Your Claude or ChatGPT wallet and this browser both have cards.'}
      </p>
      <dl class="sync-sides">
        <dt>In Claude or ChatGPT</dt>
        <dd>
          {count(claude.cards.length)}: {cardList(claude)}
        </dd>
        <dt>In this browser</dt>
        <dd>
          {count(browser.cards.length)}: {cardList(browser)}
        </dd>
      </dl>
      {also.length > 0 ? (
        <p class="sync-also">
          <strong>{sameCards ? 'They differ in' : 'Also differs'}:</strong>{' '}
          {also.join('; ')}.
        </p>
      ) : null}
      <fieldset class="lock" disabled={busy}>
        <ul class="sync-options">
          <li>
            <button type="button" onClick={() => onChoose('claude')}>
              Use my Claude or ChatGPT wallet
            </button>
            <span class="muted small">
              This browser's {sameCards ? 'copy is' : 'cards are'} replaced.
            </span>
          </li>
          <li>
            <button type="button" onClick={() => onChoose('browser')}>
              Replace it with this browser's
            </button>
            <span class="muted small">
              The Claude or ChatGPT wallet's{' '}
              {sameCards ? 'copy is' : 'cards are'} replaced.
            </span>
          </li>
          <li>
            <button type="button" onClick={() => onChoose('combine')}>
              Combine them
            </button>
            <span class="muted small">
              Every card and point value from both. Where both set the same
              thing, the Claude or ChatGPT wallet's wins.
            </span>
          </li>
        </ul>
        <button type="button" class="link" onClick={onCancel}>
          Don't sync
        </button>
      </fieldset>
      {busy ? <p class="muted small">Saving…</p> : null}
      {error ? <p class="callout">{error}</p> : null}
    </section>
  )
}

export function Ended({ onKeep }: { onKeep: () => void }) {
  return (
    <section class="panel sync-panel" aria-live="polite">
      <h3>This browser stopped syncing</h3>
      <p>
        It was signed out of your Claude or ChatGPT wallet: the recovery code
        was changed, the wallet was deleted, or this browser went 90 days
        without using it. Your cards from it are still here, saved in this
        browser only.
      </p>
      <div class="row-buttons">
        <ConnectButton label="Connect again" />
        <button type="button" onClick={onKeep}>
          Keep this copy
        </button>
      </div>
    </section>
  )
}

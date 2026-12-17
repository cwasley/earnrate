import { useEffect, useMemo, useState } from 'preact/hooks'
import { catalog } from 'virtual:catalog'
import { cheatSheet } from '../../src/engine/cheat-sheet.ts'
import { localToday } from '../../src/engine/periods.ts'
import { nearDate } from '../../src/engine/text.ts'
import { CardArt } from '../app/CardArt.tsx'
import { SheetSaveImage, WalletPass } from '../app/CheatSheetParts.tsx'
import { rowReturnText, sheetNote, shortName } from '../app/format.ts'
import { Logo } from '../app/Logo.tsx'
import { sheetPictureSubtitle } from '../app/sheet-picture-text.ts'
import { track } from '../app/track.ts'
import {
  RAN_OUT,
  ranOut,
  sentSheet,
  sheetPart,
  type SheetLink,
} from './link.ts'

// A cheat sheet someone sent, read from the address alone: nothing saved in
// this browser is read or written here.
export function Sheet() {
  const [fragment, setFragment] = useState(location.hash)
  useEffect(() => {
    const opened = () => {
      if (sheetPart(location.hash) !== null) track('cheat-sheet-opened')
    }
    opened()
    const onChange = () => {
      setFragment(location.hash)
      opened()
    }
    addEventListener('hashchange', onChange)
    return () => {
      removeEventListener('hashchange', onChange)
    }
  }, [])
  const source = useMemo(() => sentSheet(catalog, fragment), [fragment])
  if (source.kind === 'sent') return <Sent link={source.link} />
  return (
    <>
      <h1>Card cheat sheet</h1>
      {source.kind === 'bad' ? (
        <p class="callout">{source.message}</p>
      ) : (
        <p>
          There's no cheat sheet here yet. This page opens one when you follow
          the link someone sent you.
        </p>
      )}
      <p>
        To make your own, add your cards in <a href="/#wallet">My wallet</a>.
      </p>
    </>
  )
}

function Sent({ link }: { link: SheetLink }) {
  const today = localToday()
  const sheet = useMemo(
    () => cheatSheet(catalog, link.wallet, today),
    [link, today],
  )
  const old = ranOut(catalog, link, today)
  const add = link.wallet.cards.map((c) => `add=${c.id}`).join('&')
  return (
    <>
      <section class="panel sheet sent-sheet" aria-labelledby="sheet-title">
        <div class="sheet-head">
          <div>
            <span class="sheet-brand">earnrate</span>
            <h1 id="sheet-title">Card cheat sheet</h1>
            <p>{sheetPictureSubtitle(sheet.quarter)}</p>
          </div>
          <div class="sheet-tools">
            <SheetSaveImage sheet={sheet} />
            <Logo class="sheet-logo" chip="var(--accent)" />
          </div>
        </div>
        {old ? <p class="sheet-old">{RAN_OUT}</p> : null}
        <ol class="sheet-rows">
          {sheet.rows.map((row) => (
            <li key={row.label}>
              <span class="sheet-label">{row.label}</span>
              <span class="sheet-card">
                {row.cardId === null ? null : (
                  <CardArt id={row.cardId} width={36} />
                )}
                <span class="sheet-card-name">
                  {row.cardId === null
                    ? 'None of these cards'
                    : shortName(row.cardId)}
                  {sheetNote(row) ? (
                    <span class="row-note">{sheetNote(row)}</span>
                  ) : null}
                </span>
              </span>
              <span
                class="sheet-rate"
                data-cost={(row.effectiveReturnPct ?? 0) < 0 ? '' : undefined}
              >
                {row.effectiveReturnPct === null
                  ? ''
                  : rowReturnText(row.effectiveReturnPct, row.brandOnly)}
              </span>
            </li>
          ))}
        </ol>
        {sheet.brandOnly.length > 0 ? (
          <div class="muted sheet-notes">
            {sheet.brandOnly.map((note) => (
              <p key={note}>{note}</p>
            ))}
          </div>
        ) : null}
        <WalletPass wallet={link.wallet} />
      </section>
      <div class="sent-after">
        {/* No referrer, so My wallet asks before adding them. */}
        <a class="button" href={`/#wallet&${add}`} rel="noreferrer">
          Add these cards to My wallet
        </a>
        <p class="small muted">
          Sent {nearDate(link.made, today)}. Nothing here is saved.
        </p>
        <details class="small sheet-holds">
          <summary>What the link holds</summary>
          <p class="muted">
            Their cards by product, their category picks and activations, and
            any memberships or point values that change the sheet: no card
            numbers or spending. It's all in the address after the #, which
            browsers don't send to a server, and the sheet is worked out in your
            browser. Opening it doesn't read or change anything saved here.{' '}
            <a href="/privacy#sheet-links">More on sheet links</a>.
          </p>
        </details>
      </div>
    </>
  )
}

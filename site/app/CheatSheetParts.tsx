import { useMemo, useState } from 'preact/hooks'
import { catalog } from 'virtual:catalog'
import type { CheatSheet, sheetWording } from '../../src/engine/cheat-sheet.ts'
import { localToday } from '../../src/engine/periods.ts'
import type { Wallet } from '../../src/schema/wallet.ts'
import { encodeSheet, sendable } from '../sheet/link.ts'
import { rowReturnText, shortName } from './format.ts'
import { passForm, PASS_NOTE, PASS_URL } from './pass-request.ts'
import { passDiffers, PASS_VALUES_NOTE } from './pass-values.ts'
import { prefersDark, savePicture } from './picture.ts'
import { cheatSheetImage } from './sheet-image.ts'
import { sheetPictureFile } from './sheet-picture-text.ts'
import { track } from './track.ts'

// The one thing earnrate.dev sends anywhere: what the pass needs
// (pass-request.ts), never amounts or searches.
export function WalletPass({ wallet }: { wallet: Wallet }) {
  const today = localToday()
  const sent = passForm(wallet, today)
  const differs = useMemo(
    () => passDiffers(catalog, wallet, today),
    [wallet, today],
  )
  return (
    <form
      class="wallet-pass"
      method="post"
      action={PASS_URL}
      onSubmit={() => {
        track('apple-wallet')
      }}
    >
      <input type="hidden" name="wallet" value={sent.wallet} />
      <input type="hidden" name="date" value={sent.date} />
      <button type="submit" aria-label="Add to Apple Wallet">
        <img src="/add-to-apple-wallet.svg" alt="" width="126" height="40" />
      </button>
      <p class="muted">
        {differs ? `${PASS_NOTE} ${PASS_VALUES_NOTE}` : PASS_NOTE}
      </p>
    </form>
  )
}

// Drawn and encoded within the tap: Safari opens the share sheet only while
// the tap is fresh.
function saveSheet(sheet: CheatSheet) {
  const blob = cheatSheetImage(sheet, shortName, rowReturnText, prefersDark())
  if (!blob) return
  void savePicture(blob, sheetPictureFile(sheet.quarter), { share: true })
}

const ICON = {
  viewBox: '0 0 24 24',
  'aria-hidden': 'true',
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': '2',
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
} as const

export function SheetSaveImage({ sheet }: { sheet: CheatSheet }) {
  return (
    <button
      type="button"
      class="sheet-icon"
      aria-label="Save as image"
      title="Save as image"
      onClick={() => {
        track('cheat-sheet-image')
        saveSheet(sheet)
      }}
    >
      <svg {...ICON}>
        <path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14" />
      </svg>
    </button>
  )
}

export function SheetNotice({ compact = false }: { compact?: boolean }) {
  const notice = (
    <p class="small">
      {
        'Anyone with the link can see the cards, picks, activations and any memberships or point values included. No card numbers or spending.'
      }{' '}
      {!compact &&
        'Calculated in your browser. No sheet details go to our server.'}
    </p>
  )
  return compact ? (
    <details class="small">
      <summary>
        Anyone with the link can see this sheet. Calculated locally. No sheet
        details sent to us.
      </summary>
      {notice}
    </details>
  ) : (
    notice
  )
}

// Sends a link that opens this sheet on another phone (/sheet), through the
// share sheet where there is one, or copied. The link is made from the
// wallet only when pressed, and holds what site/sheet/link.ts says.
export function useSheetSend(wallet: Wallet) {
  const [copied, setCopied] = useState(false)
  const [shown, setShown] = useState<string | null>(null)
  const send = () => {
    const url = `${location.origin}/sheet#${encodeSheet(catalog, wallet, localToday())}`
    setShown(null)
    if (typeof navigator.share === 'function') {
      navigator.share({ url }).then(
        () => track('cheat-sheet-link'),
        (e: unknown) => {
          if (!(e instanceof DOMException && e.name === 'AbortError'))
            setShown(url)
        },
      )
      return
    }
    const clipboard = navigator.clipboard as Clipboard | undefined
    if (!clipboard) {
      setShown(url)
      return
    }
    clipboard.writeText(url).then(
      () => {
        track('cheat-sheet-link')
        setCopied(true)
        setTimeout(() => setCopied(false), 4000)
      },
      () => setShown(url),
    )
  }
  const button = sendable(catalog, wallet) ? (
    <button
      type="button"
      class="sheet-icon"
      aria-label="Send this cheat sheet"
      title="Send this cheat sheet"
      onClick={send}
    >
      <svg {...ICON}>
        {copied ? (
          <path d="M5 12.5 9.5 17 19 7" />
        ) : (
          <path d="M12 14V3.5M8 7.5l4-4 4 4M8.5 10.5H6v10h12v-10h-2.5" />
        )}
      </svg>
    </button>
  ) : null
  const status =
    copied || shown !== null ? (
      <div class="sheet-sent" role="status">
        <p>
          {copied
            ? 'Link copied. It opens this sheet on another phone.'
            : 'Copy this link. It opens this sheet on another phone:'}
        </p>
        {shown === null ? null : (
          <input
            type="text"
            readOnly
            aria-label="The link"
            value={shown}
            onFocus={(e) => e.currentTarget.select()}
          />
        )}
      </div>
    ) : null
  return { button, status }
}

export function SheetDetails({
  view,
}: {
  view: ReturnType<typeof sheetWording>
}) {
  return (
    <details class="how sheet-notes">
      <summary>How this is worked out</summary>
      {view.assumptions.map((line) => (
        <p key={line}>{line}</p>
      ))}
      {view.rows.map(
        (row) =>
          row.cardId && (
            <div key={row.label}>
              <strong>
                {row.label} · {shortName(row.cardId)}
              </strong>
              {row.rule.map((line) => (
                <p key={line}>{line}</p>
              ))}
              {row.confidence && <p>{row.confidence}</p>}
              {row.evidence && (
                <a href={row.evidence.url}>
                  Bank terms for {shortName(row.cardId)}
                </a>
              )}
            </div>
          ),
      )}
    </details>
  )
}

export function SheetConditions({ text }: { text: string | undefined }) {
  return text ? (
    <span class="row-note" style={{ gridColumn: '1 / -1' }}>
      {text}
    </span>
  ) : null
}

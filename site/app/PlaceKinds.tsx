import { catalog } from 'virtual:catalog'
import {
  placeKindAsk,
  SOMETHING_ELSE,
  unknownStoreTapText,
  unknownStoreWarning,
} from '../../src/engine/text.ts'
import type { MerchantResolution } from '../../src/engine/types.ts'
import { placeKinds } from './place-kinds.ts'
import { track } from './track.ts'

const KINDS = placeKinds(catalog)

// The unknown-store notice above the kinds says to tap one.
export const tapKindNotice = (w: string, merchant: MerchantResolution) =>
  merchant.source === 'none' && w === unknownStoreWarning(merchant.input)
    ? unknownStoreTapText(merchant.input)
    : w

// Asked under the notice for a store earnrate doesn't know, and kept once
// a kind is picked so it can be changed. The pick lives only in the page:
// it isn't saved or put in the address.
export function PlaceKinds({
  merchant,
  kind,
  onKind,
}: {
  merchant: MerchantResolution
  kind: string | null
  onKind: (kind: string | null) => void
}) {
  if (merchant.source !== 'none' && merchant.source !== 'caller') return null
  const pick = (next: string | null) => {
    if (next !== null) track('place-kind')
    onKind(next)
  }
  const inMore = KINDS.more.some((k) => k.key === kind)
  return (
    <div class="place-kinds" role="group" aria-labelledby="place-kinds-ask">
      <p id="place-kinds-ask">{placeKindAsk(merchant.resolvedName)}</p>
      <div class="chips">
        {KINDS.quick.map((k) => (
          <button
            type="button"
            class={kind === k.key ? 'chip on' : 'chip'}
            aria-pressed={kind === k.key}
            key={k.key}
            onClick={() => pick(kind === k.key ? null : k.key)}
          >
            {k.label}
          </button>
        ))}
        <select
          class={inMore ? 'chip on' : 'chip'}
          aria-label={SOMETHING_ELSE}
          value={inMore ? (kind ?? '') : ''}
          onChange={(e) => pick(e.currentTarget.value || null)}
        >
          <option value="">{SOMETHING_ELSE}</option>
          {KINDS.more.map((k) => (
            <option value={k.key} key={k.key}>
              {k.label}
            </option>
          ))}
        </select>
      </div>
    </div>
  )
}

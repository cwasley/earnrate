import { useMemo, useState } from 'preact/hooks'
import { catalog } from 'virtual:catalog'
import {
  alternativesText,
  hiddenRatesText,
  keepOrReplace,
  keepOrReplaceAssumes,
  keepOrReplaceHeadline,
  keepOrReplaceMath,
  keepOrReplaceUnsaid,
  PERKS_NOT_COUNTED,
  replacementExtras,
  replacementKept,
  replacementShort,
  samePointsTag,
  samePointsText,
  transferText,
} from '../../src/engine/keep-or-replace.ts'
import type { Spending } from '../../src/engine/renewal.ts'
import { capitalize, costsFigure } from '../../src/engine/text.ts'
import type { Wallet } from '../../src/schema/wallet.ts'
import { CardArt } from './CardArt.tsx'
import { CardText, MEMBER_CARDS } from './CardLink.tsx'
import { feeLabel, shortName, wholeDollars } from './format.ts'
import { costMark } from './return-text.ts'
import { useToday } from './today.ts'

// Where the spending amounts are entered, for "add them as their own lines".
const SPENDING_TAB = ' in Next card'

// A read of the wallet: nothing here changes it or leaves the browser.
export function KeepOrReplace({
  wallet,
  cardId,
  spending,
}: {
  wallet: Wallet
  cardId: string
  spending: () => Spending
}) {
  const [open, setOpen] = useState<string | null>(null)
  const today = useToday()
  const k = useMemo(
    () => keepOrReplace(catalog, wallet, cardId, today, spending()),
    [wallet, cardId, today],
  )
  if (!k) return null
  const unsaid = keepOrReplaceUnsaid(k)
  const withAll = k.added + k.unsaid.yearly
  const details = [
    unsaid,
    samePointsText(catalog, k),
    transferText(catalog, k),
    hiddenRatesText(k, SPENDING_TAB),
    keepOrReplaceMath(k),
    PERKS_NOT_COUNTED,
    ...keepOrReplaceAssumes(catalog, k, SPENDING_TAB),
  ].filter((t) => t !== '')
  const others = [
    k.samePoints,
    ...k.replacements,
    ...(k.transfer?.result.replacements ?? []),
  ].flatMap((r) => (r === null ? [] : [r.cardId]))
  return (
    <div class="keep-answer" aria-live="polite">
      <p>
        <strong>
          <CardText text={keepOrReplaceHeadline(catalog, k)} ids={others} />
        </strong>
      </p>
      {k.unsaid.yearly > 0 ? (
        <p class="keep-unsaid">
          {Math.round(withAll) > 0
            ? `With all its credits used, the ${shortName(k.cardId)} adds up to ${wholeDollars(withAll)} a year after its fee.`
            : "Its credits aren't counted yet."}{' '}
          Say which you use above.
        </p>
      ) : null}
      {k.replacements.length > 0 ? <h4>Cheaper cards in its place</h4> : null}
      {k.replacements.length > 0 ? (
        <ol class="result-list keep-list">
          {k.replacements.map((r) => {
            const same = alternativesText(catalog, r)
            const shown = open === r.cardId
            return (
              <li class="result" key={r.cardId}>
                <button
                  type="button"
                  class="result-top result-toggle"
                  aria-expanded={shown}
                  onClick={() => setOpen(shown ? null : r.cardId)}
                >
                  <CardArt id={r.cardId} width={32} />
                  <span class="result-name">
                    <strong>{shortName(r.cardId)}</strong>
                    <span class="muted">{replacementShort(k, r)}</span>
                    {r.samePoints ? (
                      <span class="muted">{samePointsTag(catalog, k)}</span>
                    ) : null}
                  </span>
                  <span class="rate" data-cost={costMark(r.net)}>
                    {costsFigure(r.net)}
                    <small>/yr</small>
                  </span>
                </button>
                {shown ? (
                  <>
                    <p class="muted">
                      {capitalize(replacementKept(k, r))}. {feeLabel(r.cardId)}.
                      {same === '' ? null : (
                        <CardText
                          text={` Or ${same}, the same.`}
                          ids={r.alternatives}
                        />
                      )}
                    </p>
                    {replacementExtras(catalog, r).map((line) => (
                      <p class="muted" key={line}>
                        {line}
                      </p>
                    ))}
                    <div class="row-buttons">
                      <a class="row-link" href={`/cards/${r.cardId}`}>
                        See card details
                      </a>
                    </div>
                  </>
                ) : null}
              </li>
            )
          })}
        </ol>
      ) : null}
      {k.members.map((m) => (
        <p class="muted small" key={m}>
          <CardText text={m} ids={MEMBER_CARDS} />
        </p>
      ))}
      <details class="filters keep-assumes">
        <summary>How this is worked out</summary>
        {details.map((line) => (
          <p class="muted small" key={line}>
            <CardText text={line} ids={others} />
          </p>
        ))}
      </details>
    </div>
  )
}

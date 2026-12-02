import {
  TIP_HEART,
  TIP_THANKS,
  TIP_URL,
  tipShown,
  type TipPer,
} from '../tip.ts'

// Its class is the page's usual muted small text: one only this line had
// would tell Cloudflare's analytics that the visitor's gain passed the line.
export function TipThanks({
  gain,
  per,
}: {
  gain: number | null | undefined
  per: TipPer
}) {
  if (!tipShown(gain, per)) return null
  return (
    <p class="muted small" data-tip-thanks="">
      {TIP_THANKS.lead}{' '}
      <a href={TIP_URL} rel="noopener">
        <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
          <path fill="currentColor" d={TIP_HEART} />
        </svg>
        {TIP_THANKS.link}
      </a>
      .
    </p>
  )
}

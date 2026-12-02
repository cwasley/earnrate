// The tip link: the static pages' footer and the one line under a result
// that found the visitor money share it. Stripe's hosted payment page; the
// site only links to it, and nothing about the visitor goes in the link.
export const TIP_URL = 'https://buy.stripe.com/6oU00d7ND9bcdzHbSddQQ00'

export const TIP_HEART =
  'M8 14.3 6.9 13.3C3 9.8.5 7.5.5 4.7.5 2.4 2.3.7 4.5.7c1.3 0 2.6.6 3.5 1.6C8.9 1.3 10.2.7 11.5.7c2.2 0 4 1.7 4 4 0 2.8-2.5 5.1-6.4 8.6L8 14.3Z'

export const TIP_ICON = `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="currentColor" d="${TIP_HEART}"/></svg>`

// The line under a result: the sentence, then the link's words.
export const TIP_THANKS = {
  lead: 'earnrate is free and has no affiliate links. If this helped, you can',
  link: 'leave a tip',
}

// The least a result must find before the line shows, in the dollars the
// result shows: a year's gain on Rate my wallet, one file's on the statement
// check. Below these, asking would get in the way of a small answer.
export const TIP_MIN = { year: 100, statement: 25 } as const

export type TipPer = keyof typeof TIP_MIN

export function tipShown(gain: number | null | undefined, per: TipPer) {
  if (gain === null || gain === undefined || !Number.isFinite(gain))
    return false
  const shown = per === 'year' ? Math.round(gain) : Math.round(gain * 100) / 100
  return shown >= TIP_MIN[per]
}

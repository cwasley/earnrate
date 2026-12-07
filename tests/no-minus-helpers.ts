// `yarn validate` sweeps a named set of cards so each test stays a few
// seconds on a slow CI runner; `yarn check:no-minus` (EARNRATE_NO_MINUS_ALL=1)
// sweeps every card, before a release.
export const EVERY_CARD = process.env.EARNRATE_NO_MINUS_ALL === '1'
export const SWEEP_TIMEOUT = EVERY_CARD ? 180_000 : 20_000

// No-fee cards with and without a foreign transaction fee or with none on
// file, a business card, and fee cards below $395, beside every card whose
// fee is $395 or more.
const SAMPLE = [
  'citi-double-cash',
  'td-bank-target-circle-card',
  'chase-freedom-flex',
  'capital-one-savor',
  'citi-custom-cash',
  'amex-blue-business-plus',
  'amex-blue-cash-preferred',
  'chase-sapphire-preferred',
  'amex-gold',
]

export function sweptCards<
  C extends { id: string; annual_fee?: number | undefined },
>(cards: C[]): C[] {
  const missing = SAMPLE.filter((id) => !cards.some((c) => c.id === id))
  if (missing.length > 0)
    throw new Error(
      `No-minus sample cards not in the catalog: ${missing.join(', ')}`,
    )
  return EVERY_CARD
    ? cards
    : cards.filter((c) => (c.annual_fee ?? 0) >= 395 || SAMPLE.includes(c.id))
}

// Finds a negative figure in text shown to a person: a minus sign (U+2212,
// or the small and fullwidth hyphen-minus) before a digit or "$", any dash
// right after "$", or an ASCII hyphen, figure dash, en dash or em dash right
// before one where it doesn't follow a letter, digit or "%". Dates
// (2026-12-06), card ids (chase-5), phone numbers, slugs and ranges ("Oct 27
// – Oct 30", "$95–$695", "1%–2%") never match: their dash follows a letter,
// digit or "%", or has a space after it.
const NEGATIVE =
  /[−﹣－]\s?[$\d]|\$[−﹣－\-‒–—]\d|(?<![\p{L}\p{N}%])[-‒–—]\$?\d/u

export type Finding = { where: string; text: string }

// Strings only: a negative number in a JSON field is fine, its text isn't.
export function scan(where: string, value: unknown, out: Finding[]): void {
  if (typeof value === 'string') {
    if (NEGATIVE.test(value)) out.push({ where, text: excerpt(value) })
    return
  }
  if (Array.isArray(value)) {
    value.forEach((v, i) => {
      scan(`${where}[${String(i)}]`, v, out)
    })
    return
  }
  if (value !== null && typeof value === 'object')
    for (const [k, v] of Object.entries(value)) scan(`${where}.${k}`, v, out)
}

// The sentence around the first match, so one report line says what's wrong.
function excerpt(text: string): string {
  const at = text.search(NEGATIVE)
  const sentence = text.lastIndexOf('. ', at)
  const start = Math.max(
    text.lastIndexOf('\n', at) + 1,
    sentence < 0 ? 0 : sentence + 2,
  )
  const end = [text.indexOf('\n', at), text.indexOf('. ', at)]
    .filter((i) => i >= 0)
    .reduce((a, b) => Math.min(a, b), text.length)
  return text.slice(start, end + 1).trim()
}

// Lines still allowed to show a minus, each waiting on Collin's wording or
// on a change outside this repo's shared code: `where` narrows it to one
// surface ("app " for the iPhone app's own screens).
export type Allowed = { where?: RegExp; match: RegExp; why: string }

const allows = (a: Allowed, f: Finding) =>
  a.match.test(f.text) && (a.where?.test(f.where) ?? true)

// One line per kind of finding: digits folded, so a hundred cards that
// share a sentence report it once, with a count and where it first showed.
export function unexplained(
  found: Finding[],
  allowed: readonly Allowed[],
): string[] {
  const kinds = new Map<string, { where: string; n: number }>()
  for (const f of found) {
    if (allowed.some((a) => allows(a, f))) continue
    const key = f.text.replace(/\d[\d,.]*/g, 'N')
    const seen = kinds.get(key)
    if (seen) seen.n++
    else kinds.set(key, { where: f.where, n: 1 })
  }
  return [...kinds].map(
    ([text, k]) => `${text}  (${String(k.n)}×, first at ${k.where})`,
  )
}

// An allowance that no longer matches anything should go.
export function unused(
  found: Finding[],
  allowed: readonly Allowed[],
): string[] {
  return allowed
    .filter((a) => !found.some((f) => allows(a, f)))
    .map((a) => a.why)
}

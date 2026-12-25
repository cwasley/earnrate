import { COUNTRY_CODE } from './common.ts'

// Apart from common.ts, which also loads where Intl.DisplayNames may be missing.
const REGIONS = new Intl.DisplayNames(['en'], {
  type: 'region',
  fallback: 'none',
})

// A typed code as the engine takes it, or null when it's no country's. "UK"
// is how people type GB.
export function countryCode(typed: string): string | null {
  const code = typed.toUpperCase()
  if (code === 'UK') return 'GB'
  return COUNTRY_CODE.test(code) && REGIONS.of(code) !== undefined ? code : null
}

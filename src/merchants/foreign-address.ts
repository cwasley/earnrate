// Endings stores in that country use, with the country's code where it's
// another. Left out: endings mostly used as ordinary names (co, io, ai, tv,
// me, is, to) and U.S. territories', where a purchase stays a U.S. one.
const COUNTRY_ENDINGS = new Set(
  'ae at au be bg ca ch cl cn cz de dk ee eg es fi fr gr hk hr hu ie in it jp kr lt lu lv mx nl no nz ph pl pt ro ru sa se sg si sk tw ua uk vn'.split(
    ' ',
  ),
)
// Endings that name the country only after "co" or "com": claude.co isn't
// Colombian, and a .my or .id address is often just a name.
const AFTER_COMPANY = new Set(
  'ar bd bh bo br co cr cy do ec gh gt hn id il jm ke kh kw ma mt my ng ni np om pa pe pk py qa rs sv th tr tz ug uy ve za'.split(
    ' ',
  ),
)
const COMPANY = new Set(['co', 'com'])

// Share links and names of companies elsewhere that only spell a word.
const NAMES = new Set([
  'cnn.it',
  'flic.kr',
  'linktr.ee',
  'lnkd.in',
  'msft.it',
  'pin.it',
  'redd.it',
  'spoti.fi',
  'youtu.be',
])

// One word of what's typed that is a web address, and its host. A name before
// an "@" isn't the site it opens, so such a word only counts after "https://".
const ADDRESS =
  /^["'(]*(?:https?:\/\/(?:[^/\s?#\\@]*@)?)?((?:[\p{L}\p{N}_'’-]+\.)+[a-z]{2,})\.?(?::\d+)?(?:[/?#]\S*)?[)"',.!?;:]*$/iu

export type ForeignAddress = { address: string; country: string }

// The country the one web address in some text is in, by its ending. None for
// a U.S. address, or when there are two and either could be the store.
export function foreignAddress(text: string): ForeignAddress | null {
  const hosts = text
    .trim()
    .split(/\s+/)
    .flatMap((word) => ADDRESS.exec(word)?.[1] ?? [])
  const [host] = hosts
  if (host === undefined || hosts.length > 1) return null
  const address = host.toLowerCase().replace(/^www\d*\./, '')
  const labels = address.split('.')
  const ending = labels.pop() ?? ''
  const company = COMPANY.has(labels.at(-1) ?? '')
  if (company) labels.pop()
  if (
    (labels.at(-1) ?? '').length < 2 ||
    NAMES.has(address) ||
    !(COUNTRY_ENDINGS.has(ending) || (company && AFTER_COMPANY.has(ending)))
  )
    return null
  return { address, country: ending === 'uk' ? 'GB' : ending.toUpperCase() }
}

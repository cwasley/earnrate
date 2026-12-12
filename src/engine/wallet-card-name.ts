// Which saved card a card's name in Apple Wallet means ("Gold Card",
// "Sapphire Preferred"), for purchases the iPhone app logs from Apple Pay.
// A wrong card books spending against the wrong caps and bonus, so a name
// counts as a card only when it fits exactly one saved card. Node-free.
import type { Catalog } from '../schema/catalog.ts'
import { labelHasCardNumber } from '../schema/card-number.ts'
import type { Wallet } from '../schema/wallet.ts'
import { shortCardName } from './text.ts'

// Words that say nothing about which card it is.
const NOISE = new Set([
  'card',
  'credit',
  'the',
  'from',
  'of',
  'visa',
  'mastercard',
  'signature',
  'infinite',
  'world',
  'elite',
])

const tokens = (text: string) =>
  text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9+]+/)
    .filter((w) => w !== '' && !NOISE.has(w))

// The name as kept on the phone: never a card number, and no last four.
export function walletCardName(name: string): string {
  if (labelHasCardNumber(name)) return ''
  return name
    .replace(/[•·*]+/g, ' ')
    .replace(/\d{4,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export type WalletCardMatch = {
  cardId: string | null // only when exactly one saved card fits
  // The saved cards to offer first when it's asked: those that fit, or
  // else those from the issuer the name mentions.
  candidates: string[]
}

export function matchWalletCard(
  catalog: Catalog,
  wallet: Wallet,
  name: string,
): WalletCardMatch {
  const words = tokens(walletCardName(name))
  const asked = new Set(words)
  if (asked.size === 0) return { cardId: null, candidates: [] }
  const fits: string[] = []
  const sameIssuer: string[] = []
  for (const held of wallet.cards) {
    const card = catalog.cards.find((c) => c.id === held.id)
    if (!card) continue
    const issuer = catalog.issuers.find((i) => i.id === card.issuer)
    const issuerWords = new Set(
      [issuer?.name ?? card.issuer, ...(issuer?.search ?? [])].flatMap(tokens),
    )
    const names = [
      card.name,
      shortCardName(card.name),
      ...(card.short_name === undefined ? [] : [card.short_name]),
      ...(held.checkout_label === undefined
        ? []
        : [walletCardName(held.checkout_label)]),
    ]
    const known = new Set([...names.flatMap(tokens), ...issuerWords])
    // Every word of one of its names, leaving out the issuer's unless the
    // name is nothing else ("Bilt").
    const own = (n: string) => {
      const all = tokens(n)
      const product = all.filter((w) => !issuerWords.has(w))
      return product.length > 0 ? product : all
    }
    const named = names.some((n) => {
      const product = own(n)
      return product.length > 0 && product.every((w) => asked.has(w))
    })
    // The issuer's name for a family of its cards ("Discover it"): its whole
    // name and more of its search words, the way the card's name starts.
    // The issuer's name alone, or a short form of it ("Caltech EFCU"),
    // never is: debit cards carry those too.
    const bank = tokens(issuer?.name ?? card.issuer)
    const full = tokens(card.name)
    const family =
      words.length > bank.length &&
      bank.every((w, i) => words[i] === w) &&
      words.every((w, i) => issuerWords.has(w) && full[i] === w)
    if ((named || family) && [...asked].every((w) => known.has(w)))
      fits.push(held.id)
    else if ([...asked].some((w) => issuerWords.has(w)))
      sameIssuer.push(held.id)
  }
  if (fits.length === 1) return { cardId: fits[0] ?? null, candidates: fits }
  return { cardId: null, candidates: fits.length > 0 ? fits : sameIssuer }
}

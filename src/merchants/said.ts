import type { Channel, MerchantResolution } from '../engine/types.ts'
import type { Catalog } from '../schema/catalog.ts'
import type { PurchaseWords } from '../schema/perks.ts'
import {
  knownStore,
  NEARBY,
  normalizeMerchantName,
  resolveMerchantById,
  withoutLike,
} from './resolve.ts'

type Resolve = (text: string) => MerchantResolution
type GiftCard = NonNullable<MerchantResolution['giftCard']>

const within = (category: string, among: readonly string[]) =>
  among.some((c) => category === c || category.startsWith(`${c}.`))

const without = (text: string, words: string) =>
  ` ${text} `.replace(` ${words} `, ' ').trim()

// The longest words for a gift card in some text. A gift card holder isn't
// one, and paying with a gift card isn't buying one.
const giftWords = (
  { gift_cards }: PurchaseWords,
  text: string,
): string | undefined =>
  gift_cards.words
    .filter(
      (w) =>
        ` ${text} `.includes(` ${w} `) &&
        !` ${text} `.includes(` ${w} holder`) &&
        !/\b(?:with|using|use)\b/.test(` ${text} `.split(` ${w} `)[0] ?? ''),
    )
    .sort((a, b) => b.length - a.length)[0]

type PaymentKind = NonNullable<
  Catalog['purchaseTerms']
>['cash_like']['kinds'][number]
const paymentKeys = new WeakMap<
  PaymentKind,
  { name: string; key: string; sold: boolean }[]
>()

function keysOf(kind: PaymentKind) {
  const kept = paymentKeys.get(kind)
  if (kept) return kept
  const keys = kind.names.map((name) => ({
    name,
    key: normalizeMerchantName(name),
    sold: kind.at_stores.includes(name),
  }))
  paymentKeys.set(kind, keys)
  return keys
}

// A statement line that says it's a gift card. Whose it is isn't read.
export function giftCardLine(
  catalog: Catalog,
  description: string,
): Pick<MerchantResolution, 'giftCard'> {
  const words = catalog.perks?.purchase_words
  const said = words && giftWords(words, normalizeMerchantName(description))
  return said === undefined
    ? {}
    : { giftCard: { words: said, of: '', own: false } }
}

// Words that say how, how much or how many, never whose gift card it is.
const SAYS_NOTHING = new Set(
  'a an the my our some any new and of buy buying get getting purchase purchasing pay paying store online app order e at from in inside for to through via on near me digital electronic physical plastic dollar dollars'.split(
    ' ',
  ),
)
const telling = (text: string) =>
  text
    .split(' ')
    .filter((w) => w.length > 1 && !/^[\d.]+$/.test(w) && !SAYS_NOTHING.has(w))
    .join(' ')

const LEAD =
  /^(?:(?:buy|buying|get|getting|purchase|purchasing|pay|paying|a|an|the|my|our|some|any|at|on|for|from|\d[\d.]*(?:\s+dollars?)?)\s+)+/

const ARTICLE = /^(?:(?:a|an|the|my|our)\s+)+/

// "Target Field" and "Kroger Field" are stadiums, not the stores.
const VENUE = /^(?:field|center|centre|arena|stadium|park)\b/

// The store some text starts with, and the words after its name.
function storeFirst(catalog: Catalog, text: string) {
  for (const t of [text, text.replace(ARTICLE, '')]) {
    const at = knownStore(catalog, t)
    const rest = at ? t.slice(at.key.length).trim() : ''
    if (at && !VENUE.test(rest)) return { ...at, rest }
  }
  return null
}

const INSIDE = /^(?:located )?(?:(?:in|inside|at|within) )?/

// Two stores, one of which a card's terms place inside the other, in either
// order: "starbucks in target", "target starbucks".
function nested(catalog: Catalog, words: PurchaseWords, text: string) {
  const one = storeFirst(catalog, text)
  const two = one && storeFirst(catalog, one.rest.replace(INSIDE, ''))
  if (!two) return null
  for (const [store, host] of [
    [one, two],
    [two, one],
  ] as const) {
    const at = host.merchant.id
    const cards = words.inside
      .filter((i) => i.store === store.merchant.id && i.at === at)
      .map((i) => i.card)
    if (cards.length > 0)
      return { ...store, rest: two.rest, host: host.key, inside: { at, cards } }
  }
  return null
}

// A store, with what the words after its name say of where and how it's paid.
function storeWith(resolve: Resolve, name: string, rest: string) {
  const { place, channelWords, channel } = resolve(`${name} ${rest}`.trim())
  return {
    ...resolve(name),
    ...(place && { place }),
    ...(channelWords && { channelWords, channel }),
  }
}

// Every way to split text at one of some words.
const splits = (text: string, at: RegExp): { thing: string; name: string }[] =>
  [...text.matchAll(at)]
    .map((m) => ({
      thing: text.slice(0, m.index).trim(),
      name: text.slice(m.index + m[0].length).trim(),
    }))
    .filter((s) => s.name !== '')

const SOLD_AT = / (?:at|from|in|inside|through|thru|via|on)(?= )/g
const BOUGHT_FOR = / (?:for|to)(?= )/g

// Whose gift card the words on each side of `words` say it is: the store's
// own when none do.
function whose(
  catalog: Catalog,
  words: PurchaseWords,
  storeId: string | null,
  said: string,
  text: string,
): Pick<GiftCard, 'own' | 'of'> {
  const cut = ` ${text} `.indexOf(` ${said} `)
  const strip = (side: string) =>
    telling(words.gift_cards.words.reduce(without, side))
  const before = strip(text.slice(0, Math.max(0, cut)))
  const after = text.slice(cut + said.length)
  const meant = splits(after, BOUGHT_FOR).at(-1)?.name.split(' ') ?? []
  return {
    of: `${before} ${strip(after)}`.trim(),
    own:
      before === '' &&
      !meant.some((_, i) => {
        const named = knownStore(catalog, meant.slice(i).join(' '))
        return named !== null && named.merchant.id !== storeId
      }),
  }
}

// "To use at Costco" isn't bought there.
const USED = /\buse$/

const ON_THE_WEB = /\b(?:online|website|web|browser)\b/

// "Delta gift card", "$50 target gift card", "visa gift card at kroger",
// "apple gift card target": the store that sells it, wherever it's named.
function soldGiftCard(
  catalog: Catalog,
  words: PurchaseWords,
  typed: string,
  said: string,
  found: MerchantResolution,
  resolve: Resolve,
): MerchantResolution {
  const brands = words.gift_cards.terms.flatMap((t) => t.of ?? [])
  const first = (names: string[]) =>
    names.map((n) => storeFirst(catalog, n)).find((s) => s !== null)
  const after = typed.slice(typed.indexOf(said) + said.length).trim()
  const soldAt = splits(typed, SOLD_AT)
    .filter((s) => ` ${s.thing} `.includes(` ${said} `) && !USED.test(s.thing))
    .map((s) => s.name)
    .reverse()
  const inner = soldAt
    .map((n) => nested(catalog, words, n))
    .find((s) => s !== null)
  const seller = inner ?? first(soldAt)
  const kindOfStore =
    !seller && soldAt.some((n) => resolve(n).source === 'category')
  const named =
    seller ??
    first([
      ...(/^(?:at|for|to|in|on)\b/.test(after) ? [] : [after]),
      typed,
      typed.replace(LEAD, ''),
      brands.reduce(without, telling(without(typed, said))),
      ...splits(typed, BOUGHT_FOR)
        .map((s) => s.name)
        .reverse(),
    ])
  // A travel site's rate is for bookings, and a kind of store isn't one store.
  const at =
    kindOfStore || (found.source === 'none' && named?.merchant.kind)
      ? undefined
      : named
  const store = at
    ? storeWith(resolve, at.key, without(at.rest, said))
    : withoutLike(found)
  const how = /app/i.test(found.channelWords ?? '')
    ? 'app'
    : ON_THE_WEB.test(typed) || at?.key.endsWith('.com')
      ? 'web'
      : /\bapp\b/.test(typed)
        ? 'app'
        : undefined
  return {
    ...store,
    input: found.input,
    ...(inner && { inside: inner.inside }),
    ...(found.channelWords && {
      channelWords: found.channelWords,
      channel: found.channel,
    }),
    giftCard: {
      words: said,
      ...whose(
        catalog,
        words,
        store.merchantId,
        said,
        [at?.key, inner?.host].reduce<string>(
          (text, key) => (key ? without(text, key) : text),
          typed,
        ),
      ),
      ...(how && { how }),
    },
  }
}

// "Starbucks in Target": a store a card's terms place inside its own.
function insideAnother(
  catalog: Catalog,
  words: PurchaseWords,
  found: MerchantResolution,
  typed: string,
): MerchantResolution {
  const store = [typed, typed.replace(LEAD, '')]
    .map((t) => nested(catalog, words, t))
    .find((s) => s?.merchant.id === found.merchantId)
  if (!store) return found
  const rest = { ...found }
  delete rest.place
  return { ...rest, inside: store.inside }
}

const THING_AT = / (?:in|inside|at|within|from)(?= )/g

// Words for a place to eat, not for a meal: "restaurant", not "lunch".
const EATING_PLACE =
  /\b(?:restaurants?|cafes?|coffee shops?|bars?|pubs?|diners?|eatery|dining)$/

// A kind of purchase before a store that sells it: "groceries at Target" is
// Target, and "gas at Costco" Costco Gas.
function thingAt(
  catalog: Catalog,
  words: PurchaseWords,
  found: MerchantResolution,
  typed: string,
  resolve: Resolve,
): MerchantResolution {
  for (const { thing, name } of splits(typed, THING_AT)) {
    const bare = thing.replace(LEAD, '')
    const head = resolve(bare)
    if (head.source !== 'category' || head.place) continue
    const inner = nested(catalog, words, name)
    const at = inner ?? storeFirst(catalog, name)
    if (!at) continue
    const { merchant, key } = at
    const rest = ` ${at.rest}`.replace(NEARBY, '').trim()
    const later = rest.split(' ').map((_, i, all) => all.slice(i).join(' '))
    if (later.some((words) => storeFirst(catalog, words))) return found
    const sold = words.sold_in.some(
      (s) =>
        within(head.category, s.things) && within(merchant.category, s.stores),
    )
    const own =
      found.source === 'none' &&
      !within(head.category, ['drugstore']) &&
      (within(head.category, [merchant.category]) ||
        within(merchant.category, [head.category])) &&
      !(within(merchant.category, ['travel']) && rest !== '')
    if (merchant.kind !== undefined) return found
    if (sold || within(head.category, ['gas'])) {
      const counter = storeWith(resolve, `${key} ${bare}`, rest)
      if (
        counter.source !== 'none' &&
        counter.merchantId !== merchant.id &&
        within(counter.category, [head.category])
      )
        return { ...counter, input: found.input }
    }
    // A restaurant in a store is a place of its own, except in a warehouse
    // club, which may not take the card a restaurant would.
    const apart =
      EATING_PLACE.test(thing) && !within(merchant.category, ['warehouse_club'])
    const store = storeWith(resolve, key, rest)
    // "Dinner at Shaws Crab House" isn't at Shaw's.
    const unread =
      within(head.category, ['dining']) &&
      rest !== '' &&
      !store.place &&
      !store.channelWords
    return !unread && (own || (sold && !apart))
      ? {
          ...store,
          input: found.input,
          ...(inner && { inside: inner.inside }),
        }
      : found
  }
  return found
}

// What a casino sells besides bets: "casino for dinner". Where the casino is
// doesn't count ("casino chips at the hotel").
const STAY_OR_MEAL =
  /\b(?:hotel|room|stay|breakfast|brunch|lunch|dinner|buffet|restaurant|food|drink|show|parking)s?\b/
const WHERE = / (?:at|in|on) .*?(?= for |$)/g

// A payment many banks don't count as a purchase, typed by itself or with
// what it's for: "venmo", "venmo to my landlord", "lottery tickets". With
// anything else after the name it's another business. A store found in the
// same words doesn't change what's paid: "espn bet", "usps money order".
function cashLike(
  catalog: Catalog,
  found: MerchantResolution,
  typed: string,
): MerchantResolution | null {
  const terms = catalog.purchaseTerms?.cash_like
  if (!terms || (found.source !== 'none' && found.merchantId === null))
    return null
  const whole = typed.replace(NEARBY, '')
  const text = whole.replace(LEAD, '').replace(/^(\S+)\.com\b/, '$1')
  const isStore = knownStore(catalog, typed, true) !== null
  const stayOrMeal = STAY_OR_MEAL.test(text.replace(WHERE, ''))
  // Whether only words that leave the name's meaning follow it. Money goes "to"
  // someone or "for" something, even where the name starts with a store's
  // ("apple cash").
  const follows = (rest: string, place: boolean) => {
    const next = rest.split(' ').find((w) => !terms.after.includes(w))
    return (
      rest === '' ||
      next === undefined ||
      next === 'to' ||
      next === 'for' ||
      (place && /^(?:from|at|on|in|via|through)$/.test(next))
    )
  }
  for (const kind of terms.kinds) {
    const said = {
      category: 'other',
      confidence: 'low' as const,
      cashLike: {
        kind: kind.id,
        what: kind.what,
        ...(kind.plural && { plural: kind.plural }),
      },
    }
    if (found.merchantId !== null && kind.stores.includes(found.merchantId))
      return { ...found, ...said }
    if (isStore || (kind.id === 'betting' && stayOrMeal)) continue
    const name = keysOf(kind).find(({ key, sold }) => {
      if (` ${text} `.startsWith(` ${key} `))
        return follows(
          text.slice(key.length).trim(),
          found.merchantId === null || sold,
        )
      const at = sold ? ` ${whole} `.indexOf(` ${key} `) : -1
      return (
        at > 0 &&
        follows(whole.slice(at + key.length).trim(), false) &&
        storeFirst(catalog, whole.slice(0, at).trim())?.rest === ''
      )
    })?.name
    if (name !== undefined)
      return {
        ...found,
        ...said,
        merchantId: null,
        resolvedName: name,
        likelyMcc: null,
        accepts: null,
        ambiguity: null,
        // A store's own, unless the words typed say how it's paid.
        channel:
          found.merchantId === null || found.channelWords
            ? found.channel
            : null,
        bookedVia: [],
        source: 'override',
      }
  }
  return null
}

const SENT_THROUGH = /^(apple pay|paypal) to (.+)$/
const TO_DO = /^(?:pay|buy|get|use|order|book|go|checkout|check out)\b/

// "apple pay to mom" and "paypal to mom" are sending money, though both also
// pay stores. A store or kind of purchase after "to" is that one ("apple pay
// to target"), and a thing to do names nobody ("paypal to pay a bill").
function sentTo(
  catalog: Catalog,
  found: MerchantResolution,
  typed: string,
  resolve: Resolve,
): MerchantResolution | null {
  const [, how, rest = ''] =
    SENT_THROUGH.exec(
      typed.replace(LEAD, '').replace(/^paypal\.com\b/, 'paypal'),
    ) ?? []
  if (how === undefined) return null
  const to = rest.replace(ARTICLE, '')
  const place = withSaid(catalog, to, resolve(to), resolve)
  if (place.source !== 'none') return place
  if (TO_DO.test(rest)) return null
  const sent = cashLike(catalog, found, 'apple cash')
  return how === 'apple pay' || !sent?.cashLike
    ? sent
    : {
        ...sent,
        resolvedName: 'PayPal',
        cashLike: { ...sent.cashLike, through: 'paypal' },
      }
}

// The page of a web address: "/gift-cards" on delta.com.
const PAGE = /^(?:https?:\/\/)?[^\s/?#]+\.[a-z]{2,}[/?#](\S+)$/i

// Reads the words typed with a store that change what's bought or where.
// Every other word leaves the answer as it was. `resolve` answers other text
// without reading them.
export function withSaid(
  catalog: Catalog,
  text: string,
  found: MerchantResolution,
  resolve: Resolve,
): MerchantResolution {
  const words = catalog.perks?.purchase_words
  if (!words || found.bookedThrough || found.place?.abroad === true)
    return found
  const page = PAGE.exec(text.trim())?.[1]
  if (page !== undefined) {
    const path = normalizeMerchantName(page.replace(/\W+/g, ' '))
    const said = giftWords(words, path)
    return found.merchantId === null || said === undefined
      ? found
      : {
          ...found,
          giftCard: {
            words: said,
            ...whose(catalog, words, found.merchantId, said, path),
            how: 'web',
          },
        }
  }
  const typed = normalizeMerchantName(text)
  const said = giftWords(words, typed)
  const cash =
    said === undefined
      ? (sentTo(catalog, found, typed, resolve) ??
        cashLike(catalog, found, typed))
      : null
  if (cash) return cash
  if (knownStore(catalog, typed, true)) return found
  if (said !== undefined)
    return soldGiftCard(catalog, words, typed, said, found, resolve)
  return found.merchantId === null
    ? thingAt(catalog, words, found, typed, resolve)
    : insideAnother(catalog, words, found, typed)
}

const THE_SITE =
  'online|on the web|(?:on (?:the|its|their) )?web ?site|on (?:its|their) site'
const ONLINE = new RegExp(`(^|[\\s(])(${THE_SITE})(?=[,.!?)]*(?:\\s|$))`, 'i')
// "Online order at", "shop online at": the store comes next.
const ONLINE_FIRST = new RegExp(
  `^(?:(?:an?|my|the) )?(?:(?:buy|buying|bought|order|ordering|ordered|purchase|purchasing|shop|shopping|pay|paying) )?(${THE_SITE})(?: (?:orders?|purchases?|shopping|store|shop))?(?: (?:at|from|on|with|through|via|for))? `,
  'i',
)
// An order paid at the counter isn't an online purchase to the cards that pay
// more for one, and no card's terms say which a pickup order is. A store's
// app can be used at its counter.
const MAYBE_NOT_ONLINE =
  /n['’]t\b|\b(?:not|never|offline|instead|than|app|in[- ]person|in[- ]stores?|(?:at|in|from) (?:the|a|my) (?:local )?(?:store|counter|register)|pick(?:ed|ing)?[- ]?up|curbside|(?:by|over the) phone)\b/i

// Kinds that are something else when bought online: movies are rented or
// streamed, coffee is beans, and "everything" is no kind at all.
const OTHERWISE_ONLINE = ['movie_theaters', 'dining.fast_food', 'other']
// From the supermarket's own site or a delivery service: some cards pay the
// two differently, so it's likely the first and never sure.
const SOLD_TWO_WAYS_ONLINE = 'grocery.supermarket'

// "Best buy online", "online target": the store, bought from on its website,
// and "groceries online" the kind of purchase.
// `asGiven` is what the words are without this, and `resolve` answers the
// text left when the words for the website are taken out.
export function withSaidOnline(
  catalog: Catalog,
  text: string,
  asGiven: MerchantResolution,
  resolve: Resolve,
): MerchantResolution {
  const typed = text.trim().replace(/\s+/g, ' ')
  const said = ONLINE.exec(typed)?.[2]
  if (said === undefined || MAYBE_NOT_ONLINE.test(typed)) return asGiven
  // A store with such a word in its own name.
  const own = knownStore(catalog, normalizeMerchantName(typed))?.key
  if (own !== undefined && ONLINE.test(own)) return asGiven
  // "On" can start the store's own name (On The Border), so it's kept first.
  const read = [typed.replace(ONLINE, '$1'), typed.replace(ONLINE_FIRST, '')]
    .filter((t) => t !== typed)
    .map((t) =>
      t
        .replace(/\(\s*\)/, '')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .flatMap((t) => [t, t.replace(/['’]s(?=\s|$)/i, '')])
    .map(resolve)
  const found = read.find((r) => r.merchantId !== null)
  const kind = read.find(
    (r) => r.source === 'category' && !within(r.category, OTHERWISE_ONLINE),
  )
  const twoWays = kind?.category === SOLD_TWO_WAYS_ONLINE
  // Titled by its own words, as "groceries in store" is. "Grocery online" is
  // also the id of the delivery services' category.
  if (
    !found &&
    kind &&
    (asGiven.source === 'none' || (asGiven.source === 'category' && twoWays))
  )
    return {
      ...kind,
      channelWords: said,
      ...(twoWays && kind.channel === 'online' && { confidence: 'medium' }),
    }
  if (
    !found ||
    asGiven.source === 'category' ||
    (asGiven.merchantId !== null &&
      asGiven.merchantId !== found.merchantId &&
      !knownStore(catalog, normalizeMerchantName(found.input), true))
  )
    return asGiven
  return {
    ...found,
    input: asGiven.input,
    channelWords: said,
    ...(found.giftCard && {
      giftCard: { ...found.giftCard, how: found.giftCard.how ?? 'web' },
    }),
  }
}

// A pickup truck isn't an order picked up.
const PICKED_UP = 'pick(?:ed|ing)?[- ]?up(?! trucks?\\b)|curbside'
const PICKUP = new RegExp(`\\b(?:${PICKED_UP})\\b`, 'i')

// The words said with it, before and after: "buy online, pick up in store".
const HOW_ORDERED =
  'buy|bought|buying|order|orders|ordered|ordering|online|and|&|then|curbside'
const pickupPhrase = (before = '(?!)') =>
  new RegExp(
    `(?:(?<=^|\\s)(?:${before})[,\\s]+)*\\b(?:${PICKED_UP})\\b` +
      '(?:\\s+(?:(?:an?|my|the)\\s+)?(?:online\\s+)?orders?\\b)?' +
      '(?:\\s+online\\b)?(?:,?\\s+(?:in|at)\\s+(?:the\\s+)?stores?\\b(?!\\.\\w))?',
    'gi',
  )
// The words before it can end a name ("best buy pickup", "pet store pickup"),
// so they're kept first.
const PICKUP_PHRASES = [
  pickupPhrase(),
  pickupPhrase(HOW_ORDERED),
  pickupPhrase(`${HOW_ORDERED}|in[- ]store|store`),
]

// "Hotel pickup" is as often a ride from the hotel as an order.
const RIDES_AND_STAYS = ['travel', 'transit', 'cruise_excursion']

// The page in a web address isn't something said with it.
const PAGE_OF_ADDRESS = /(\S\.[a-z]{2,})\/\S*/gi

// An address names the store a pickup order is from, and doesn't say it's
// paid online.
function asOrdinary(
  catalog: Catalog,
  text: string,
  found: MerchantResolution,
): MerchantResolution {
  const { merchantId, channelWords, giftCard, cashLike } = found
  if (
    merchantId === null ||
    channelWords !== undefined ||
    found.channel !== 'online'
  )
    return found
  const store = resolveMerchantById(catalog, merchantId, null)
  if (!store || store.channel === 'online') return found
  const { channel, category, likelyMcc, accepts } = store
  const ordinary = {
    ...found,
    channel,
    ...(!cashLike && { category, likelyMcc, accepts }),
  }
  if (!giftCard || ON_THE_WEB.test(text.toLowerCase())) return ordinary
  const { words, of, own } = giftCard
  return { ...ordinary, giftCard: { words, of, own } }
}

// "Best buy online pickup", "pickup at target", "grocery pickup": whether the
// answer turns on how it's paid is for the ranking to say. `resolve` answers
// the text left when the words for it are taken out.
export function withSaidPickup(
  catalog: Catalog,
  text: string,
  asGiven: MerchantResolution,
  given: Channel | null,
  resolve: Resolve,
): MerchantResolution {
  const words = PICKUP.exec(text.replace(PAGE_OF_ADDRESS, '$1'))?.[0]
  if (words === undefined) return asGiven
  const own = knownStore(catalog, normalizeMerchantName(text))?.key
  if (own !== undefined && PICKUP.test(own)) return asGiven
  const isPlace = (r: MerchantResolution) =>
    r.merchantId !== null ||
    (r.source === 'category' && !within(r.category, RIDES_AND_STAYS))
  const read =
    asGiven.source === 'none'
      ? PICKUP_PHRASES.map((phrase) =>
          resolve(
            text
              .replace(phrase, ' ')
              .trim()
              .replace(/^(?:at|from|in|for|online)\s+/i, '')
              .replace(/\s+(?:for|to|by|via|with|online)$/i, '')
              .replace(/\s+/g, ' '),
          ),
        ).find(isPlace)
      : undefined
  const typed = read ?? asGiven
  if (!isPlace(typed)) return asGiven
  const found = given === null ? asOrdinary(catalog, text, typed) : typed
  const { place, ...rest } = found
  return {
    ...rest,
    ...(found.merchantId !== null && { input: asGiven.input }),
    // "In store pickup" isn't a place.
    ...(place && !/^in[- ]stores?\b/i.test(place.words) && { place }),
    ...(given === null && { pickup: words }),
  }
}

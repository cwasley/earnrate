import { readFile } from 'node:fs/promises'
import { writeFileAtomic } from './atomic-write.ts'
import { parseWalletText, unreadableWalletText } from './load.ts'
import { isDeepStrictEqual } from 'node:util'
import {
  isMap,
  isSeq,
  parseDocument,
  stringify,
  type Node,
  type YAMLMap,
} from 'yaml'
import {
  applyBonusBooking,
  applyBooking,
  applyCreditBooking,
  applyMilestoneBooking,
  type BonusBooking,
  type CapBooking,
  type CreditBooking,
  type MilestoneBooking,
} from '../engine/record.ts'
import type { CardFields } from '../engine/wallet-change.ts'
import {
  WALLET_VERSION,
  WalletSchema,
  type PastCard,
  type Wallet,
} from '../schema/wallet.ts'

type CardEntry = CardFields & { id: string }

const NEW_WALLET = `# Your earnrate wallet: the cards you hold, by id. Never card numbers.
# Format: https://github.com/cwasley/earnrate#your-wallet

`

const BY_HAND = 'edit the wallet by hand'

const lineStart = (text: string, at: number) =>
  text.lastIndexOf('\n', at - 1) + 1

function afterLine(text: string, at: number): number {
  const end = text.indexOf('\n', at)
  return end === -1 ? text.length : end + 1
}

function insertLines(text: string, at: number, lines: string): string {
  const head = text.slice(0, at)
  const gap = head.length > 0 && !head.endsWith('\n') ? '\n' : ''
  return `${head}${gap}${lines}${text.slice(at)}`
}

function range(node: unknown): [number, number, number] {
  const r = (node as Node | null)?.range
  if (!r) throw new Error(`a wallet value has no source position; ${BY_HAND}`)
  return r
}

const keyOf = (pair: { key: unknown }) =>
  (pair.key as { value?: unknown } | null)?.value

const scalar = (value: string) => stringify(value).trimEnd()
const flowList = (ids: string[]) => `[${ids.join(', ')}]`

function fieldLines(field: keyof CardFields, f: CardFields, indent: string) {
  switch (field) {
    case 'added':
    case 'checkout_label':
    case 'anniversary':
    case 'opened': {
      const value = f[field]
      return value == null ? '' : `${indent}${field}: ${scalar(value)}\n`
    }
    case 'activated':
      return f.activated === undefined
        ? ''
        : `${indent}activated: ${flowList(f.activated)}\n`
    case 'enrolled':
      return f.enrolled === undefined
        ? ''
        : `${indent}enrolled: ${flowList(f.enrolled)}\n`
    case 'skipped_credits':
      return f.skipped_credits === undefined
        ? ''
        : `${indent}skipped_credits: ${flowList(f.skipped_credits)}\n`
    case 'night_values': {
      if (f.night_values === undefined) return ''
      const entries = Object.entries(f.night_values)
        .map(([key, dollars]) => `${indent}  ${key}: ${String(dollars)}\n`)
        .join('')
      return entries === '' ? '' : `${indent}night_values:\n${entries}`
    }
    case 'credit_usage': {
      if (f.credit_usage === undefined) return ''
      const entries = Object.entries(f.credit_usage)
        .map(
          ([key, u]) =>
            `${indent}  ${key}: { period: ${scalar(u.period)}, used: ${String(u.used)} }\n`,
        )
        .join('')
      return entries === '' ? '' : `${indent}credit_usage:\n${entries}`
    }
    case 'cap_usage': {
      if (f.cap_usage === undefined) return ''
      const caps = Object.entries(f.cap_usage)
        .map(
          ([key, u]) =>
            `${indent}  ${key}: { period: ${scalar(u.period)}, spent: ${String(u.spent)} }\n`,
        )
        .join('')
      return caps === '' ? '' : `${indent}cap_usage:\n${caps}`
    }
    case 'milestone_usage': {
      if (f.milestone_usage === undefined) return ''
      const entries = Object.entries(f.milestone_usage)
        .map(
          ([key, u]) =>
            `${indent}  ${key}: { period: ${scalar(u.period)}, spent: ${String(u.spent)} }\n`,
        )
        .join('')
      return entries === '' ? '' : `${indent}milestone_usage:\n${entries}`
    }
    case 'bonus': {
      if (!f.bonus) return ''
      const b = f.bonus
      return [
        `${indent}bonus:\n`,
        `${indent}  opened: ${scalar(b.opened)}\n`,
        `${indent}  spent: ${String(b.spent)}\n`,
        b.spend === undefined ? '' : `${indent}  spend: ${String(b.spend)}\n`,
        b.by === undefined ? '' : `${indent}  by: ${scalar(b.by)}\n`,
        b.points === undefined
          ? ''
          : `${indent}  points: ${String(b.points)}\n`,
        b.dollars === undefined
          ? ''
          : `${indent}  dollars: ${String(b.dollars)}\n`,
        b.statement_credit ? `${indent}  statement_credit: true\n` : '',
        b.met === undefined ? '' : `${indent}  met: ${scalar(b.met)}\n`,
      ].join('')
    }
    case 'bonus_received': {
      const value = f.bonus_received
      return value == null
        ? ''
        : `${indent}bonus_received: ${value === false ? 'false' : scalar(value)}\n`
    }
    case 'chosen':
    case 'next_chosen': {
      const set = f[field]
      if (!set) return ''
      const starts = Object.entries(
        (field === 'next_chosen' && f.next_chosen?.starts) || {},
      )
        .map(([choice, day]) => `${indent}    ${choice}: ${scalar(day)}\n`)
        .join('')
      const picks = Object.entries(set.picks)
        .map(([choice, ids]) => `${indent}    ${choice}: ${flowList(ids)}\n`)
        .join('')
      return `${indent}${field}:\n${indent}  period: ${scalar(set.period)}\n${indent}  picks:\n${picks}${starts === '' ? '' : `${indent}  starts:\n${starts}`}`
    }
  }
}

const FIELDS = [
  'added',
  'checkout_label',
  'anniversary',
  'opened',
  'chosen',
  'next_chosen',
  'activated',
  'cap_usage',
  'milestone_usage',
  'enrolled',
  'credit_usage',
  'skipped_credits',
  'night_values',
  'bonus',
  'bonus_received',
] as const

function cardsSeq(text: string) {
  const doc = parseDocument(text)
  if (doc.errors.length > 0) throw new Error(doc.errors[0]?.message)
  const cards = doc.get('cards', true)
  if (!isSeq(cards) || cards.flow) {
    throw new Error(`"cards" isn't a block list; ${BY_HAND}`)
  }
  return { doc, cards }
}

function rootMap(text: string) {
  const doc = parseDocument(text)
  if (doc.errors.length > 0) throw new Error(doc.errors[0]?.message)
  const root = doc.contents
  if (!isMap(root)) throw new Error(`the wallet isn't a map; ${BY_HAND}`)
  return root
}

// A wallet with no cards yet, for memberships or point values saved first.
const EMPTY_WALLET_BODY = `version: ${String(WALLET_VERSION)}\ncards: []\n`
export const EMPTY_WALLET_TEXT = `${NEW_WALLET}${EMPTY_WALLET_BODY}`

function findCard(text: string, cardId: string) {
  const { cards } = cardsSeq(text)
  const card = cards.items.find(
    (item) => isMap(item) && item.get('id') === cardId,
  )
  if (!isMap(card)) throw new Error(`no card '${cardId}' in the wallet`)
  if (card.flow)
    throw new Error(`card '${cardId}' is written inline; ${BY_HAND}`)
  return card
}

const column = (text: string, at: number) => at - lineStart(text, at)

// Appends a card after the last one, matching the list's indentation.
export function addCardText(text: string | null, entry: CardEntry): string {
  if (text === null || text.trim() === '') {
    return `${NEW_WALLET}version: ${String(WALLET_VERSION)}\ncards:\n${cardLines(entry, '  ')}`
  }
  const pair = rootMap(text).items.find((p) => keyOf(p) === 'cards')
  const value = pair?.value
  const none = value === null || (isSeq(value) && value.items.length === 0)
  if (!pair || none) {
    const block = `cards:\n${cardLines(entry, '  ')}`
    if (!pair) return insertLines(text, text.length, block)
    const start = lineStart(text, range(pair.key)[0])
    const end = afterLine(text, range(value ?? pair.key)[1] - 1)
    return text.slice(0, start) + block + text.slice(end)
  }
  const { cards } = cardsSeq(text)
  const first = cards.items[0]
  if (!isMap(first)) throw new Error(`"cards" is empty; ${BY_HAND}`)
  const keyColumn = column(text, range(first)[0])
  if (keyColumn < 2 || text[range(first)[0] - 2] !== '-') {
    throw new Error(`can't tell how the cards are indented; ${BY_HAND}`)
  }
  const at = afterLine(text, range(cards)[1] - 1)
  return insertLines(text, at, cardLines(entry, ' '.repeat(keyColumn - 2)))
}

function cardLines(entry: CardEntry, dashIndent: string): string {
  const indent = `${dashIndent}  `
  return `${dashIndent}- id: ${entry.id}\n${FIELDS.map((f) => fieldLines(f, entry, indent)).join('')}`
}

export function removeCardText(text: string, cardId: string): string {
  const card = findCard(text, cardId)
  const end = afterLine(text, range(card)[1] - 1)
  if (cardsSeq(text).cards.items.length === 1) {
    const pair = rootMap(text).items.find((p) => keyOf(p) === 'cards')
    const start = lineStart(text, range(pair?.key)[0])
    return `${text.slice(0, start)}cards: []\n${text.slice(end)}`
  }
  const start = lineStart(text, range(card)[0])
  return text.slice(0, start) + text.slice(end)
}

function mapAt(text: string, cardId: string, path: string[]): YAMLMap {
  const map = findCard(text, cardId).getIn(path, true)
  if (!isMap(map))
    throw new Error(`card '${cardId}' has no ${path.join(' ')}; ${BY_HAND}`)
  return map
}

type SetValue = string | string[] | { [key: string]: SetValue | undefined }

const flowText = (value: SetValue): string =>
  typeof value === 'string'
    ? scalar(value)
    : Array.isArray(value)
      ? flowList(value)
      : `{ ${Object.entries(value)
          .flatMap(([k, v]) => (v === undefined ? [] : `${k}: ${flowText(v)}`))
          .join(', ')} }`

// Makes a block map inside a card hold exactly `want`, one key at a time, so
// comments beside or between keys that stay are kept.
function setMapText(
  text: string,
  cardId: string,
  path: string[],
  want: { [key: string]: SetValue | undefined },
): string {
  let out = text
  const pairs = () => mapAt(out, cardId, path).items
  for (const [key, value] of Object.entries(want)) {
    if (value === undefined) continue
    const pair = pairs().find((p) => keyOf(p) === key)
    if (!pair) {
      const map = mapAt(out, cardId, path)
      const indent = ' '.repeat(column(out, range(map.items[0]?.key)[0]))
      const at = afterLine(out, range(map)[1] - 1)
      out = insertLines(out, at, `${indent}${key}: ${flowText(value)}\n`)
      continue
    }
    const old = pair.value as Node | null
    if (isDeepStrictEqual(old?.toJSON(), value)) continue
    if (isMap(old) && !old.flow && typeof value === 'object') {
      if (!Array.isArray(value))
        out = setMapText(out, cardId, [...path, key], value)
    } else if (isSeq(old) && !old.flow) {
      const [start] = range(pair.key)
      const end = afterLine(out, range(old)[1] - 1)
      out = `${out.slice(0, start)}${key}: ${flowText(value)}\n${out.slice(end)}`
    } else {
      const [start, end] = range(old)
      out = out.slice(0, start) + flowText(value) + out.slice(end)
    }
  }
  // Last, so a map never empties on the way to its new keys.
  for (const key of pairs().map(keyOf)) {
    if (typeof key !== 'string' || want[key] !== undefined) continue
    const pair = pairs().find((p) => keyOf(p) === key)
    const start = lineStart(out, range(pair?.key)[0])
    const end = afterLine(out, range(pair?.value ?? pair?.key)[1] - 1)
    out = out.slice(0, start) + out.slice(end)
  }
  return out
}

// Replaces each given field in place, or adds it after the card's last line.
export function updateCardText(
  text: string,
  cardId: string,
  fields: CardFields,
): string {
  let out = text
  for (const field of FIELDS) {
    if (fields[field] === undefined) continue
    const card = findCard(out, cardId)
    const indent = ' '.repeat(column(out, range(card)[0]))
    const lines = fieldLines(field, fields, indent)
    const pair = card.items.find((p) => keyOf(p) === field)
    const set =
      field === 'chosen' || field === 'next_chosen' ? fields[field] : null
    if (set && isMap(pair?.value) && !pair.value.flow) {
      out = setMapText(out, cardId, [field], { starts: undefined, ...set })
    } else if (pair && lines === '') {
      const start = lineStart(out, range(pair.key)[0])
      const end = afterLine(out, range(pair.value)[1] - 1)
      out = out.slice(0, start) + out.slice(end)
    } else if (pair) {
      const start = range(pair.key)[0]
      const end = afterLine(out, range(pair.value)[1] - 1)
      out = out.slice(0, start) + lines.trimStart() + out.slice(end)
    } else {
      out = insertLines(out, afterLine(out, range(card)[1] - 1), lines)
    }
  }
  return out
}

export const setMembershipsText = (text: string, memberships: string[]) =>
  setTopListText(text, 'memberships', memberships)

// A top-level list, written as one flow line before `cards:`. An empty list
// other than memberships loses its line.
export function setTopListText(
  text: string,
  key: 'memberships' | 'skipped_issuers',
  list: string[],
): string {
  const root = rootMap(text)
  const line =
    list.length === 0 && key !== 'memberships'
      ? ''
      : `${key}: ${flowList(list)}\n`
  const pair = root.items.find((p) => keyOf(p) === key)
  if (pair) {
    const start = range(pair.key)[0]
    const end = afterLine(
      text,
      (pair.value === null ? range(pair.key) : range(pair.value))[1] - 1,
    )
    // A comment at the end of the key's line stays with the new value.
    const first = text
      .slice(start, afterLine(text, start))
      .replace(/\r?\n$/, '')
    const comment = / #.*$/.exec(first)?.[0] ?? ''
    const kept = line === '' ? '' : line.replace(/\n$/, `${comment}\n`)
    return text.slice(0, start) + kept + text.slice(end)
  }
  const cards = root.items.find((p) => keyOf(p) === 'cards')
  return cards
    ? insertLines(text, aboveComments(text, range(cards.key)[0]), line)
    : insertLines(text, text.length, line)
}

// Point values, one currency at a time so the rest of the file, comments
// included, stays as it was: a value is replaced in place, a new one goes
// after the last, a removed one loses its line. An inline map is rewritten.
export function setValuationsText(
  text: string,
  changes: Record<string, number | null>,
): string {
  let out = text
  for (const [id, cents] of Object.entries(changes))
    out = setValuationText(out, id, cents)
  return out
}

// The start of the line at `at`, moved up past the comments right above it,
// so a comment stays with the line it describes.
function aboveComments(text: string, at: number): number {
  let start = lineStart(text, at)
  while (start > 0) {
    const previous = lineStart(text, start - 1)
    if (!text.slice(previous, start).trimStart().startsWith('#')) break
    start = previous
  }
  return start
}

function setValuationText(
  text: string,
  id: string,
  cents: number | null,
): string {
  const root = rootMap(text)
  const pair = root.items.find((p) => keyOf(p) === 'valuations')
  const map = pair?.value
  const line = cents === null ? '' : `${id}: ${String(cents)}`
  if (!pair || map === null || (isMap(map) && map.items.length === 0)) {
    if (cents === null) return text
    const block = `valuations:\n  ${line}\n`
    if (pair) {
      const start = range(pair.key)[0]
      const end = afterLine(text, range(map ?? pair.key)[1] - 1)
      return text.slice(0, start) + block + text.slice(end)
    }
    const before = root.items.find(
      (p) => keyOf(p) === 'memberships' || keyOf(p) === 'cards',
    )
    return before
      ? insertLines(text, aboveComments(text, range(before.key)[0]), block)
      : insertLines(text, text.length, block)
  }
  if (!isMap(map)) throw new Error(`"valuations" isn't a map; ${BY_HAND}`)
  if (map.flow) {
    const old = Object.entries(map.toJSON() as Record<string, unknown>)
    const values = old.flatMap(([k, v]): [string, unknown][] =>
      k !== id ? [[k, v]] : cents === null ? [] : [[k, cents]],
    )
    if (cents !== null && !old.some(([k]) => k === id)) values.push([id, cents])
    const entries = values.map(
      ([k, v]) => `${k}: ${stringify(v, { flow: true }).trimEnd()}`,
    )
    const start = range(pair.key)[0]
    const end = afterLine(text, range(map)[1] - 1)
    return (
      text.slice(0, start) +
      (entries.length === 0 ? '' : `valuations: { ${entries.join(', ')} }\n`) +
      text.slice(end)
    )
  }
  const own = map.items.find((p) => keyOf(p) === id)
  if (own) {
    if (cents === null) {
      if (map.items.length === 1) {
        const start = lineStart(text, range(pair.key)[0])
        return (
          text.slice(0, start) + text.slice(afterLine(text, range(map)[1] - 1))
        )
      }
      const start = lineStart(text, range(own.key)[0])
      return (
        text.slice(0, start) +
        text.slice(afterLine(text, range(own.value)[1] - 1))
      )
    }
    const [start, end] = range(own.value)
    return text.slice(0, start) + String(cents) + text.slice(end)
  }
  if (cents === null) return text
  const first = map.items[0]
  const last = map.items.at(-1)
  const indent = ' '.repeat(column(text, range(first?.key)[0]))
  return insertLines(
    text,
    afterLine(text, range(last?.value ?? last?.key)[1] - 1),
    `${indent}${line}\n`,
  )
}

type UsageField = 'cap_usage' | 'milestone_usage' | 'credit_usage'

function flowUsage(period: string, spent: number, name = 'spent'): string {
  const key = /^\d+$/.test(period) ? `"${period}"` : period
  return `{ period: ${key}, ${name}: ${String(spent)} }`
}

// Sets one entry of a card's cap_usage or milestone_usage, adding the map
// when the card has none.
function usageText(
  text: string,
  cardId: string,
  field: UsageField,
  key: string,
  value: string,
): string {
  const card = findCard(text, cardId)
  const usage = card.get(field, true)
  if (isMap(usage) && !usage.flow && usage.items.length > 0) {
    const existing = usage.items.find((p) => keyOf(p) === key)
    if (existing) {
      const [start, end] = range(existing.value)
      return text.slice(0, start) + value + text.slice(end)
    }
    const indent = ' '.repeat(column(text, range(usage.items[0]?.key)[0]))
    const at = afterLine(text, range(usage)[1] - 1)
    return insertLines(text, at, `${indent}${key}: ${value}\n`)
  }
  if (usage !== undefined)
    throw new Error(
      `card '${cardId}' has a ${field} that isn't a block map; ${BY_HAND}`,
    )
  const indent = ' '.repeat(column(text, range(card.items[0]?.key)[0]))
  const at = afterLine(text, range(card)[1] - 1)
  return insertLines(
    text,
    at,
    `${indent}${field}:\n${indent}  ${key}: ${value}\n`,
  )
}

// Sets one key of a card's welcome bonus (`spent`, `met`).
function bonusKeyText(
  text: string,
  cardId: string,
  key: 'spent' | 'met',
  value: string,
): string {
  const bonus = findCard(text, cardId).get('bonus', true)
  if (!isMap(bonus)) throw new Error(`card '${cardId}' has no bonus`)
  const existing = bonus.items.find((p) => keyOf(p) === key)
  if (existing) {
    const [start, end] = range(existing.value)
    return text.slice(0, start) + value + text.slice(end)
  }
  if (bonus.flow) {
    const close = text.lastIndexOf('}', range(bonus)[1])
    return `${text.slice(0, close).trimEnd()}, ${key}: ${value} ${text.slice(close)}`
  }
  const indent = ' '.repeat(column(text, range(bonus.items[0]?.key)[0]))
  const at = afterLine(text, range(bonus)[1] - 1)
  return insertLines(text, at, `${indent}${key}: ${value}\n`)
}

const pastCardMap = (c: PastCard) =>
  `{ ${[
    `id: ${c.id}`,
    ...(c.opened ? [`opened: ${scalar(c.opened)}`] : []),
    ...(c.closed ? [`closed: ${scalar(c.closed)}`] : []),
    ...(c.bonus_received === undefined
      ? []
      : [
          `bonus_received: ${c.bonus_received === false ? 'false' : scalar(c.bonus_received)}`,
        ]),
    ...(c.bonus_met ? [`bonus_met: ${scalar(c.bonus_met)}`] : []),
  ].join(', ')} }`

// The card history, as a block list of one-line maps at the end of the
// file, or no key at all when it's empty. An existing block list changes
// only in the entries that differ, so comments around the rest stay.
export function setPastCardsText(text: string, list: PastCard[]): string {
  const root = rootMap(text)
  const pair = root.items.find((p) => keyOf(p) === 'past_cards')
  const spliced = pair ? splicePastCards(text, pair.value, list) : null
  if (spliced !== null) return spliced
  const block =
    list.length === 0
      ? ''
      : `past_cards:\n${list.map((c) => `  - ${pastCardMap(c)}\n`).join('')}`
  if (pair) {
    const start = lineStart(text, range(pair.key)[0])
    const end = afterLine(
      text,
      (pair.value === null ? range(pair.key) : range(pair.value))[1] - 1,
    )
    return text.slice(0, start) + block + text.slice(end)
  }
  return block === '' ? text : insertLines(text, text.length, block)
}

// Keeps the entries both lists share at the start and the end, and
// rewrites, drops or adds only those between. Null when the list isn't a
// block list to splice, or the result wouldn't read back as `list`.
function splicePastCards(
  text: string,
  value: unknown,
  list: PastCard[],
): string | null {
  if (!isSeq(value) || value.flow || list.length === 0) return null
  const items = value.items as Node[]
  if (items.length === 0 || items.some((i) => !isMap(i))) return null
  const old = items.map((i) => i.toJSON() as unknown)
  let head = 0
  while (
    head < old.length &&
    head < list.length &&
    isDeepStrictEqual(old[head], list[head])
  )
    head++
  let tail = 0
  while (
    tail < old.length - head &&
    tail < list.length - head &&
    isDeepStrictEqual(old.at(-1 - tail), list.at(-1 - tail))
  )
    tail++
  const was = items.slice(head, items.length - tail)
  const now = list.slice(head, list.length - tail)
  const dash = ' '.repeat(column(text, range(items[0])[0]) - 2)
  // Edits from the end back, so earlier positions hold.
  const edits: { start: number; end: number; with: string }[] = []
  was.forEach((item, i) => {
    const [start, end] = range(item)
    const card = now[i]
    if (card === undefined)
      edits.push({
        start: lineStart(text, start),
        end: afterLine(text, end - 1),
        with: '',
      })
    else if ((item as { flow?: boolean }).flow)
      edits.push({ start, end, with: pastCardMap(card) })
    else
      edits.push({
        start,
        end: afterLine(text, end - 1),
        with: `${pastCardMap(card)}\n`,
      })
  })
  const before = was.at(-1) ?? items[head - 1]
  const at =
    before === undefined
      ? lineStart(text, range(items[0])[0])
      : afterLine(text, range(before)[1] - 1)
  const added = now
    .slice(was.length)
    .map((c) => `${dash}- ${pastCardMap(c)}\n`)
    .join('')
  if (added !== '') edits.push({ start: at, end: at, with: added })
  let out = text
  for (const e of edits.toSorted((a, b) => b.start - a.start))
    out = out.slice(0, e.start) + e.with + out.slice(e.end)
  const back = parseDocument(out)
  return back.errors.length === 0 &&
    isDeepStrictEqual(
      (back.toJS() as { past_cards?: unknown } | null)?.past_cards,
      list,
    )
    ? out
    : null
}

// Writes spending toward caps, welcome bonuses and spend milestones, and
// merchant credits used, in one checked write.
export async function writeProgress(
  file: string,
  caps: CapBooking[],
  bonuses: (Pick<BonusBooking, 'cardId' | 'after'> & {
    met?: string | null
  })[],
  milestones: Pick<
    MilestoneBooking,
    'cardId' | 'milestoneId' | 'period' | 'after'
  >[] = [],
  credits: Pick<
    CreditBooking,
    'cardId' | 'creditId' | 'period' | 'after'
  >[] = [],
): Promise<void> {
  const { text, wallet } = await readWalletText(file)
  if (text === null || wallet === null) throw new Error(`No wallet at ${file}.`)
  let after = text
  let expected = wallet
  for (const b of caps) {
    after = usageText(
      after,
      b.cardId,
      'cap_usage',
      b.capKey,
      flowUsage(b.period, b.after),
    )
    expected = applyBooking(expected, b)
  }
  for (const m of milestones) {
    after = usageText(
      after,
      m.cardId,
      'milestone_usage',
      m.milestoneId,
      flowUsage(m.period, m.after),
    )
    expected = applyMilestoneBooking(expected, m)
  }
  for (const b of bonuses) {
    after = bonusKeyText(after, b.cardId, 'spent', String(b.after))
    if (b.met) after = bonusKeyText(after, b.cardId, 'met', scalar(b.met))
    expected = applyBonusBooking(expected, b)
  }
  for (const c of credits) {
    after = usageText(
      after,
      c.cardId,
      'credit_usage',
      c.creditId,
      flowUsage(c.period, c.after, 'used'),
    )
    expected = applyCreditBooking(expected, c)
  }
  const byHand = [
    ...caps.map(
      (b) =>
        `${b.cardId} cap_usage ${b.capKey}: ${flowUsage(b.period, b.after)}`,
    ),
    ...bonuses.map(
      (b) =>
        `${b.cardId} bonus spent: ${String(b.after)}${b.met ? `, met: ${b.met}` : ''}`,
    ),
    ...milestones.map(
      (m) =>
        `${m.cardId} milestone_usage ${m.milestoneId}: ${flowUsage(m.period, m.after)}`,
    ),
    ...credits.map(
      (c) =>
        `${c.cardId} credit_usage ${c.creditId}: ${flowUsage(c.period, c.after, 'used')}`,
    ),
  ].join('; ')
  await commitWalletText(file, after, expected, `add it by hand: ${byHand}`)
}

async function readText(file: string): Promise<string | null> {
  try {
    return await readFile(file, 'utf8')
  } catch (e) {
    if (e instanceof Error && 'code' in e && e.code === 'ENOENT') return null
    throw new Error(unreadableWalletText(file, e), { cause: e })
  }
}

export async function readWalletText(
  file: string,
): Promise<{ text: string | null; wallet: Wallet | null }> {
  const read = await readText(file)
  const text = read === null || read.trim() === '' ? null : read
  if (text === null) return { text, wallet: null }
  // Only comments: they stay, over a wallet with no cards yet.
  const doc = parseDocument(text)
  if (doc.errors.length === 0 && doc.contents === null)
    return { text: `${text.trimEnd()}\n${EMPTY_WALLET_BODY}`, wallet: null }
  try {
    return { text, wallet: parseWalletText(text) }
  } catch (e) {
    throw new Error(unreadableWalletText(file, e), { cause: e })
  }
}

// Writes `after` only if it parses to exactly `expected`, so a splice that
// went wrong can never change anything it wasn't meant to.
export async function commitWalletText(
  file: string,
  after: string,
  expected: Wallet,
  fallback = BY_HAND,
): Promise<void> {
  const parsed = WalletSchema.safeParse(parseDocument(after).toJS())
  if (!parsed.success || !isDeepStrictEqual(parsed.data, expected)) {
    throw new Error(`couldn't update ${file} safely; ${fallback}`)
  }
  await writeFileAtomic(file, after)
}

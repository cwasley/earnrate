import { z } from 'zod'
import type { Card } from './card.ts'
import type { Catalog } from './catalog.ts'

// The quotes the Thursday offers-only run checks: what a welcome offer
// is, its first-year fee and the cards it rules out. A repeat-bonus rule
// sits in the issuer's terms, which change rarely: the weekly run has it.
export const OFFER_CHECK_RULES: ReadonlySet<string> = new Set([
  'welcome_offer',
  'not_with',
  'first_year_fee',
])

// 'offers' covers OFFER_CHECK_RULES' quotes; 'full' every quote of the card,
// with data/perks.yaml's, protections.yaml's and travel-sites.yaml's added
// (withPerkEvidence), as the Monday run reads them.
export type CheckMode = 'offers' | 'full'

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)

// How the quotes were found: by the scheduled check's first read, by its
// second read in a full browser (a page that refused or couldn't be read
// the first time), or by a person re-reading the pages in Chrome
// (`yarn check-sources --hand`).
export const CHECKED_BY = ['automatic', 'browser', 'hand'] as const
export type CheckedBy = (typeof CHECKED_BY)[number]

const PassSchema = z.strictObject({
  passed: Day,
  // quotesHash of the quotes that passed: a card edited since doesn't match.
  hash: z.string().regex(/^[0-9a-f]{16}$/),
  by: z.enum(CHECKED_BY),
  // The last pass on which a stored offer showed on only some loads.
  varied: Day.optional(),
})
export type CheckPass = z.infer<typeof PassSchema>

// checks/sources.json: when each card last passed the source check. Only
// dates, card ids and hashes, never issuer text.
export const SourceStatusSchema = z.strictObject({
  version: z.literal(1),
  cards: z.record(
    z.string(),
    z.strictObject({
      offers: PassSchema.optional(),
      full: PassSchema.optional(),
    }),
  ),
})

type Passes = {
  offers?: CheckPass[] | undefined
  full?: CheckPass[] | undefined
}

// `cards` holds each card's newest pass. `earlier` holds, newest first, the
// ones on other sets of quotes: a commit whose quotes aren't main's finds its
// own there. A card main dropped has all of its passes in `earlier`.
export type SourceStatus = z.infer<typeof SourceStatusSchema> & {
  earlier?: Record<string, Passes>
}

// checks/passes.json, beside sources.json: each card's last PASSES_KEPT sets
// of quotes that passed, newest first. A file of its own because released
// commits parse sources.json with the strict schema above; not strict itself,
// so a later field can't break a reader.
const PassListSchema = z.array(z.object(PassSchema.shape))
export const PassesSchema = z.object({
  version: z.literal(1),
  cards: z.record(
    z.string(),
    z.object({
      offers: PassListSchema.optional(),
      full: PassListSchema.optional(),
    }),
  ),
})
export type PassesFile = z.infer<typeof PassesSchema>

export const PASSES_KEPT = 4

// `sets` (one pass per hash, newest first) with `next` added. A set's date
// never moves back, and never passes to another set.
export function keepPass<P extends { passed: string; hash: string }>(
  sets: readonly P[],
  next: P,
): P[] {
  const same = sets.find((p) => p.hash === next.hash)
  if (same && same.passed > next.passed) return [...sets]
  return [next, ...sets.filter((p) => p !== same)]
    .sort((a, b) => b.passed.localeCompare(a.passed))
    .slice(0, PASSES_KEPT)
}

export const passSets = (
  status: SourceStatus | undefined,
  id: string,
  mode: CheckMode,
): CheckPass[] => {
  const newest = status?.cards[id]?.[mode]
  return [...(newest ? [newest] : []), ...(status?.earlier?.[id]?.[mode] ?? [])]
}

// The last pass on exactly the quotes `hash` was made from.
export const passOf = (
  status: SourceStatus | undefined,
  id: string,
  mode: CheckMode,
  hash: string,
): CheckPass | null =>
  passSets(status, id, mode).find((p) => p.hash === hash) ?? null

// A status from each card's sets, newest first. `listed`: whether main still
// has the card.
export function statusFrom(
  ids: Iterable<string>,
  sets: (id: string, mode: CheckMode) => CheckPass[],
  listed: (id: string) => boolean,
): SourceStatus {
  const cards: SourceStatus['cards'] = {}
  const earlier: Record<string, Passes> = {}
  for (const id of new Set(ids))
    for (const mode of ['offers', 'full'] as const) {
      const all = sets(id, mode)
      const [newest] = all
      if (newest && listed(id)) cards[id] = { ...cards[id], [mode]: newest }
      const rest = listed(id) ? all.slice(1) : all
      if (rest.length > 0) earlier[id] = { ...earlier[id], [mode]: rest }
    }
  return {
    version: 1,
    cards,
    ...(Object.keys(earlier).length > 0 ? { earlier } : {}),
  }
}

// sources.json's status with passes.json's sets. Either may hold a pass the
// other lacks (a run on an older commit writes sources.json alone).
export const withPasses = (
  status: SourceStatus,
  { cards }: PassesFile,
): SourceStatus =>
  statusFrom(
    [...Object.keys(status.cards), ...Object.keys(cards)],
    (id, mode) =>
      [
        ...(cards[id]?.[mode] ?? []).toReversed(),
        ...passSets(status, id, mode),
      ].reduce<CheckPass[]>((sets, p) => keepPass(sets, p), []),
    (id) => status.cards[id] !== undefined,
  )

type Quoted = Pick<Card, 'evidence'>

export const checkedQuotes = (
  card: Quoted,
  mode: CheckMode,
): Card['evidence'] =>
  mode === 'full'
    ? card.evidence
    : card.evidence.filter((e) => OFFER_CHECK_RULES.has(e.rule))

// FNV-1a, 64-bit: the engine runs in browsers and Workers, so no node:crypto.
// It only tells a changed card file from an unchanged one. The state is four
// 16-bit pieces, low first. The prime is 2^40 + 0x1b3: its 2^40 adds pieces 0
// and 1, shifted left 8, into pieces 2 and 3.
export function fnv1a64(text: string): string {
  let h0 = 0x2325
  let h1 = 0x8422
  let h2 = 0x9ce4
  let h3 = 0xcbf2
  for (let i = 0; i < text.length; i++) {
    h0 ^= text.charCodeAt(i)
    const t0 = h0 * 0x1b3
    const t1 = h1 * 0x1b3 + (t0 >>> 16)
    const t2 = h2 * 0x1b3 + (h0 << 8) + (t1 >>> 16)
    const t3 = h3 * 0x1b3 + (h1 << 8) + (t2 >>> 16)
    h0 = t0 & 0xffff
    h1 = t1 & 0xffff
    h2 = t2 & 0xffff
    h3 = t3 & 0xffff
  }
  return [h3, h2, h1, h0].map((h) => h.toString(16).padStart(4, '0')).join('')
}

// The fingerprint of a rule note as it was reviewed (`plain_rule_notes` in
// data/perks.yaml): a note changed since then no longer matches.
export const noteHash = (note: string): string => fnv1a64(note)

// The card's quotes for a mode, in any order.
export function quotesHash(card: Quoted, mode: CheckMode): string {
  return fnv1a64(
    checkedQuotes(card, mode)
      .map((e) =>
        JSON.stringify([
          e.rule,
          e.url,
          e.quote,
          e.in_popup === true,
          e.in_collapsed === true,
        ]),
      )
      .sort()
      .join('\n'),
  )
}

// The last pass on the quotes the card has now, or null when they never
// passed, whatever its other quotes did.
export function validPass(
  status: SourceStatus | undefined,
  card: Quoted & Pick<Card, 'id'>,
  mode: CheckMode,
): CheckPass | null {
  if (passSets(status, card.id, mode).length === 0) return null
  if (checkedQuotes(card, mode).length === 0) return null
  return passOf(status, card.id, mode, quotesHash(card, mode))
}

export const passedOn = (
  status: SourceStatus | undefined,
  card: Quoted & Pick<Card, 'id'>,
  mode: CheckMode,
): string | null => validPass(status, card, mode)?.passed ?? null

// The catalog with data/perks.yaml's, data/protections.yaml's and
// data/travel-sites.yaml's quotes added to their cards' evidence, under
// `<credit>.checkout`, the perk's id, `choose-ahead`,
// `activation-not-backdated`, `<choice>.change-months`, `perk.<kind>`,
// `brand-only.<currency>`, `<credit>.us-only`, `<credit>.online-only`,
// `<rule or credit>.gift-cards`, `inside.<store>`, the
// protection's or `travel-site.<merchant>`, so `--cards` checks them too.
export function withPerkEvidence(catalog: Catalog): Catalog {
  const perks = catalog.perks ?? { checkout: [], perks: [], activate: [] }
  const protections = catalog.protections ?? { cell_phone: [], car_rental: [] }
  const extra = new Map<string, Card['evidence']>()
  const add = (
    card: string,
    rule: string,
    quotes: { url: string; quote: string; in_popup?: true | undefined }[],
  ) =>
    extra.set(card, [
      ...(extra.get(card) ?? []),
      ...quotes.map((q) => ({
        rule,
        url: q.url,
        quote: q.quote,
        ...(q.in_popup ? { in_popup: true as const } : {}),
      })),
    ])
  for (const c of perks.checkout)
    add(c.card, `${c.credit}.checkout`, c.evidence)
  for (const p of perks.perks)
    for (const c of p.cards) add(c.card, p.id, c.evidence)
  for (const c of perks.choose_ahead ?? [])
    add(c.card, 'choose-ahead', c.evidence)
  for (const c of perks.activation_not_backdated ?? [])
    add(c.card, 'activation-not-backdated', c.evidence)
  for (const c of perks.change_months ?? [])
    add(c.card, `${c.choice}.change-months`, c.evidence)
  for (const c of perks.card_perks ?? [])
    for (const p of c.perks) add(c.card, `perk.${p.kind}`, p.evidence)
  for (const b of perks.brand_only ?? [])
    for (const e of b.evidence) add(e.card, `brand-only.${b.currency}`, [e])
  for (const u of perks.us_only_credits ?? [])
    add(u.card, `${u.credit}.us-only`, u.evidence)
  for (const o of perks.online_only_credits ?? [])
    add(o.card, `${o.credit}.online-only`, o.evidence)
  for (const u of perks.unrewarded_credits ?? [])
    add(u.card, `${u.credit}.unrewarded`, u.evidence)
  for (const t of perks.purchase_words?.gift_cards.terms ?? [])
    add(t.card, `${t.rule ?? t.credit ?? 'base_rate'}.gift-cards`, t.evidence)
  for (const i of perks.purchase_words?.inside ?? [])
    add(i.card, `inside.${i.store}`, i.evidence)
  for (const p of protections.cell_phone)
    add(p.card, 'cell-phone-protection', p.evidence)
  for (const p of protections.car_rental)
    add(p.card, 'car-rental-coverage', p.evidence)
  for (const t of catalog.travelSites ?? [])
    for (const e of t.evidence) add(e.card, `travel-site.${t.merchant}`, [e])
  if (extra.size === 0) return catalog
  return {
    ...catalog,
    cards: catalog.cards.map((card) => ({
      ...card,
      evidence: [...card.evidence, ...(extra.get(card.id) ?? [])],
    })),
  }
}

// What the full check reads for a catalog's cards: each with its perk,
// protection and travel-site quotes, as the source check hashed them.
const withPerks = new WeakMap<object, Map<string, Card['evidence']>>()
export function checkedEvidence(
  catalog: Pick<Catalog, 'cards' | 'perks' | 'protections' | 'travelSites'>,
  card: Pick<Card, 'id' | 'evidence'>,
): Card['evidence'] {
  let byId = withPerks.get(catalog)
  if (!byId) {
    byId = new Map(
      withPerkEvidence(catalog as Catalog).cards.map((c) => [c.id, c.evidence]),
    )
    withPerks.set(catalog, byId)
  }
  const extra = byId.get(card.id)
  const own = catalog.cards.find((c) => c.id === card.id)
  // A card edited after the catalog was built (a test's copy) keeps its own
  // quotes, with the extras the catalog adds.
  return extra && own
    ? [...card.evidence, ...extra.slice(own.evidence.length)]
    : card.evidence
}

// The status a build carries: of the earlier passes, only those on the quotes
// its own cards have.
export function ownPasses(
  status: SourceStatus,
  catalog: Pick<Catalog, 'cards' | 'perks' | 'protections' | 'travelSites'>,
): SourceStatus {
  const { earlier: all, ...newest } = status
  if (!all) return status
  const earlier: Record<string, Passes> = {}
  for (const card of catalog.cards)
    for (const mode of ['offers', 'full'] as const) {
      const sets = all[card.id]?.[mode]
      if (!sets) continue
      const evidence =
        mode === 'full' ? checkedEvidence(catalog, card) : card.evidence
      const hash = quotesHash({ evidence }, mode)
      const own = sets.filter((p) => p.hash === hash)
      if (own.length > 0)
        earlier[card.id] = { ...earlier[card.id], [mode]: own }
    }
  return Object.keys(earlier).length > 0 ? { ...newest, earlier } : newest
}

import type { Catalog } from '../schema/catalog.ts'

const duplicates = (ids: string[]) =>
  ids.filter((id, i) => ids.indexOf(id) !== i)

const badLength = (quote: string) => {
  const words = quote.trim().split(/\s+/).length
  return words < 3 || words > 20
}

// data/purchase-terms.yaml: every card, credit, milestone, kind and store it
// names exists, once, with quotes of 3 to 20 words.
export function purchaseTermsProblems(
  catalog: Catalog,
  merchantIds: ReadonlySet<string>,
): string[] {
  const terms = catalog.purchaseTerms
  if (!terms) return []
  const problems: string[] = []
  const cards = new Map(catalog.cards.map((c) => [c.id, c]))
  const quotes = (where: string, evidence: { quote: string }[]) => {
    for (const e of evidence)
      if (badLength(e.quote))
        problems.push(`${where}: quote should be 3-20 words`)
  }
  const card = (section: string, id: string) => {
    const found = cards.get(id)
    if (!found) problems.push(`${section} ${id}: not in the catalog`)
    return found
  }

  const { kinds, terms: left } = terms.cash_like
  const ids = kinds.map((k) => k.id)
  for (const id of duplicates(ids))
    problems.push(`cash_like ${id}: listed twice`)
  for (const name of duplicates(
    kinds.flatMap((k) => k.names.map((n) => n.toLowerCase())),
  ))
    problems.push(`cash_like: '${name}' is listed twice`)
  for (const k of kinds)
    for (const n of k.at_stores)
      if (!k.names.includes(n))
        problems.push(`cash_like ${k.id}: '${n}' is not one of its names`)
  for (const k of kinds)
    for (const s of k.stores)
      if (!merchantIds.has(s))
        problems.push(`cash_like ${k.id}: '${s}' is not a merchant`)
  for (const id of duplicates(left.map((t) => t.card)))
    problems.push(`cash_like ${id}: listed twice`)
  for (const t of left) {
    card('cash_like', t.card)
    quotes(`cash_like ${t.card}`, t.evidence)
    for (const kind of t.evidence.flatMap((e) => e.kinds))
      if (!ids.includes(kind))
        problems.push(`cash_like ${t.card}: no kind '${kind}'`)
  }

  for (const b of terms.bonus_leaves_out) {
    // A card with no offer on file counts: a person can enter their own.
    card('bonus_leaves_out', b.card)
    quotes(`bonus_leaves_out ${b.card}`, b.evidence)
  }
  for (const c of terms.credits_without_gift_cards) {
    const where = `credits_without_gift_cards ${c.card}`
    const found = card('credits_without_gift_cards', c.card)
    quotes(where, c.evidence)
    for (const id of c.credits)
      if (found && !found.credits.some((x) => x.id === id))
        problems.push(`${where}: no credit '${id}'`)
  }
  for (const m of terms.milestones_without_gift_cards) {
    const where = `milestones_without_gift_cards ${m.card}`
    const found = card('milestones_without_gift_cards', m.card)
    quotes(where, m.evidence)
    for (const id of m.milestones)
      if (found && !found.milestones.some((x) => x.id === id))
        problems.push(`${where}: no milestone '${id}'`)
  }
  const categories = new Set(catalog.categories.map((c) => c.id))
  for (const u of terms.unclear) {
    card('unclear', u.card)
    quotes(`unclear ${u.card}`, u.evidence)
    for (const id of [...u.categories, u.as])
      if (!categories.has(id))
        problems.push(`unclear ${u.card}: no category '${id}'`)
  }
  return problems
}

// data/bill-prices.yaml's auto_pay: a quote says the discount, and what it
// takes off a line where that's given.
export function autoPayProblems(
  catalog: Catalog,
  merchantIds: ReadonlySet<string>,
): string[] {
  const { auto_pay = [], evidence = [] } = catalog.billPrices ?? {}
  const cards = new Set(catalog.cards.map((c) => c.id))
  return auto_pay.flatMap((a) => {
    const where = `auto_pay ${a.merchant}`
    const quoted = evidence.filter((e) => e.rule === a.merchant)
    return [
      ...(merchantIds.has(a.merchant) ? [] : [`${where}: not a merchant`]),
      ...a.cards
        .filter((c) => !cards.has(c))
        .map((c) => `${where}: '${c}' is not in the catalog`),
      ...(quoted.length > 0 ? [] : [`${where}: no quote`]),
      ...(a.per_line === undefined ||
      quoted.some((e) => e.quote.includes(`$${String(a.per_line)} `))
        ? []
        : [`${where}: no quote says $${String(a.per_line)}`]),
    ]
  })
}

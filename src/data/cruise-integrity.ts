import { countryOf } from '../engine/countries.ts'
import { portWords } from '../engine/ports.ts'
import type { Catalog } from '../schema/catalog.ts'

type Quote = { rule: string; url: string; quote: string }

function quoteProblems(
  where: string,
  sourceUrls: string[],
  evidence: Quote[],
): string[] {
  const pages = new Set(sourceUrls)
  const problems: string[] = []
  for (const e of evidence) {
    if (!pages.has(e.url))
      problems.push(
        `${where} evidence for ${e.rule}: ${e.url} isn't in source_urls`,
      )
    const words = e.quote.trim().split(/\s+/).length
    if (words < 3 || words > 20)
      problems.push(
        `${where} evidence for ${e.rule}: quote should be 3-20 words, not ${String(words)}`,
      )
  }
  return problems
}

const quotesFor = (evidence: Quote[], rule: string) =>
  evidence.filter((e) => e.rule === rule).map((e) => e.quote)

// data/country-currencies.yaml's quoted facts, data/ports.yaml and
// data/costco-travel.yaml: every fact a quote states, every port in a
// country with a currency on file, every search word one port's.
export function cruiseProblems(catalog: Catalog): string[] {
  const problems: string[] = []
  const money = catalog.countryCurrencies
  if (money) {
    const where = 'country-currencies.yaml'
    problems.push(...quoteProblems(where, money.source_urls, money.evidence))
    const facts = new Set([
      ...money.dollars_taken.map((c) => `dollars.${c}`),
      ...Object.keys(money.pegs).map((c) => `peg.${c}`),
    ])
    for (const e of money.evidence)
      if (!facts.has(e.rule))
        problems.push(`${where} evidence: '${e.rule}' isn't a fact on file`)
    for (const country of money.dollars_taken) {
      const quotes = quotesFor(money.evidence, `dollars.${country}`)
      if (
        !quotes.some((q) =>
          /(?:U\.S\.|\bUSD\b).*\b(?:accepted|used)\b/i.test(q),
        )
      )
        problems.push(
          `${where} dollars_taken ${country}: no quote says U.S. dollars are taken there`,
        )
      if (money.currencies[country] === undefined)
        problems.push(`${where} dollars_taken ${country}: no currency on file`)
    }
    for (const [currency, units] of Object.entries(money.pegs)) {
      const quotes = quotesFor(money.evidence, `peg.${currency}`)
      const says =
        units === 1
          ? /one-to-one|\bpar\b/i
          : new RegExp(`\\$${String(units)}\\b`)
      if (!quotes.some((q) => says.test(q)))
        problems.push(
          `${where} peg ${currency}: no quote states ${String(units)} to the dollar`,
        )
    }
  }

  const ports = catalog.ports ?? []
  const ids = new Set<string>()
  const words = new Map<string, string>()
  for (const port of ports) {
    if (ids.has(port.id))
      problems.push(`ports.yaml: duplicate port '${port.id}'`)
    ids.add(port.id)
    if (
      port.country !== 'US' &&
      countryOf(port.country) === null &&
      money?.currencies[port.country] === undefined
    )
      problems.push(`ports.yaml ${port.id}: unknown country '${port.country}'`)
    const currency = money?.currencies[port.country]
    if (currency === undefined)
      problems.push(
        `ports.yaml ${port.id}: no currency on file for ${port.country}`,
      )
    else if (money?.names[currency] === undefined)
      problems.push(`ports.yaml ${port.id}: no name on file for ${currency}`)
    const where = `ports.yaml ${port.id}`
    const quotes = (port.evidence ?? []).map((e) => ({
      rule: 'paid_on',
      ...e,
    }))
    problems.push(
      ...quoteProblems(
        where,
        quotes.map((e) => e.url),
        quotes,
      ),
    )
    if (port.paid_on === 'cruise-account' && quotes.length === 0)
      problems.push(`${where}: no quote says how purchases there are paid`)
    if (port.paid_on !== 'cruise-account' && quotes.length > 0)
      problems.push(`${where}: evidence for no fact on file`)
    for (const word of new Set([port.name, ...port.aliases].map(portWords))) {
      const other = words.get(word)
      if (other !== undefined && other !== port.id)
        problems.push(
          `ports.yaml: '${word}' names both ${other} and ${port.id}`,
        )
      words.set(word, port.id)
    }
  }

  const costco = catalog.costcoTravel
  if (costco) {
    const where = 'costco-travel.yaml'
    problems.push(...quoteProblems(where, costco.source_urls, costco.evidence))
    const reward = costco.executive_reward
    if (!catalog.memberships.some((m) => m.id === reward.membership))
      problems.push(`${where}: '${reward.membership}' isn't a membership`)
    const merchants = [
      ...catalog.merchants.seed,
      ...catalog.merchants.overrides,
    ]
    if (!merchants.some((m) => m.id === costco.merchant))
      problems.push(`${where}: '${costco.merchant}' isn't a merchant`)
    const stated = (rule: string, text: string) =>
      quotesFor(costco.evidence, rule).some((q) => q.includes(text))
    if (!stated('executive.rate', `${String(reward.rate)}%`))
      problems.push(
        `${where}: no executive.rate quote states ${String(reward.rate)}%`,
      )
    if (!stated('executive.cap', `$${reward.cap.toLocaleString('en-US')}`))
      problems.push(`${where}: no executive.cap quote states the cap`)
    for (const what of reward.not_on)
      if (!stated('executive.not_on', what))
        problems.push(`${where}: no executive.not_on quote names ${what}`)
    if (quotesFor(costco.evidence, 'executive.after').length === 0)
      problems.push(`${where}: no executive.after quote`)
    if (!stated('shop_card', `${String(costco.shop_card_days)} days`))
      problems.push(
        `${where}: no shop_card quote states ${String(costco.shop_card_days)} days`,
      )
  }
  return problems
}

// Files and fields with no quotes of their own to hold to their page. The
// pages they cite still need a weekly way (ways.ts, pagesWithoutWay).
type Exclusion = { file: string; reason: string; field?: RegExp }

export const sourceExclusions: readonly Exclusion[] = [
  { file: 'apple-poi.yaml', reason: 'Local Apple Maps category aliases' },
  { file: 'categories.yaml', reason: 'Local category definitions' },
  {
    file: 'issuers.yaml',
    reason: 'Issuer lookup names and aliases with no direct citations',
  },
  {
    file: 'memberships.yaml',
    reason: 'Membership definitions with no direct citations',
  },
  {
    file: 'merchants/seed.yaml',
    reason: 'Merchant catalog with no direct citations',
  },
  { file: 'merchants/overrides.yaml', reason: 'Local merchant overrides' },
  { file: 'place-words.yaml', reason: 'Local place-name vocabulary' },
  { file: 'sources.lock.json', reason: 'Generated source comparison baseline' },
  {
    file: 'changes.yaml',
    field: /^\d+\.changes\.\d+\.source$/,
    reason: 'Historical changelog citations',
  },
  {
    file: 'currencies.yaml',
    field: /^\d+\.sources\.\d+$/,
    reason:
      'Valuations and redemptions, quoted in page-quotes.yaml or the card files',
  },
  {
    file: 'country-currencies.yaml',
    field: /^source_urls\.\d+$/,
    reason: 'Its unquoted pages are quoted in page-quotes.yaml',
  },
  {
    file: 'perks.yaml',
    field: /^payment_rule_notes\.\d+\.quote$/,
    reason:
      "Payment words copied from a card rule's own note, pinned by note_hash",
  },
  {
    file: 'perks.yaml',
    field: /^card_names\.\w+\.\d+\.former\.\d+\.picture\.source_url$/,
    reason: "A card's former name on a page that is an image, read by hand",
  },
]

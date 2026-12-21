type Exclusion = { file: string; reason: string; field?: RegExp; url?: string }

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
    reason: 'Unquoted valuation and redemption references',
  },
  {
    file: 'country-currencies.yaml',
    field: /^source_urls\.\d+$/,
    url: 'https://www.six-group.com/dam/download/financial-information/data-center/iso-currrency/lists/list-one.xml',
    reason: 'ISO currency reference in XML',
  },
  {
    file: 'country-currencies.yaml',
    field: /^source_urls\.\d+$/,
    url: 'https://www.trade.gov/country-commercial-guides/panama-business-travel',
    reason: 'Panama currency reference without a stored quote',
  },
  {
    file: 'country-currencies.yaml',
    field: /^source_urls\.\d+$/,
    url: 'https://travel.state.gov/en/international-travel/travel-advisories/el-salvador.html',
    reason: 'El Salvador currency reference without a stored quote',
  },
  {
    file: 'country-currencies.yaml',
    field: /^source_urls\.\d+$/,
    url: 'https://www.australia.com/en-gb/facts-and-planning/about-australia/useful-tips.html',
    reason: 'Australian currency reference without a stored quote',
  },
  {
    file: 'country-currencies.yaml',
    field: /^source_urls\.\d+$/,
    url: 'https://visitfaroeislands.com/en/plan-your-stay/get-ready-for-your-trip/general-facts/money',
    reason: 'Faroese currency reference without a stored quote',
  },
  {
    file: 'cruise-lines.yaml',
    field: /^\d+\.source_urls\.\d+$/,
    url: 'https://www.royalcaribbean.com/faq/questions/will-holds-be-placed-on-my-credit-card',
    reason: 'Royal Caribbean hold FAQ without a stored quote',
  },
  {
    file: 'cruise-lines.yaml',
    field: /^\d+\.source_urls\.\d+$/,
    url: 'https://www.vikingcruises.com/oceans/my-trip/frequently-asked-questions/index.html',
    reason: 'Viking Ocean FAQ without a stored quote',
  },
]

import { z } from 'zod'

const Country = z.string().regex(/^[A-Z]{2}$/)
const CurrencyCode = z.string().regex(/^[A-Z]{3}$/)

// Each country's currency, from the ISO list. Ships in the app bundle and
// stays out of the catalog file the iPhone app downloads. `dollars_taken`
// and `pegs` are facts a quote in `evidence` states (`dollars.<country>`,
// `peg.<currency>`), checked by the integrity check and the source check.
export const CountryCurrenciesSchema = z.strictObject({
  source_urls: z.array(z.url()).min(1),
  currencies: z.record(Country, CurrencyCode),
  names: z
    .record(
      CurrencyCode,
      z.strictObject({
        name: z.string().min(1), // "Mexican peso"
        plural: z.string().min(1), // "pesos"
      }),
    )
    .default({}),
  dollars_taken: z.array(Country).default([]),
  // Local units to one U.S. dollar.
  pegs: z.record(CurrencyCode, z.number().positive()).default({}),
  evidence: z
    .array(
      z.strictObject({
        rule: z.string().regex(/^(?:dollars\.[A-Z]{2}|peg\.[A-Z]{3})$/),
        url: z.url(),
        quote: z.string().min(1),
      }),
    )
    .default([]),
})

export type CountryCurrencies = z.output<typeof CountryCurrenciesSchema>

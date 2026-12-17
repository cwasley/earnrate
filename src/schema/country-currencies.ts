import { z } from 'zod'

export const CountryCurrenciesSchema = z.strictObject({
  source_urls: z.array(z.url()).min(1),
  currencies: z.record(
    z.string().regex(/^[A-Z]{2}$/),
    z.string().regex(/^[A-Z]{3}$/),
  ),
})

export type CountryCurrencies = z.output<typeof CountryCurrenciesSchema>

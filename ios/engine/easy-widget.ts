import { EVERYDAY_PURCHASES } from '../../src/engine/cheat-sheet.ts'
import {
  supportsException,
  type EasyMapping,
} from '../../src/engine/easy-groups.ts'
import type { Catalog } from '../../src/schema/catalog.ts'

// An older widget reads a newer version as a prompt to open the app, so
// raise it whenever an older widget would misread a row.
export const EASY_WIDGET_VERSION = 1

export type EasyWidgetRow<Art> = {
  label: string
  name: string
  short: string
  art: Art
}

// Easy mode on the Lock Screen purchase widget, beside one dated sheet:
// the card each purchase row goes on under the saved rules, through
// `until`. A row that isn't here (Abroad, flights and other travel split
// between the two cards, a card that isn't taken there) shows `prompt`.
// Labels and display names only: no ids, rates, spending or sources.
export type EasyWidget<Art> = {
  version: number
  until: string
  mode: string
  prompt: string
  promptShort: string
  rows: EasyWidgetRow<Art>[]
}

const TEXT = {
  mode: 'Easy mode',
  prompt: 'Open earnrate to check',
  promptShort: 'Open earnrate',
}

const keyOf = (item: (typeof EVERYDAY_PURCHASES)[number]) =>
  'merchant' in item ? `merchant:${item.merchant}` : `category:${item.category}`

export function easyWidget<Art>(
  catalog: Catalog,
  mapping: EasyMapping,
  labels: readonly string[],
  until: string,
  shown: (cardId: string) => Omit<EasyWidgetRow<Art>, 'label'>,
): EasyWidget<Art> {
  const card = (id: string) => catalog.cards.find((c) => c.id === id)
  const fallback = card(mapping.defaultId)
  const { exception } = mapping
  const special = exception ? card(exception.cardId) : undefined
  const valid =
    fallback !== undefined &&
    (!exception ||
      (special !== undefined &&
        exception.cardId !== mapping.defaultId &&
        supportsException(catalog, special, exception.keys)))
  const rows = valid
    ? labels.flatMap((label) => {
        const item = EVERYDAY_PURCHASES.find((i) => i.label === label)
        if (!item) return []
        const key = keyOf(item)
        const row = (id: string) => [{ label, ...shown(id) }]
        if ('category' in item && item.category === 'other')
          return row(mapping.defaultId)
        if (exception?.keys.includes(key)) {
          // "Flights & travel" also holds travel that isn't flights, which
          // stays on the card for everything else.
          return 'category' in item && item.travel === 'flights'
            ? []
            : row(exception.cardId)
        }
        return supportsException(catalog, fallback, [key])
          ? row(mapping.defaultId)
          : []
      })
    : []
  return { version: EASY_WIDGET_VERSION, until, ...TEXT, rows }
}

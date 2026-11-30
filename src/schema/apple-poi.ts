import { z } from 'zod'
import { CategoryId } from './common.ts'

// Apple Maps' kinds of place and the category each is (data/apple-poi.yaml),
// for the iPhone app's Card for here. Read only when the app's engine is
// built, never part of the catalog: an app whose schemas don't know a field
// refuses a catalog that has it. tests/apple-poi checks each kind against
// the iOS SDK's list.
export const AppleKind = z.string().regex(/^MKPOICategory[A-Z][A-Za-z]+$/)

export const ApplePoiSchema = z.record(AppleKind, CategoryId)

export type ApplePoi = z.output<typeof ApplePoiSchema>

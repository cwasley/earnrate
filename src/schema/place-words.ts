import { z } from 'zod'
import { CategoryId } from './common.ts'

// Words in a place's name and the category each suggests
// (data/place-words.yaml), for the iPhone app's Card for here to guess a
// store it doesn't know by name. Read only when the app's engine is built,
// never part of the catalog, like data/apple-poi.yaml. Null names no kind.
export const PlaceWord = z.string().regex(/^[a-z0-9]+( [a-z0-9]+)*$/)

export const PlaceWordsSchema = z.record(PlaceWord, CategoryId.nullable())

export type PlaceWords = z.output<typeof PlaceWordsSchema>

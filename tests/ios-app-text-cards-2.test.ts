import { beforeAll, describe, test } from 'vitest'
import {
  cardGroups,
  cardPagesClean,
  TIMEOUT,
  useData,
} from './ios-app-text-helpers.ts'

beforeAll(useData)

describe("the iPhone app's text shows no raw id, placeholder or minus sign", () => {
  // In groups, so each test stays well inside the timeout on a CI runner.
  test.for(cardGroups(1))(
    'the card pages from $first to $last',
    { timeout: TIMEOUT },
    ({ ids }) => {
      cardPagesClean(ids)
    },
  )
})

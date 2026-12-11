import { beforeAll, describe, test } from 'vitest'
import {
  TIMEOUT,
  useData,
  walletScreensClean,
  walletsOf,
} from './ios-app-text-helpers.ts'

beforeAll(useData)

describe("the iPhone app's text shows no raw id, placeholder or minus sign", () => {
  test.for(walletsOf(1))('with %s', { timeout: TIMEOUT }, (name) => {
    walletScreensClean(name)
  })
})

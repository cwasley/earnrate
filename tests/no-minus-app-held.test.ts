import { beforeAll, describe, test } from 'vitest'
import {
  cardPage,
  cardSettings,
  reminders,
  walletHome,
  widgets,
} from '../ios/engine/entry.ts'
import { scan } from './no-minus-helpers.ts'
import {
  alone,
  check,
  found,
  swept,
  TODAY,
  useData,
} from './no-minus-app-helpers.ts'

beforeAll(async () => {
  await useData()
})

describe('no iPhone app screen shows a negative figure', () => {
  // One test per card: the six screens take a few hundred milliseconds a
  // card, too slow to sweep in one test on a CI runner.
  test.for(swept)(
    'widgets, My wallet, card page, settings and reminders, with %s held alone',
    (id) => {
      const from = found.length
      const wallet = alone(id)
      scan(`app widgets ${id}`, widgets({ wallet, today: TODAY }), found)
      scan(`app wallet ${id}`, walletHome({ wallet, today: TODAY }), found)
      scan(`app card ${id}`, cardPage({ id, today: TODAY }), found)
      scan(`app held card ${id}`, cardPage({ id, wallet, today: TODAY }), found)
      scan(
        `app card settings ${id}`,
        cardSettings({ id, wallet, today: TODAY }),
        found,
      )
      scan(`app reminders ${id}`, reminders({ wallet, today: TODAY }), found)
      check(from)
    },
  )
})

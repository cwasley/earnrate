import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parse } from 'yaml'
import { afterEach, describe, expect, test } from 'vitest'
import { WALLET_ENV_VAR } from '../src/brand.ts'
import { run } from '../src/cli/run.ts'
import { JsonWalletStore } from '../src/data/store.ts'
import { monthDay } from '../src/engine/text.ts'
import { TODAY } from './golden/fixtures.ts'
import { memoryBackend, text } from './helpers.ts'
import {
  catalog,
  closeClients,
  connect,
  serve,
  walletCopy,
} from './mcp-helpers.ts'

afterEach(closeClients)

// Every optional date a wallet can hold, on cards whose to-do has dated
// items on TODAY: a renewal check, an activation window, picks for the
// quarter, a welcome bonus with a deadline and one met.
const EVERY_DATE = (anniversary: string) => `memberships: [amazon-prime]
cards:
  - id: amex-gold
    added: 2026-10-01
    anniversary: ${anniversary}
    opened: 2025-11-15
    enrolled: [dining]
    credit_usage:
      dining:
        period: 2026-10
        used: 5
  - id: chase-sapphire-preferred
    added: 2026-09-01
    anniversary: '09-01'
    opened: 2026-09-01
    bonus:
      opened: 2026-09-01
      spent: 5000
      by: 2026-12-01
      met: 2026-10
  - id: usbank-cash-plus
    added: 2026-10-01
    opened: 2024-06-10
    chosen:
      period: 2026-Q4
      picks:
        five-percent: [cell-phone, home-utilities]
        two-percent: [restaurants]
  - id: chase-freedom-flex
    added: 2026-10-01
    opened: 2026-09-15
    bonus_received: 2025-01
    bonus:
      opened: 2026-09-15
      spent: 100
      by: 2027-01-15
past_cards:
  - id: chase-sapphire-reserve
    opened: 2023-01
    closed: 2025-06
    bonus_received: 2023-03
    bonus_met: 2023-02
`

// YYYY-MM-DD, YYYY-MM, MM-DD and period keys (2026-Q4), outside `ids:`.
const RAW_DATE =
  /\b\d{4}-\d{2}(-\d{2})?\b|\b\d{2}-\d{2}\b|\b\d{4}-(Q[1-4]|H[12])\b/
const rawDates = (answer: string) =>
  answer
    .split('\n')
    .filter((line) => !/^\s*ids:/.test(line) && RAW_DATE.test(line))

describe('wallet dates read as words', () => {
  test.each([
    ['unquoted', '11-15'],
    ['quoted', "'11-15'"],
  ])(
    'list_wallet from a wallet file with every date set (anniversary %s) has no raw date',
    async (_, anniversary) => {
      const client = await connect(await walletCopy(EVERY_DATE(anniversary)))
      const answer = text(
        await client.callTool({ name: 'list_wallet', arguments: {} }),
      )
      expect(rawDates(answer)).toEqual([])
      expect(answer).toContain('  Account anniversary: Nov 15.\n')
      expect(answer).not.toMatch(/Renewal date/)
    },
  )

  test('the hosted wallet, stored as JSON as earlier versions wrote it, reads the same', async () => {
    const wallet = parse(EVERY_DATE('11-15')) as object
    const client = await serve({
      savedWallets: 'account',
      store: new JsonWalletStore(
        catalog,
        memoryBackend(JSON.stringify(wallet)),
        'your saved wallet',
      ),
    })
    const answer = text(
      await client.callTool({ name: 'list_wallet', arguments: {} }),
    )
    expect(rawDates(answer)).toEqual([])
    expect(answer).toContain('  Account anniversary: Nov 15.\n')
  })

  test('update_card says the dates it saved in words', async () => {
    const client = await connect(await walletCopy(EVERY_DATE('11-15')))
    const answer = text(
      await client.callTool({
        name: 'update_card',
        arguments: {
          cardId: 'amex-gold',
          anniversary: '02-29',
          opened: '2024-02-29',
          bonusReceived: '2024-05',
        },
      }),
    )
    expect(answer).toMatch(
      /account anniversary Feb 29; opened Feb 29, 2024; welcome bonus posted in May 2024/,
    )
    expect(rawDates(answer)).toEqual([])
    const tracked = text(
      await client.callTool({
        name: 'update_card',
        arguments: {
          cardId: 'chase-freedom-flex',
          bonus: { opened: '2026-09-15', by: '2027-01-15', spend: 500 },
        },
      }),
    )
    expect(tracked).toMatch(/welcome bonus tracked from Sep 15, 2026/)
    expect(rawDates(tracked)).toEqual([])
  })

  test('the CLI to-do and card history have no raw date', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-cli-'))
    const file = path.join(dir, 'wallet.yaml')
    await writeFile(file, EVERY_DATE('11-15'))
    for (const command of ['todo', 'history']) {
      let stdout = ''
      const code = await run([command], {
        env: { EARNRATE_MISSED_MERCHANTS: 'off', [WALLET_ENV_VAR]: file },
        today: TODAY,
        stdout: (t) => (stdout += t),
        stderr: () => undefined,
      })
      expect(code, command).toBe(0)
      expect(stdout, command).not.toBe('')
      expect(rawDates(stdout), command).toEqual([])
    }
  })

  test('an anniversary reads as a month and day', () => {
    expect(monthDay('03-14')).toBe('Mar 14')
    expect(monthDay('02-29')).toBe('Feb 29')
    expect(monthDay('12-01')).toBe('Dec 1')
  })
})

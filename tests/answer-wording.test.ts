import { afterEach, describe, expect, test } from 'vitest'
import { WALLET_ENV_VAR } from '../src/brand.ts'
import { run } from '../src/cli/run.ts'
import { TODAY } from './golden/fixtures.ts'
import { text } from './helpers.ts'
import { closeClients, connect, walletCopy } from './mcp-helpers.ts'

afterEach(closeClients)

async function call(
  wallet: string,
  name: string,
  args: Record<string, unknown> = {},
): Promise<string> {
  const client = await connect(await walletCopy(wallet))
  return text(await client.callTool({ name, arguments: args }))
}

async function cli(wallet: string, argv: string[]): Promise<string> {
  let out = ''
  await run(argv, {
    env: { [WALLET_ENV_VAR]: await walletCopy(wallet) },
    stdout: (s) => {
      out += s
    },
    stderr: () => undefined,
    today: TODAY,
  })
  return out
}

describe('an answer from every card says so', () => {
  test('best_cards_for with no saved cards', async () => {
    const out = await call('cards: []\n', 'best_cards_for', {
      category: 'grocery.supermarket',
    })
    expect(out).toContain('Ranked from every card earnrate knows.')
  })

  test('best_cards_for beside a saved wallet', async () => {
    const out = await call('cards:\n  - id: amex-gold\n', 'best_cards_for', {
      category: 'grocery.supermarket',
    })
    expect(out).toContain(
      'Ranked from every card earnrate knows, not just your saved cards.',
    )
  })

  test('earnrate best', async () => {
    const out = await cli('cards: []\n', ['best', 'groceries'])
    expect(out).toContain('Ranked from every card earnrate knows.')
  })
})

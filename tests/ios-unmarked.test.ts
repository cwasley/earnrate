import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { beforeAll, expect, test } from 'vitest'
import {
  bestSetups,
  editCard,
  nextCard,
  useCatalog,
} from '../ios/engine/entry.ts'
import { loadCatalog, loadWallet } from '../src/data/load.ts'
import { SCORE_TODAY } from './golden/score-wallets.ts'
import { EXAMPLE_WALLET, ROOT } from './helpers.ts'

const today = SCORE_TODAY
const TIMEOUT = 120_000

type Wallet = { cards: { id: string }[] } & Record<string, unknown>

let example: Wallet

beforeAll(async () => {
  useCatalog(await loadCatalog())
  example = JSON.parse(
    JSON.stringify(await loadWallet(EXAMPLE_WALLET)),
  ) as Wallet
}, TIMEOUT)

function everyCard(wallet: Wallet, credits: 'all' | 'none'): Wallet {
  let w = wallet
  for (const { id } of wallet.cards) {
    const r = editCard({ wallet: w, id, edit: { credits }, today })
    if (!r.ok) throw new Error(r.error)
    w = r.wallet as Wallet
  }
  return w
}

test(
  'Next card and Best setups are the same whatever the credit answers, so the app keeps them across a credit tap',
  () => {
    const used = everyCard(example, 'all')
    const unused = everyCard(example, 'none')
    expect(JSON.stringify(used)).not.toBe(JSON.stringify(unused))
    for (const all of [false, true])
      expect(nextCard({ wallet: used, all, today })).toEqual(
        nextCard({ wallet: unused, all, today }),
      )
    expect(bestSetups({ wallet: used, today })).toEqual(
      bestSetups({ wallet: unused, today }),
    )
  },
  TIMEOUT,
)

test('the app keys Next card and Best setups on the wallet without its credit answers', async () => {
  const model = await readFile(
    path.join(ROOT, 'ios/earnrate/earnrate/AppModel.swift'),
    'utf8',
  )
  expect(model).toContain(
    'private func setupsKey(_ sent: Sent) -> String { "setups|\\(unmarkedKey(sent))|\\(Self.text(filters))" }',
  )
  expect(model).toContain(
    'private func nextKey(_ all: Bool, _ sent: Sent, _ filters: NextFilters) -> String { "next|\\(unmarkedKey(sent))|\\(Self.text(filters))|\\(all)" }',
  )
  expect(model).toMatch(
    /card\["enrolled"\] = nil\s*card\["skipped_credits"\] = nil/,
  )
  expect(model).toMatch(
    /private func forgetAnswers\(_ sent: Sent\? = nil\) \{\s*unmarked = unmarkedKey\(sent\)/,
  )
})

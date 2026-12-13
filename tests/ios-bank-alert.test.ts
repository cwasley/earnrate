import { execFile, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const run = promisify(execFile)
const SOURCE = path.join(ROOT, 'ios/earnrate/earnrate/BankAlert.swift')
const INTENTS = path.join(ROOT, 'ios/earnrate/earnrate/Intents.swift')
const swiftc =
  process.platform === 'darwin' &&
  spawnSync('xcrun', ['--find', 'swiftc']).status === 0

const HARNESS = `import Foundation

struct Case: Decodable { let title: String; let body: String }
struct Read: Encodable { let store: String?; let amount: Double?; let bank: String?; let scrubbed: String }

let input = try! JSONDecoder().decode([Case].self, from: FileHandle.standardInput.readDataToEndOfFile())
let out = input.map { c -> Read in
    let alert = BankAlert.read(title: c.title, body: c.body)
    return Read(store: alert?.store, amount: alert?.amount, bank: alert?.bank, scrubbed: BankAlert.dropCardDigits(c.title + "\\n" + c.body))
}
print(String(decoding: try! JSONEncoder().encode(out), as: UTF8.self))
`

interface Read {
  store: string | null
  amount: number | null
  bank: string | null
  scrubbed: string
}

let dir = ''

beforeAll(async () => {
  if (!swiftc) return
  dir = await mkdtemp(path.join(tmpdir(), 'earnrate-bank-alert-'))
  await writeFile(path.join(dir, 'main.swift'), HARNESS)
  await run(
    'xcrun',
    [
      'swiftc',
      '-swift-version',
      '5',
      '-o',
      path.join(dir, 'read'),
      SOURCE,
      path.join(dir, 'main.swift'),
    ],
    { timeout: 180_000 },
  )
}, 200_000)

afterAll(async () => {
  if (dir !== '') await rm(dir, { recursive: true, force: true })
})

async function read(
  cases: { title?: string; body: string }[],
): Promise<Read[]> {
  const child = execFile(path.join(dir, 'read'))
  const done = new Promise<string>((resolve, reject) => {
    let out = ''
    child.stdout?.on('data', (d: Buffer) => (out += d.toString()))
    child.on('error', reject)
    child.on('close', () => {
      resolve(out)
    })
  })
  child.stdin?.end(
    JSON.stringify(cases.map((c) => ({ title: c.title ?? '', body: c.body }))),
  )
  return (JSON.parse(await done) as Partial<Read>[]).map((r) => ({
    store: r.store ?? null,
    amount: r.amount ?? null,
    bank: r.bank ?? null,
    scrubbed: r.scrubbed ?? '',
  }))
}

const one = async (body: string, title = '') =>
  (await read([{ title, body }]))[0] as Read

describe.skipIf(!swiftc)('bank alerts', () => {
  test("Capital One's purchase email, as its template reads", async () => {
    const r = await one(
      "As requested, we're notifying you that on December 13, 2026, at STARBUCKS STORE 08812, a pending authorization or purchase in the amount of $6.45 was placed or charged on your Capital One® credit card account.",
    )
    expect(r).toMatchObject({
      store: 'STARBUCKS STORE',
      amount: 6.45,
      bank: 'Capital One',
    })
  })

  test("Citi's push alert, as a public screenshot shows it", async () => {
    const r = await one(
      'A $160.00 transaction was made at MAGFEST USA on card ending in. View details now.',
      'Citi Alert: Transaction Exceeds',
    )
    expect(r).toMatchObject({ store: 'MAGFEST USA', amount: 160, bank: 'Citi' })
  })

  test("Citi's push alert with the card's last four in it", async () => {
    const r = await one(
      'A $1,249.99 transaction was made at BEST BUY 00123 on card ending in 4821. View details now.',
      'Citi Alert: Transaction Exceeds',
    )
    expect(r).toMatchObject({ store: 'BEST BUY', amount: 1249.99 })
    expect(r.scrubbed).not.toContain('4821')
  })

  test("Citi's card-not-present text", async () => {
    const r = await one(
      'Citi Alert: Card ending in 4821 was not present for a $29.95 transaction at NETFLIX.COM. View details at citi.com/cards',
    )
    expect(r).toMatchObject({ store: 'NETFLIX.COM', amount: 29.95 })
    expect(r.scrubbed).not.toContain('4821')
  })

  test('the generic shapes the other banks are guessed to use', async () => {
    const [a, b, c] = await read([
      { body: 'You made a $42.17 transaction with WHOLE FOODS MARKET' },
      {
        title: 'American Express',
        body: 'A $18.20 purchase was approved at UBER EATS on your Card ending in 01004.',
      },
      { body: 'Purchase at TRADER JOES #552 for $63.08 on card x1234' },
    ])
    expect(a).toMatchObject({ store: 'WHOLE FOODS MARKET', amount: 42.17 })
    expect(b).toMatchObject({ store: 'UBER EATS', amount: 18.2, bank: 'Amex' })
    expect(c).toMatchObject({ store: 'TRADER JOES #552', amount: 63.08 })
    for (const r of [a, b, c]) expect(r?.scrubbed).not.toMatch(/1234|01004/)
  })

  test('no run of card digits survives, however the alert writes it', async () => {
    const texts = [
      'Card ending in 4821',
      'card ending 4821',
      'Visa ...4821',
      'Account ••••4821',
      'card (4821)',
      'last 4 digits 4821',
      'acct # XXXX4821',
      'card 4111 1111 1111 1111',
      'card 4111-1111-1111-1111',
      '4111111111111111',
    ]
    const reads = await read(texts.map((body) => ({ body })))
    for (const r of reads) expect(r.scrubbed).not.toMatch(/\d{2}/)
  })

  test('a store name never keeps digits that could be a card', async () => {
    const r = await one(
      'A $9.99 transaction was made at SPOTIFY 4821 on card ending in 4821.',
    )
    expect(r).toMatchObject({ store: 'SPOTIFY', amount: 9.99 })
  })

  test('another currency does not log; dollars at a store abroad do', async () => {
    const [euro, pounds, code, dollars] = await read([
      { body: 'A €25.00 transaction was made at CAFE DE FLORE.' },
      { body: 'A £12.40 transaction was made at PRET A MANGER.' },
      { body: 'A CA$30.00 transaction was made at TIM HORTONS.' },
      { body: 'A $27.31 transaction was made at CAFE DE FLORE PARIS.' },
    ])
    expect(euro?.store).toBeNull()
    expect(pounds?.store).toBeNull()
    expect(code?.store).toBeNull()
    expect(dollars).toMatchObject({
      store: 'CAFE DE FLORE PARIS',
      amount: 27.31,
    })
  })

  test('declines, refunds, payments and fraud questions do not log', async () => {
    const reads = await read([
      {
        title: 'Card Declined',
        body: 'A $50.00 transaction at SHELL OIL was declined.',
      },
      {
        body: 'A $50.00 transaction was made at SHELL OIL and was not approved.',
      },
      { body: 'A $12.00 refund was made at TARGET on card ending in 4821.' },
      { body: 'A credit of $12.00 was posted from TARGET.' },
      { body: 'Your payment of $200.00 was received. Thank you.' },
      {
        body: 'Did you just try to make a $80.00 purchase at Salad Savvy with your card ending in 1234?',
      },
    ])
    for (const r of reads)
      expect(r).toMatchObject({ store: null, amount: null })
  })

  test('text that matches no pattern does nothing', async () => {
    const reads = await read([
      { body: '' },
      { title: 'Chase', body: 'Your statement is ready to view.' },
      { body: 'Your available credit is $5,000.00.' },
      { body: 'A $0.00 transaction was made at APPLE.COM/BILL.' },
      { body: 'Transaction alert: view details in the app.' },
    ])
    for (const r of reads)
      expect(r).toMatchObject({ store: null, amount: null })
  })
})

test('the alert reader writes, prints and keeps nothing', async () => {
  const source = await readFile(SOURCE, 'utf8')
  expect(source).not.toMatch(
    /print\(|NSLog|Logger|os_log|\.write\(|UserDefaults|FileManager|URLSession/,
  )
})

test('the intent hands on only the store and amount', async () => {
  const source = await readFile(INTENTS, 'utf8')
  const intent = /struct LogAlertIntent[\s\S]*?\n}\n/.exec(source)?.[0] ?? ''
  expect(intent).toContain('merchant: alert.store')
  expect(intent).toContain('amount: alert.amount')
  expect(intent).not.toMatch(/[^$]alertTitle\s*[,)]|[^$]alertBody\s*[,)]/)
})

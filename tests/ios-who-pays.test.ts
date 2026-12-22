import { execFileSync, spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createContext, runInContext } from 'node:vm'
import { build } from 'esbuild'
import { beforeAll, expect, test } from 'vitest'
import {
  answer,
  openLink,
  useCatalog,
  whoPaysForPurchase,
  whoPaysLink,
  whoPaysScreen,
  whoPaysShare,
} from '../ios/engine/entry.ts'
import { appRoute } from '../src/engine/site-paths.ts'
import { encodeWhoPays } from '../src/engine/who-pays-link.ts'
import type { PhoneWhoPaysRequest } from '../ios/engine/who-pays.ts'
import { loadCatalog } from '../src/data/load.ts'
import { WalletSchema } from '../src/schema/wallet.ts'

const ROOT = path.join(import.meta.dirname, '..')
const today = '2026-12-08'
const active = 'wells-fargo-active-cash'
const savor = 'capital-one-savor'
const preferred = 'chase-sapphire-preferred'
const venture = 'capital-one-venture-x'
const blue = 'amex-blue-cash-preferred'
const request = {
  query: 'Dining 80',
  today,
  localCards: [active],
  otherCards: [savor],
}
const catalog = await loadCatalog()
const stored = JSON.stringify({ version: '2026.12.08', catalog })

function compare(options: Partial<PhoneWhoPaysRequest> = {}) {
  return whoPaysForPurchase({ ...request, ...options })
}

beforeAll(() => useCatalog(catalog))

test('both owners are independent even when they hold the same product', () => {
  expect(compare({ otherCards: [active], role: 'saved' })).toMatchObject({
    local: 'ranked',
    other: 'ranked',
    every: null,
    error: null,
    view: {
      headline: 'Either of you',
      difference: null,
      rows: [
        { owner: 'You', product: 'Wells Fargo Active Cash', figure: '$1.60' },
        {
          owner: 'Partner',
          product: 'Wells Fargo Active Cash',
          figure: '$1.60',
        },
      ],
    },
  })
})

test('the same typed bill uses an explicit amount, including zero to clear it', () => {
  expect(compare().view?.difference).toBe('$0.80 more in rewards')
  expect(compare({ amount: 20.234 }).view?.rows.map((r) => r.figure)).toEqual([
    '$0.40',
    '$0.61',
  ])
  const rate = compare({ amount: 0 }).view
  expect(rate?.headline).toBe('They pay')
  expect(rate?.difference).toBeNull()
  expect(rate?.rows.map((r) => r.figure)).toEqual(['2%', '3%'])
})

test('empty and invalid sides keep an ordinary Every card result separate', () => {
  const fallback = answer({ query: request.query, today, scope: 'every' })
  expect(compare({ localCards: [] })).toMatchObject({
    local: 'empty',
    other: 'ranked',
    repairWallet: false,
    view: {
      headline: 'No comparison yet',
      difference: null,
      rows: [{ owner: 'Them' }],
    },
    every: fallback,
  })
  expect(compare({ otherCards: [] })).toMatchObject({
    local: 'ranked',
    other: 'empty',
    view: { rows: [{ owner: 'You' }], difference: null },
    every: null,
  })
  expect(compare({ localCards: [], otherCards: [] })).toMatchObject({
    local: 'empty',
    other: 'empty',
    view: null,
    every: fallback,
  })
  const badWallet = WalletSchema.parse({ cards: [{ id: 'unknown' }] })
  expect(compare({ localCards: null, wallet: badWallet })).toMatchObject({
    local: 'invalid',
    other: 'ranked',
    repairWallet: true,
    every: fallback,
  })
  expect(
    compare({ localCards: [active, active], otherCards: ['unknown'] }),
  ).toMatchObject({
    local: 'invalid',
    other: 'invalid',
    repairWallet: false,
    view: null,
    every: fallback,
  })
  expect(compare({ query: ' ' })).toMatchObject({
    local: 'invalid-bill',
    other: 'invalid-bill',
    error: 'invalid-bill',
    view: null,
    every: null,
  })
})

test('cap room is assumed and a personal exception keeps the verdict qualified', () => {
  expect(
    compare({ query: 'Groceries 80', localCards: [blue], otherCards: [active] })
      .view,
  ).toMatchObject({
    headline: 'You pay',
    difference: '$3.20 more in rewards',
  })
  const wallet = WalletSchema.parse({
    cards: [
      {
        id: active,
        checkout_label: 'PRIVATE',
        bonus: { opened: '2026-10-01', spent: 423 },
      },
    ],
  })
  const personal = compare({ localCards: null, wallet }).view
  expect(personal?.yourCards).toBe('Your cards')
  expect(personal?.difference).toBeNull()
  expect(JSON.stringify(personal)).not.toMatch(/PRIVATE|423|\$77/)
})

test('typed, guessed and Maps inputs share the personal answer preparation', () => {
  for (const input of [
    { query: 'Dining 80' },
    { query: 'Unlisted Cafe 80', kind: 'dining', kindFrom: 'guess' as const },
    {
      query: 'Unlisted Cafe 80',
      kind: 'dining',
      kindFrom: 'apple' as const,
      whole: true,
    },
    { query: 'Hotels 80', whole: true, kind: 'travel.hotels', amount: 80 },
    { query: 'Dining 80', abroad: true },
  ]) {
    const personal = answer({ ...input, today, scope: 'every' })
    expect(compare({ ...input, localCards: [], otherCards: [] }).every).toEqual(
      personal,
    )
  }
  const guessed = compare({
    query: 'Pier 39',
    whole: true,
    kind: 'dining',
    kindFrom: 'guess',
  })
  expect(guessed.needsCategory).toBe(false)
  expect(guessed.view?.disclosure.confidence).toMatch(/^Low confidence/)
  expect(guessed.view?.rows.map((r) => r.figure)).toEqual(['2%', '3%'])
  expect(
    compare({ query: 'Unknown Location 239', whole: true }).needsCategory,
  ).toBe(true)
})

test.each(['online', 'in_store'] as const)(
  'a category correction preserves the explicit %s channel',
  (channel) => {
    const corrected = compare({
      query: 'Online retail 80',
      kind: 'dining',
      kindFrom: 'picked',
      channel,
    })
    expect(corrected.error).toBeNull()
    expect(corrected.view?.headline).toBe('They pay')
    expect(corrected.view?.difference).toBe('$0.80 more in rewards')
  },
)

test.each([
  {
    query: 'Online retail abroad 80',
    kind: 'dining',
    channel: 'in_store' as const,
  },
  { query: 'Chipotle abroad 80', country: 'US' },
])('the typed abroad qualifier survives $query', (input) => {
  const compared = compare(input)
  expect(compared.error).toBeNull()
  expect(compared.view?.rows.map((row) => row.figure)).toEqual([
    'Costs $0.80',
    '$2.40',
  ])
  expect(compare({ ...input, localCards: [] }).every?.purchase.abroad).toBe(
    true,
  )
})

test('country, foreign fees, channel, payment, day and booking context survive comparison', () => {
  const abroad = compare({
    query: 'Chipotle 80',
    country: 'FR',
    channel: 'in_store',
  }).view
  expect(abroad?.rows[0]?.figure).toBe('Costs $0.80')
  expect(abroad?.difference).toBe('$3.20 more after fees')
  expect(abroad?.disclosure.lines).toContain('Purchase on Dec 8, 2026.')
  const payment = compare({
    query: 'Etsy.com',
    payment: 'paypal',
    channel: 'online',
    localCards: ['paypal-cashback-mastercard'],
  }).view
  expect(payment?.spoken).toContain('PayPal')
  const stores = { localCards: [preferred], otherCards: [venture] }
  expect(compare({ ...stores, query: 'Hotels 200' }).view?.spoken).toMatch(
    /Chase Travel.*Capital One Travel/,
  )
  for (const input of [
    { query: 'Hotels', whole: true },
    { query: 'Unlisted Inn xyz', kind: 'travel.hotels' },
  ]) {
    const direct = compare({ ...stores, ...input }).view
    expect(direct?.rows).toHaveLength(2)
    expect(direct?.spoken).not.toMatch(/Chase Travel|Capital One Travel/)
  }
})

const fixtures: PhoneWhoPaysRequest[] = [
  request,
  { ...request, otherCards: [active], role: 'saved', amount: 0 },
  { ...request, localCards: [] },
  { ...request, localCards: [], otherCards: [] },
  { ...request, localCards: [active, active], otherCards: ['unknown'] },
  {
    ...request,
    query: 'Groceries 80',
    localCards: [blue],
    otherCards: [active],
  },
  { ...request, today: 'invalid' },
]

async function bundle() {
  const built = await build({
    entryPoints: [path.join(ROOT, 'ios/engine/entry.ts')],
    bundle: true,
    format: 'iife',
    platform: 'neutral',
    target: 'es2022',
    write: false,
  })
  return built.outputFiles[0]?.text ?? ''
}

test('the packaged engine registry serves the comparison and quick purchases', async () => {
  const context = createContext({})
  runInContext(await bundle(), context)
  const engine = runInContext('earnrate', context) as {
    load: (json: string) => number
    whoPays: (json: string) => string
    whoPaysQuick: (json: string) => string
    whoPaysScreen: (json: string) => string
  }
  expect(engine.load(stored)).toBeGreaterThan(0)
  expect(JSON.parse(engine.whoPaysQuick('{}'))).toEqual([
    'Dining',
    'Groceries',
    'Gas',
  ])
  expect(JSON.parse(engine.whoPaysScreen('{}'))).toMatchObject({
    title: 'Who pays?',
    search: 'Find a store or category',
    quick: ['Dining', 'Groceries', 'Gas'],
    amountAsk: { label: 'Amount' },
    every: 'Every card',
  })
  for (const fixture of fixtures)
    expect(JSON.parse(engine.whoPays(JSON.stringify(fixture)))).toEqual(
      whoPaysForPurchase(fixture),
    )
})

const swiftAvailable =
  process.platform === 'darwin' &&
  spawnSync('xcrun', ['--find', 'swiftc']).status === 0

test.skipIf(!swiftAvailable)(
  'JavaScriptCore responses decode through the production Swift models',
  async () => {
    const temp = await mkdtemp(path.join(tmpdir(), 'earnrate-who-pays-'))
    const main = path.join(temp, 'main.swift')
    const native = path.join(ROOT, 'ios/earnrate/earnrate')
    const shared = path.join(native, '../Shared')
    const executable = path.join(temp, 'who-pays')
    try {
      await writeFile(
        main,
        `
import Foundation
import JavaScriptCore

// What the deals inbox takes from the app.
enum Day { static func date(_ text: String?) -> Date? { nil } }

var guest = WhoPaysGuest(cards: ["friend"])
precondition(guest.resolved(partner: ["other"]) == guest)
guest.role = .saved
precondition(guest.resolved(partner: ["friend"]).role == .saved)
precondition(guest.resolved(partner: ["replacement"]).cards == ["replacement"])
let forgotten = guest.resolved(partner: nil)
precondition(forgotten.role == .guest && forgotten.cards.isEmpty)

let returning = WhoPaysGuest.opening(partner: ["savor", "quicksilver"])
precondition(returning.role == .saved && !returning.share && returning.cards == ["savor", "quicksilver"])
for nobody in [WhoPaysGuest.opening(partner: nil), WhoPaysGuest.opening(partner: [])] {
    precondition(!nobody.share && nobody.role == .guest && nobody.cards.isEmpty)
}
var sharing = WhoPaysGuest(cards: [], share: true)
sharing.name = "Alex"
let switched = sharing.withPartner(["savor"])
precondition(switched.role == .saved && !switched.share && switched.name == nil && switched.cards == ["savor"])
var named = WhoPaysGuest(cards: ["savor"])
named.name = "Alex"
let someone = named.withSomeone(["quicksilver"])
precondition(someone.role == .guest && someone.name == nil && someone.cards == ["quicksilver"])

func orNull(_ value: Any?) -> Any { value ?? NSNull() }

let context = JSContext()!
context.evaluateScript(try String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8))
let engine = context.objectForKeyedSubscript("earnrate")!
let stored = try String(contentsOfFile: CommandLine.arguments[2], encoding: .utf8)
precondition(engine.invokeMethod("load", withArguments: [stored]).toInt32() > 0)
let data = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[3]))
let fixtures = try JSONSerialization.jsonObject(with: data) as! [[String: Any]]
for fixture in fixtures {
    let request = try JSONSerialization.data(withJSONObject: fixture)
    let result = engine.invokeMethod("whoPays", withArguments: [String(decoding: request, as: UTF8.self)])!
    precondition(context.exception == nil)
    let decoded = try JSONDecoder().decode(WhoPaysComparison.self, from: Data(result.toString().utf8))
    precondition(decoded.view.map { Set($0.rows.map(\\.id)).count == $0.rows.count } ?? true)
    precondition(decoded.every?.record == nil)
    print([decoded.local.rawValue, decoded.other.rawValue, decoded.view?.headline ?? "",
           decoded.view?.difference ?? "", decoded.every?.scope.rawValue ?? "", decoded.error?.rawValue ?? ""]
        .joined(separator: "|"))
}
`,
      )
      const script = path.join(temp, 'engine.js')
      const data = path.join(temp, 'catalog.json')
      const input = path.join(temp, 'fixtures.json')
      await Promise.all([
        writeFile(script, await bundle()),
        writeFile(data, stored),
        writeFile(input, JSON.stringify(fixtures)),
      ])
      execFileSync('xcrun', [
        'swiftc',
        '-o',
        executable,
        path.join(native, 'WhoPaysModels.swift'),
        path.join(native, 'Models.swift'),
        path.join(shared, 'CardDrawing.swift'),
        ...readdirSync(path.join(native, '../DealsShared'))
          .filter((f) => f.endsWith('.swift'))
          .map((f) => path.join(native, '../DealsShared', f)),
        main,
      ])
      expect(
        execFileSync(executable, [script, data, input], { encoding: 'utf8' })
          .trim()
          .split('\n'),
      ).toEqual([
        'ranked|ranked|They pay|$0.80 more in rewards||',
        'ranked|ranked|Either of you|||',
        'empty|ranked|No comparison yet||every|',
        'empty|empty|||every|',
        'invalid|invalid|||every|',
        'ranked|ranked|You pay|$3.20 more in rewards||',
        'invalid-bill|invalid-bill||||invalid-bill',
      ])
    } finally {
      await rm(temp, { recursive: true, force: true })
    }
  },
  60_000,
)

test('a shared link is previewed as product names before use, and a bad one offers picking by hand', () => {
  const made = encodeWhoPays(catalog, [savor, active])
  if (!made.ok) throw Error('Fixture link refused')
  const url = `https://earnrate.dev/who-pays#${made.fragment}`
  expect(openLink({ url })).toEqual({
    kind: 'who-pays',
    fragment: made.fragment,
  })
  const preview = whoPaysLink({ fragment: made.fragment })
  expect(preview).toMatchObject({
    ok: true,
    title: 'Their cards',
    use: 'Compare',
  })
  if (!preview.ok) throw Error('Preview refused')
  expect([...preview.ids].sort()).toEqual([active, savor].sort())
  expect(preview.cards.map((c) => c.id).sort()).toEqual([active, savor].sort())
  for (const fragment of ['p=1/zzzz', 'p=2/abcd', 'p=1/', 'nonsense']) {
    const refused = whoPaysLink({ fragment })
    expect(refused).toMatchObject({ ok: false, pick: 'Pick their cards here' })
    expect(JSON.stringify(refused)).not.toMatch(/zzzz|abcd|p=/)
  }
})

test('sharing makes one product-only URL that the app routes back to the same cards', () => {
  const ids = [savor, active, preferred]
  const shared = whoPaysShare({ ids })
  expect(shared.problem).toBeNull()
  expect(shared.url).toMatch(
    /^https:\/\/earnrate\.dev\/who-pays#p=1\/[a-z0-9]{4}(\.[a-z0-9]{4}){2}$/,
  )
  const route = appRoute(catalog, shared.url ?? '')
  expect(route.kind).toBe('who-pays')
  const preview = whoPaysLink({
    fragment: route.kind === 'who-pays' ? route.fragment : '',
  })
  expect(preview.ok && [...preview.ids].sort()).toEqual([...ids].sort())
  expect(whoPaysShare({ ids: [preferred, active, savor] }).url).toBe(shared.url)
  expect(new URL(shared.url ?? '').href).toBe(shared.url)
})

test('nothing ticked, an unknown card or too many cards make no link', () => {
  expect(whoPaysShare({ ids: [] })).toEqual({ url: null, problem: null })
  expect(whoPaysShare({ ids: ['not-a-card'] })).toEqual({
    url: null,
    problem: null,
  })
  const many = catalog.cards.slice(0, 41).map((c) => c.id)
  expect(whoPaysShare({ ids: many })).toEqual({
    url: null,
    problem: 'Choose up to 40 cards.',
  })
  expect(whoPaysShare({ ids: many.slice(0, 40) }).url).not.toBeNull()
})

test('the audience warning sits with the two sending actions', () => {
  const { share } = whoPaysScreen()
  expect(share.warning).toBe(
    'Anyone with the link or code can see these card names. No spending is shared. No account needed.',
  )
  expect([share.showCode, share.sendLink]).toEqual(['Show code', 'Send link'])
  const swift = readFileSync(
    path.join(ROOT, 'ios/earnrate/earnrate/WhoPaysShare.swift'),
    'utf8',
  )
  expect(swift).toContain('QRCode.image(url.absoluteString)')
  expect(swift).toContain('ShareLink(item: url')
})

test("Both on an ordinary answer takes the amount asked there, with Partner's words", () => {
  const result = whoPaysForPurchase({
    query: 'Restaurants',
    amount: 80,
    wallet: WalletSchema.parse({ cards: [{ id: active }] }),
    otherCards: [savor],
    role: 'saved',
    today,
  })
  expect(result.view).toMatchObject({
    headline: 'Partner pays',
    difference: '$0.80 more in rewards',
  })
  expect(result.view?.rows.map((r) => [r.owner, r.figure])).toEqual([
    ['You', '$1.60'],
    ['Partner', '$2.40'],
  ])
  const none = whoPaysForPurchase({
    query: 'Gas',
    otherCards: [savor],
    role: 'saved',
    today,
  })
  expect(none.local).toBe('empty')
  expect(none.every?.pick).toBeTruthy()
})

test('each row brings its card art and the headline names whose card wins, without ids in the view', () => {
  const view = compare({ query: 'Dining 80' }).view
  expect(view?.winner).toBe('Them')
  expect(view?.rows.map((r) => [r.owner, r.art !== null])).toEqual([
    ['You', true],
    ['Them', true],
  ])
  expect(compare({ query: 'Dining', otherCards: [active] }).view?.winner).toBe(
    null,
  )
  const { rows: _, ...rest } = view ?? {}
  expect(JSON.stringify(rest)).not.toContain(savor)
})

test('a name given for the other side heads the answer and its rows', () => {
  const named = whoPaysForPurchase({
    query: 'Restaurants',
    amount: 80,
    wallet: WalletSchema.parse({ cards: [{ id: active }] }),
    otherCards: [savor],
    role: 'saved',
    name: '  Sam ',
    today,
  }).view
  expect(named).toMatchObject({ headline: 'Sam pays', winner: 'Sam' })
  expect(named?.rows.map((r) => r.owner)).toEqual(['You', 'Sam'])
  expect(named?.spoken).toMatch(/^Sam pays\..* Sam\. Capital One Savor\./)
  const friend = compare({ query: 'Dining 80', name: 'Alex' }).view
  expect(friend?.headline).toBe('Alex pays')
  expect(compare({ query: 'Dining 80', name: '   ' }).view?.headline).toBe(
    'They pay',
  )
})

test('the sheet’s words name the kept partner and this sheet’s friend', () => {
  const plain = whoPaysScreen()
  expect(plain.sides).toMatchObject({
    guest: 'Their cards',
    saved: 'Partner’s cards',
  })
  expect(plain.names).toEqual({
    label: 'Name',
    guest: 'Friend',
    saved: 'Partner',
  })
  const named = whoPaysScreen({ partner: 'James', friend: "D'Arcy" })
  expect(named.sides).toMatchObject({
    guest: 'D’Arcy’s cards',
    saved: 'James’s cards',
  })
  expect(named.partner).toMatchObject({
    replaceTitle: 'Replace James’s cards?',
    forgetAsk: 'Forget James’s cards?',
    outdated:
      'James’s cards need an update. Update earnrate, scan a new code or forget them.',
  })
})

const swift = (file: string) =>
  readFileSync(path.join(ROOT, 'ios/earnrate/earnrate', file), 'utf8')

test('Plans opens on the kept partner, or on an empty comparison with no one kept', () => {
  expect(swift('AppModel.swift')).toMatch(
    /func openWhoPays\(\) \{\s+incoming = \.whoPays\(\.opening\(partner: partner\.cards\)\)/,
  )
  expect(swift('Models.swift')).toMatch(
    /guard let partner, !partner\.isEmpty else \{ return WhoPaysGuest\(cards: \[\]\) \}/,
  )
})

test('the tiles’ words, Keep for next time and one privacy line', () => {
  expect(whoPaysScreen()).toMatchObject({
    tiles: {
      you: 'You',
      them: 'Them',
      partner: 'Partner',
      add: 'Add their cards',
      pays: 'Pays',
      either: 'Either',
    },
    keep: { label: 'Keep for next time', placeholder: 'Name', button: 'Keep' },
    privacy: 'Nothing is saved or sent.',
    privacyKept: 'Partner’s cards stay on this iPhone. Nothing is sent.',
    share: {
      note: 'Choose the cards your friend can compare.',
    },
  })
  expect(whoPaysScreen({ partner: 'Joe' })).toMatchObject({
    tiles: { partner: 'Joe' },
    privacyKept: 'Joe’s cards stay on this iPhone. Nothing is sent.',
    share: { note: 'Choose the cards Joe can compare.' },
  })
})

test('an unnamed friend is Them on every line, and each row names its tile’s card', () => {
  const ids = [
    [[active], [savor]],
    [[active], []],
    [[active], [active]],
    [
      [preferred, blue],
      [venture, savor],
    ],
  ] as const
  for (const query of [
    'Dining',
    'Gas',
    'Costco',
    'Groceries',
    'Hotels',
    'Airfare',
  ])
    for (const [localCards, otherCards] of ids)
      for (const amount of [null, 80]) {
        const result = compare({ query, amount, localCards, otherCards })
        expect(JSON.stringify(result.view)).not.toMatch(/Friend/)
      }
  const empty = compare({ otherCards: [] }).view
  expect(empty?.conditions).toContain('Add their cards to compare.')
  const won = compare({ query: 'Dining', amount: 80 })
  expect(won).toMatchObject({
    outcome: 'other',
    view: { headline: 'They pay', winner: 'Them' },
  })
  expect(won.view?.rows.map((r) => [r.owner, r.tile])).toEqual([
    ['You', 'Active Cash'],
    ['Them', 'Capital One Savor'],
  ])
  expect(won.view?.rows[1]?.spoken).toMatch(/^Them\. /)
  expect(compare({ otherCards: [active] }).outcome).toBe('either')
  const kept = compare({
    query: 'Dining',
    amount: 80,
    role: 'saved',
    name: 'Joe',
  })
  expect(kept.view).toMatchObject({ headline: 'Joe pays', winner: 'Joe' })
})

test('their tile switches people, and Keep saves inline with a replace ask', () => {
  const view = swift('WhoPaysView.swift')
  expect(view).toMatch(
    /WhoPaysTileChoices\(face: face\) \{\s+Button\(text\.sides\.saved\) \{ showingPartner = true \}\s+Button\(text\.someoneElse\) \{ picking = \.someone \}/,
  )
  expect(view).not.toMatch(/\bMenu \{/)
  expect(swift('WhoPaysTiles.swift')).toMatch(
    /Button \{ asking = true \} label: \{ face \}\s+\.buttonStyle\(\.plain\)\s+\.confirmationDialog\("", isPresented: \$asking, titleVisibility: \.hidden, actions: choices\)/,
  )
  expect(view).toMatch(
    /Button\(text\.changeTheirs\) \{ picking = \.theirs \}\s+if kept \{ Button\(text\.sides\.saved, action: openPartner\) \}/,
  )
  expect(view).toMatch(
    /if model\.partner\.state != \.missing \{ replacing = true \} else \{ save\(\) \}/,
  )
  expect(view).toMatch(
    /case \.someone:\s+keepName = ""\s+draft = draft\.withSomeone\(ids\)/,
  )
  expect(swift('PartnerView.swift')).not.toContain('PartnerKeepView')
})

test('the first Keep shows what keeping does, and a slow save keeps a newer pick', () => {
  const view = swift('WhoPaysView.swift')
  expect(whoPaysScreen().partner.keepNote).toMatch(
    /^Future store answers use both/,
  )
  expect(view).toMatch(
    /\} footer: \{\s+if keepsFirst \{ Text\(text\.partner\.keepNote\)/,
  )
  expect(view).toMatch(
    /if !keepsFirst \{\s+Text\(guest\.role == \.saved \? text\.privacyKept : text\.privacy\)/,
  )
  expect(view).toMatch(
    /if ok \{\s+guard draft\.role == \.guest, draft\.cards == cards else \{ return \}\s+keepName = ""\s+draft\.role = \.saved/,
  )
})

test('sharing has Back to the comparison', () => {
  const view = swift('WhoPaysView.swift')
  expect(whoPaysScreen().back).toBe('Back')
  expect(view).toMatch(/Button \{\s+sharing = true\s+\}/)
  expect(view).toMatch(
    /if let text, sharing, model\.hasCards, !previewing \{\s+ToolbarItem\(placement: \.topBarLeading\) \{\s+Button \{ sharing = false \}/,
  )
  const share = swift('WhoPaysShare.swift')
  expect(share).not.toContain('pickTheirs')
  expect(share).not.toContain('openPartner')
})

test('a name never goes into a shared link', () => {
  const ids = [savor, active]
  const plain = whoPaysShare({ ids })
  const named = whoPaysShare({ ids, name: 'Sam' } as Parameters<
    typeof whoPaysShare
  >[0])
  expect(named).toEqual(plain)
  expect(named.url).not.toMatch(/sam/i)
})

test('an undecided verdict shows its badge even when only one card is drawn', () => {
  const costco = compare({
    query: 'Costco',
    amount: null,
    localCards: ['citi-double-cash'],
    otherCards: [active],
  })
  expect(costco).toMatchObject({
    local: 'ranked',
    other: 'ranked',
    outcome: 'undecided',
    view: { headline: 'No clear winner' },
  })
  expect(costco.view?.rows).toHaveLength(1)
  const view = swift('WhoPaysView.swift')
  expect(view).toMatch(
    /let open = result\.map \{ \$0\.outcome == "undecided" && \$0\.local == \.ranked && \$0\.other == \.ranked \} \?\? false/,
  )
})

test('a long verdict wraps in its own row at the accessibility sizes', () => {
  const tiles = swift('WhoPaysTiles.swift')
  const badge = tiles.slice(tiles.indexOf('struct WhoPaysBadge'))
  expect(badge).not.toContain('.lineLimit(1)')
  expect(badge).toContain('.multilineTextAlignment(.center)')
  expect(badge).not.toContain('Capsule()')
  expect(tiles).toMatch(
    /if size\.isAccessibilitySize \{\s+VStack\(spacing: 12\) \{\s+if let shared \{ badge\(shared\) \}\s+you\(\)\s+them\(\)/,
  )
})

test('the sheet’s words are cached under the name they were asked with', () => {
  expect(swift('AppModel.swift')).toMatch(
    /let name = partner\.name\s+if let whoPaysText, whoPaysText\.name == name \{ return whoPaysText\.text \}\s+var fields: \[String: Any\] = \[:\]\s+if let name \{ fields\["partner"\] = name \}\s+let text: WhoPaysScreenText = try await request\("whoPaysScreen", fields\)\s+whoPaysText = \(name, text\)/,
  )
})

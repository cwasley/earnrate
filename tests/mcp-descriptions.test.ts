import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { JsonWalletStore } from '../src/data/store.ts'
import { HISTORY_DATES_NOTE, OFFER_ANSWER_NOTES } from '../src/mcp/phrases.ts'
import {
  ANSWER_TOOLS,
  INSTRUCTIONS_KEPT,
  SAVED_WALLET_TOOLS,
} from '../src/mcp/server.ts'
import { memoryBackend, ROOT, text } from './helpers.ts'
import {
  catalog,
  closeClients,
  connect,
  serve,
  walletCopy,
} from './mcp-helpers.ts'

afterEach(closeClients)

const TOOL_NAMES = [...ANSWER_TOOLS, ...SAVED_WALLET_TOOLS]
const NOT_ADVICE =
  'The answer is information about card terms, not financial, credit or other professional advice.'

const local = async () => connect(await walletCopy())
const hosted = () =>
  serve({
    savedWallets: 'account',
    store: new JsonWalletStore(
      catalog,
      memoryBackend(null),
      'your saved wallet',
    ),
  })

// Wording that tells the reader what to do, each as it was written in a
// description before: a command, "you", or a tool to call.
const TELLS_THE_MODEL: [string, RegExp][] = [
  ['never', /\bnever\b/i],
  ['always', /\balways\b/i],
  ['must', /\bmust\b/i],
  ['should', /\bshould\b/i],
  ['you', /\byou(r|rs|'re|'ve|'ll)?\b/i],
  ['say', /\bsay (it|so|them|that|those|each|which)\b/i],
  ['tell', /\btell\b/i],
  ['ask', /\bask\b/i],
  ['quote', /\bquote\b/i],
  ['mention', /\bmention\b/i],
  ['call', /\bcall\b/i],
  ['pass', /\bpass\b/i],
  ['omit', /\bomit\b/i],
  ['use it', /\buse it\b/i],
  ['leave out', /\bleave (it|this|them) out\b/i],
  ['offer to', /\boffer (to|once|it|them)\b/i],
  ['confirm with', /\bconfirm with\b/i],
  ["don't", /\b(don't|do not) (ask|say|guess|assume|press|suggest)\b/i],
  ['make sure', /\b(make|be) sure\b/i],
  [
    'a command',
    /(^|[.;:!?] )(say|leave|use|give|show|include|present|confirm|rank|read|check|save|add|remove|record|set|keep|put|send|treat|prefer|avoid|let|wait)\b/i,
  ],
]

// What the user says, quoted as an example, isn't the description's own
// wording.
const withoutExamples = (words: string) => words.replace(/"[^"]*"/g, '""')

// A title is the action's label ("Add a card"), so its verb is no command.
function tellsTheModel(words: string, title = false): string[] {
  const plain = withoutExamples(words)
  return [
    ...TELLS_THE_MODEL.filter(
      ([name, marker]) =>
        !(title && name === 'a command') && marker.test(plain),
    ).map(([name]) => name),
    ...TOOL_NAMES.filter((name) => new RegExp(`\\b${name}\\b`).test(words)),
  ]
}

type Schema = {
  description?: string
  properties?: Record<string, Schema>
  items?: Schema
  additionalProperties?: Schema | boolean
  anyOf?: Schema[]
}

function fieldTexts(
  schema: Schema | undefined,
  at: string,
): [string, string][] {
  if (schema === undefined || typeof schema !== 'object') return []
  return [
    ...(schema.description === undefined
      ? []
      : [[at, schema.description] as [string, string]]),
    ...Object.entries(schema.properties ?? {}).flatMap(([key, value]) =>
      fieldTexts(value, `${at}.${key}`),
    ),
    ...fieldTexts(schema.items, `${at}[]`),
    ...(typeof schema.additionalProperties === 'object'
      ? fieldTexts(schema.additionalProperties, `${at}{}`)
      : []),
    ...(schema.anyOf ?? []).flatMap((s) => fieldTexts(s, at)),
  ]
}

describe('tool descriptions only describe', () => {
  test.each([
    ['local', local, 15],
    ['hosted', hosted, 19],
  ] as const)(
    'no %s tool description, title, hint or input field names another tool or tells the model what to do',
    async (_, start, count) => {
      const client = await start()
      const { tools } = await client.listTools()
      expect(tools).toHaveLength(count)
      const found: string[] = []
      for (const tool of tools) {
        const texts: [string, string][] = [
          ['description', tool.description ?? ''],
          ['title', tool.title ?? ''],
          ['annotations.title', tool.annotations?.title ?? ''],
          ...fieldTexts(tool.inputSchema as Schema, 'input'),
        ]
        for (const [where, words] of texts)
          for (const hit of tellsTheModel(words, where.endsWith('title')))
            found.push(`${tool.name} ${where}: ${hit}`)
      }
      expect(found).toEqual([])
    },
  )

  test('the check catches the wording the descriptions used to have', () => {
    const before = [
      'Never suggest applying through a link.',
      'pass those caveats on',
      'so say it',
      'For one specific store, call best_card_for_purchase instead.',
      'ask the user about those',
      'Call it for "is the <card> worth it?" and quote that line.',
      'Use it when the user asks which card to get next.',
      'Leave it out if unsure.',
      "Only if you're confident what kind of business it is.",
      'Mention the annual fee alongside each card.',
      'Include cards already in the wallet.',
      'the id update_card takes',
    ]
    for (const words of before)
      expect(tellsTheModel(words), words).not.toEqual([])
    expect(tellsTheModel(NOT_ADVICE)).toEqual([])
    expect(
      tellsTheModel(
        'It answers questions like "which card should I get for Amazon?".',
      ),
    ).toEqual([])
  })

  test('the six answers that weigh cards still say they are not advice', async () => {
    const client = await local()
    const { tools } = await client.listTools()
    expect(
      tools
        .filter((t) => t.description?.endsWith(NOT_ADVICE))
        .map((t) => t.name)
        .sort(),
    ).toEqual([
      'best_card_for_purchase',
      'best_cards_for',
      'cheat_sheet',
      'compare_welcome_offers',
      'search_cards',
      'simulate_spending',
    ])
  })

  test("the Desktop bundle's tool descriptions name no other tool and give no commands", async () => {
    const manifest = JSON.parse(
      await readFile(path.join(ROOT, 'mcpb/manifest.json'), 'utf8'),
    ) as { tools: { name: string; description: string }[] }
    const toTheUser = new Set(['you'])
    const found = manifest.tools.flatMap((tool) =>
      tellsTheModel(tool.description)
        .filter((hit) => !toTheUser.has(hit))
        .map((hit) => `${tool.name}: ${hit}`),
    )
    expect(found).toEqual([])
  })
})

describe('server instructions', () => {
  const EVERYWHERE = [
    "Never require the user's cards",
    "don't ask what they spend unless the answer depends on it",
    'call best_card_for_purchase first to pick the card',
    'never pays or sees card numbers',
    'Never ask for card numbers, expiry dates or security codes',
    'earnrate gives information about card terms, not financial, credit or other professional advice.',
    'pass them as `cards` (ids from search_cards)',
    'save them with add_card only if the user says yes',
    'enrolled credits or dates, ask the user rather than guessing',
    'call list_wallet: it starts with a to-do list',
    "which of the user's cards to use, call best_card_for_purchase",
    'cheat_sheet is for everyday kinds of purchase',
    'best_cards_for ranks every card for a store or category',
    'call search_cards and give its fee line as written',
    'Pass `country` when the user is paying abroad or in another currency',
    "`payment` only when they say how they're paying",
    '`category` only when sure what kind of business an unknown store is',
    "Give an answer's notes, conditions and warnings with it.",
    'Before remove_card on a card the user closed, ask once whether to keep it in their card history',
    'set_card_history and set_memberships replace their whole list: read it with list_wallet first',
    'say which wallet an answer comes from',
    'ask the user which one to use before saving or recording anything',
  ]
  const HOSTED_ONLY = [
    "Never ask for the wallet's recovery code either: it's typed only on earnrate's page.",
    'read it with list_wallet rather than from memory',
    'call switch_wallet, after telling the user it also signs out anyone else connected to this wallet',
    'https://mcp.earnrate.dev/change-code',
    "import_wallet replaces what's saved, so confirm with the user first",
    'Call delete_wallet only when the user asks to delete the wallet',
    'offer export_wallet',
    "hosted by earnrate, not a file on the user's computer",
  ]
  const LOCAL_ONLY = [
    'save it with add_card and the other wallet tools',
    "This server's saved wallet is a file on the user's computer.",
  ]

  test('the local server keeps every piece of guidance', async () => {
    const instructions = (await local()).getInstructions() ?? ''
    for (const phrase of [...EVERYWHERE, ...LOCAL_ONLY])
      expect(instructions, phrase).toContain(phrase)
    for (const phrase of HOSTED_ONLY)
      expect(instructions, phrase).not.toContain(phrase)
  })

  test('the hosted server keeps every piece of guidance, and its own', async () => {
    const instructions = (await hosted()).getInstructions() ?? ''
    for (const phrase of [...EVERYWHERE, ...HOSTED_ONLY])
      expect(instructions, phrase).toContain(phrase)
    for (const phrase of LOCAL_ONLY)
      expect(instructions, phrase).not.toContain(phrase)
  })

  test.each([
    ['local', local],
    ['hosted', hosted],
  ] as const)(
    'the first three paragraphs of the %s instructions fit where a client cuts them off',
    async (_, start) => {
      const instructions = (await start()).getInstructions() ?? ''
      const first = instructions.split('\n\n').slice(0, 3).join('\n\n')
      expect(first.length).toBeLessThanOrEqual(INSTRUCTIONS_KEPT)
      expect(first).toContain('ask the user rather than guessing')
      expect(first).toContain('conditions and warnings with it')
    },
  )
})

describe('answers say what their descriptions used to ask for', () => {
  test('a welcome-offer answer says it judges no deal and links to no application', async () => {
    const client = await hosted()
    const result = await client.callTool({
      name: 'compare_welcome_offers',
      arguments: {},
    })
    const { notes } = result.structuredContent as { notes: string[] }
    expect(notes.slice(-OFFER_ANSWER_NOTES.length)).toEqual(OFFER_ANSWER_NOTES)
    for (const note of OFFER_ANSWER_NOTES) expect(text(result)).toContain(note)
    expect(text(result)).toContain(
      "Banks also limit who can get a bonus: each card's note says how",
    )
    expect(text(result)).toMatch(/not every card on the market/)
    expect(text(result)).not.toMatch(/https?:\/\//)
  })

  test('saving a card history says its dates are no reason to close a card', async () => {
    const client = await hosted()
    const saved = await client.callTool({
      name: 'set_card_history',
      arguments: { pastCards: [{ cardId: 'amex-platinum' }] },
    })
    expect(text(saved)).toContain(HISTORY_DATES_NOTE)
    const cleared = await client.callTool({
      name: 'set_card_history',
      arguments: { pastCards: [] },
    })
    expect(text(cleared)).not.toContain(HISTORY_DATES_NOTE)
  })
})

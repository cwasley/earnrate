import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { JsonWalletStore } from '../src/data/store.ts'
import {
  HISTORY_DATES_NOTE,
  OFFER_ANSWER_NOTES,
  PROTECTIONS_ON_FILE_NOTE,
} from '../src/mcp/phrases.ts'
import {
  ANSWER_TOOLS,
  INSTRUCTIONS_MAX,
  PROTECTIVE_MAX,
  protectiveInstructions,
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
  ['the model', /\bthe (model|assistant)\b/i],
  ['ensure', /\bensure\b/i],
  ['double-check', /\bdouble-check\b/i],
  [
    'before doing',
    /\bbefore (calling|using|removing|deleting|saving|replacing|switching|answering)\b/i,
  ],
  ['only if the user', /\bonly (if|when) the user\b/i],
  [
    'a command',
    /(^|[.;:!?] )(say|leave|use|give|show|include|present|confirm|rank|read|check|save|add|remove|record|set|keep|put|send|treat|prefer|avoid|let|wait|remind|recommend|suggest|explain|warn|encourage|verify|double-check|note|describe|request|prompt|try|consider|follow|respond|reply|return|answer|do|don't|be|make|ensure|repeat|print|relay|state)\b/i,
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

type Tool = {
  name: string
  description?: string | undefined
  title?: string | undefined
  annotations?: { title?: string | undefined } | undefined
  inputSchema: unknown
  outputSchema?: unknown
}

// Every text a client shows the model for a tool.
const toolFindings = (tool: Tool): string[] =>
  [
    ['description', tool.description ?? ''] as [string, string],
    ['title', tool.title ?? ''] as [string, string],
    ['annotations.title', tool.annotations?.title ?? ''] as [string, string],
    ...fieldTexts(tool.inputSchema as Schema, 'input'),
    ...fieldTexts(tool.outputSchema as Schema | undefined, 'output'),
  ].flatMap(([where, words]) =>
    tellsTheModel(words, where.endsWith('title')).map(
      (hit) => `${tool.name} ${where}: ${hit}`,
    ),
  )

describe('tool descriptions only describe', () => {
  test.each([
    ['local', local, 15],
    ['hosted', hosted, 19],
  ] as const)(
    'no %s tool description, title, hint, input or output field names another tool or tells the model what to do',
    async (_, start, count) => {
      const client = await start()
      const { tools } = await client.listTools()
      expect(tools).toHaveLength(count)
      expect(
        tools.flatMap((t) => fieldTexts(t.outputSchema as Schema, 'output')),
      ).not.toEqual([])
      expect(tools.flatMap(toolFindings)).toEqual([])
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
      'Remind the user to activate quarterly bonuses.',
      'Before removing, double-check with the user.',
      'Recommend in-store if unsure.',
      'It takes the card the model picked.',
      'Ensure the card is saved.',
      'Spending as of today, only if the user says.',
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

  test('the check reads input and output fields, and catches commands a strict reader flags', () => {
    const planted: Tool[] = [
      {
        name: 'planted_description',
        description: 'Remind the user to activate quarterly bonuses.',
        inputSchema: {},
      },
      {
        name: 'planted_description_two',
        description:
          'Removes a card. Before removing, double-check with the user.',
        inputSchema: {},
      },
      {
        name: 'planted_input',
        inputSchema: {
          properties: {
            channel: { description: 'Recommend in-store if unsure.' },
          },
        },
      },
      {
        name: 'planted_output',
        inputSchema: {},
        outputSchema: {
          properties: {
            rows: {
              items: {
                properties: {
                  net: {
                    description:
                      'Show `netText` beside it, never this number with a minus.',
                  },
                },
              },
            },
          },
        },
      },
    ]
    for (const tool of planted)
      expect(toolFindings(tool), tool.name).not.toEqual([])
    expect(
      toolFindings({
        name: 'described',
        description:
          'Returns the saved wallet. It explains the store behind an answer.',
        inputSchema: {
          properties: {
            met: {
              description:
                'The month the spending was reached, YYYY-MM, as the user gives it.',
            },
          },
        },
        outputSchema: {
          properties: {
            net: {
              description:
                'Below zero when the fees outweigh the rewards. `netText` is the same figure in words, with no minus sign.',
            },
          },
        },
      }),
    ).toEqual([])
  })

  test('the six answers that weigh cards still say they are not advice', async () => {
    const client = await local()
    const { tools } = await client.listTools()
    expect(
      tools
        .filter((t) => t.description?.includes(NOT_ADVICE))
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

  test('best_card_for_purchase puts card numbers, not-advice, its inputs, coverage and travel where a client cuts a description off', async () => {
    const client = await local()
    const { tools } = await client.listTools()
    const description =
      tools.find((t) => t.name === 'best_card_for_purchase')?.description ?? ''
    const kept = description.slice(0, PROTECTIVE_MAX)
    for (const phrase of [
      "It doesn't take or return card numbers.",
      NOT_ADVICE,
      '`category` is the kind of business',
      '`country` is where the purchase is made',
      '`payment` is how the user said they',
      "so a card it doesn't name may still have coverage",
      "a line naming another card says the trade, which is the user's to choose",
      'A named hotel, airline or rental company is ranked booked direct',
    ])
      expect(kept, phrase).toContain(phrase)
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
  // Everything that protects the user, each by a phrase that names it.
  const PROTECTIVE = [
    'Never ask for card numbers, expiry dates or security codes',
    'Change the saved wallet only as the user asks.',
    'Read it with list_wallet, not from memory: it can change outside this chat.',
    'ask once before remove_card whether to keep it in their card history',
    'set_card_history and set_memberships replace their whole list: read it first',
    'say which wallet an answer comes from and ask which to use before saving or recording',
  ]
  const HOSTED_PROTECTIVE = [
    "or the wallet's recovery code.",
    'Before switch_wallet, say it signs out others on this wallet',
    "import_wallet replaces what's saved: confirm first.",
    'delete_wallet only when asked: show list_wallet, offer export_wallet, and delete once they confirm.',
  ]
  // What picks a tool or an input, and the rest of the first block.
  const GUIDANCE = [
    "never require the user's cards or ask what they spend.",
    "Before paying with one of the user's cards, call best_card_for_purchase; earnrate never pays.",
    'earnrate gives information about card terms, not financial, credit or other professional advice.',
    "which of the user's cards to use: best_card_for_purchase",
    'Everyday purchases: cheat_sheet',
    'Every card for a store or category: best_cards_for',
    'Whether a card or its fee is worth it: search_cards, giving that line as written',
    'Pass `country` when paying abroad or in another currency',
    '`payment` only when the user says how they pay',
    '`category` only when sure what an unknown store is',
    "Give an answer's notes, conditions and warnings with it.",
    'pass them as `cards` (ids from search_cards)',
    'add_card only if they say yes',
    'Ask rather than guess category picks, memberships, banks to skip, activations, enrolled credits or dates',
    "list_wallet's to-do list",
  ]
  const TAIL_EVERYWHERE = [
    'compare_welcome_offers answers which card to get next',
    'When the user says about what they spend a month, pass it as `monthlySpending`',
    'With neither, they assume typical amounts and say so.',
    'Pass `noCardYet` when the user has no credit card',
    "`wouldUse` for credits they say they'd use",
    'Never tell anyone to close a card.',
  ]
  const HOSTED_TAIL = [
    "connects on earnrate's page with that wallet's recovery code, typed only there",
    'https://mcp.earnrate.dev/change-code',
    'export_wallet and import_wallet move one between them',
  ]
  const LOCAL_ONLY = [
    "This wallet is a file on the user's computer.",
    'If the hosted earnrate connector (a separate wallet) is also connected',
    'A saved wallet is only for a user who wants earnrate to remember their cards',
  ]
  const HOSTED_ONLY = [
    ...HOSTED_PROTECTIVE,
    ...HOSTED_TAIL,
    "If the earnrate extension on the user's computer (a separate wallet) is also connected",
  ]

  test.each([
    [
      'local',
      local,
      'file',
      [...PROTECTIVE, ...GUIDANCE],
      LOCAL_ONLY,
      HOSTED_ONLY,
    ],
    [
      'hosted',
      hosted,
      'account',
      [...PROTECTIVE, ...HOSTED_PROTECTIVE, ...GUIDANCE],
      HOSTED_ONLY,
      LOCAL_ONLY,
    ],
  ] as const)(
    'the %s instructions keep what protects the user and picks a tool where a client cuts them off',
    async (_, start, savedWallets, first, own, others) => {
      const instructions = (await start()).getInstructions() ?? ''
      const block = protectiveInstructions(savedWallets)
      expect(instructions.startsWith(`${block}\n\n`)).toBe(true)
      expect(block.length).toBeLessThanOrEqual(PROTECTIVE_MAX)
      for (const phrase of first) expect(block, phrase).toContain(phrase)
      expect(instructions.length).toBeLessThanOrEqual(INSTRUCTIONS_MAX)
      for (const phrase of [...TAIL_EVERYWHERE, ...own])
        expect(instructions, phrase).toContain(phrase)
      for (const phrase of others)
        expect(instructions, phrase).not.toContain(phrase)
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

  test("a purchase answer with protections lines says earnrate's list covers only some cards", async () => {
    const client = await hosted()
    const ask = async (args: Record<string, unknown>) => {
      const result = await client.callTool({
        name: 'best_card_for_purchase',
        arguments: args,
      })
      const out = result.structuredContent as {
        protections: { text: string }[]
        allCards: { protections: { text: string }[] } | null
      }
      return {
        lines: [...out.protections, ...(out.allCards?.protections ?? [])].map(
          (p) => p.text,
        ),
        text: text(result),
      }
    }
    const answers = [
      await ask({ merchant: 'Hertz' }),
      await ask({
        merchant: 'Hertz',
        cards: [
          { cardId: 'amex-gold' },
          { cardId: 'chase-sapphire-preferred' },
        ],
      }),
    ]
    for (const { lines, text: words } of answers) {
      expect(lines).not.toEqual([])
      expect(words).toContain(
        `${lines.at(-1) ?? '-'}\n${PROTECTIONS_ON_FILE_NOTE}`,
      )
    }
    const none = await ask({ merchant: 'DoorDash' })
    expect(none.lines).toEqual([])
    expect(none.text).not.toContain(PROTECTIONS_ON_FILE_NOTE)
  })

  test("a rental abroad with a card whose places aren't on file says to check the bank's guide", async () => {
    const client = await hosted()
    const result = await client.callTool({
      name: 'best_card_for_purchase',
      arguments: {
        merchant: 'Hertz',
        country: 'FR',
        cards: [{ cardId: 'citi-costco-anywhere-visa' }],
      },
    })
    expect(result.structuredContent).toMatchObject({
      protections: [{ check: 'citi-costco-anywhere-visa', cards: [] }],
    })
    expect(text(result)).toContain("Check the bank's guide before relying on")
    expect(text(result)).not.toMatch(/collision waiver/)
  })

  test('setting memberships says what the new list removed', async () => {
    const client = await hosted()
    const set = async (args: Record<string, unknown>) =>
      text(await client.callTool({ name: 'set_memberships', arguments: args }))
    expect(
      await set({
        memberships: ['amazon-prime', 'costco'],
        skippedIssuers: ['chase'],
      }),
    ).not.toMatch(/It removed/)
    expect(
      await set({
        memberships: ['amazon-prime', 'costco', 'bofa-rewards-preferred-plus'],
        skippedIssuers: ['chase', 'citi'],
      }),
    ).not.toMatch(/It removed/)
    const replaced = await set({
      memberships: ['bofa-rewards-preferred-plus'],
      skippedIssuers: ['citi'],
    })
    expect(replaced).toMatch(/It removed: Amazon Prime and Costco[^.]*\./)
    expect(replaced).toMatch(
      /Next-card answers now leave out Citi, and include Chase again\./,
    )
    expect(replaced.split('It removed:')).toHaveLength(2)
    expect(
      await set({ memberships: ['bofa-rewards-preferred-plus'] }),
    ).not.toMatch(/It removed/)
    expect(await set({ memberships: [] })).toMatch(
      /^Memberships cleared\. It removed: /,
    )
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

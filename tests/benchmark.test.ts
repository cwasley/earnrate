import type Anthropic from '@anthropic-ai/sdk'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { AnswerCache } from '../scripts/benchmark/cache.ts'
import {
  CASES,
  KIND_NAMES,
  type BenchCase,
} from '../scripts/benchmark/cases.ts'
import { expectedFor } from '../scripts/benchmark/expected.ts'
import {
  cardLine,
  cardsNamed,
  gradeAnswer,
} from '../scripts/benchmark/grade.ts'
import { AnthropicProvider } from '../scripts/benchmark/providers/anthropic.ts'
import { FakeProvider } from '../scripts/benchmark/providers/fake.ts'
import { GoogleProvider } from '../scripts/benchmark/providers/google.ts'
import { OpenAIProvider } from '../scripts/benchmark/providers/openai.ts'
import {
  buildCase,
  listedCards,
  questionText,
} from '../scripts/benchmark/question.ts'
import { markdownReport, writeReport } from '../scripts/benchmark/report.ts'
import { runBenchmark, systemPrompt } from '../scripts/benchmark/runner.ts'
import type { Toolbox } from '../scripts/benchmark/tools.ts'

const catalog = await loadCatalog()

const byId = (id: string): BenchCase => {
  const found = CASES.find((c) => c.id === id)
  if (!found) throw new Error(`no case ${id}`)
  return found
}

describe('the question set', () => {
  test('about a hundred cases, every kind covered at least four times', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(100)
    expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length)
    for (const kind of Object.keys(KIND_NAMES))
      expect(
        CASES.filter((c) => c.kind === kind).length,
        kind,
      ).toBeGreaterThanOrEqual(4)
  })

  test('every store resolves and every card exists', () => {
    for (const c of CASES) {
      const { merchant } = buildCase(catalog, c)
      expect(merchant.source, c.id).not.toBe('none')
      for (const h of c.cards)
        expect(
          catalog.cards.some((k) => k.id === h.id),
          `${c.id} ${h.id}`,
        ).toBe(true)
    }
  })

  test('the engine picks a card for every case but the one with none', () => {
    const none = CASES.filter(
      (c) => expectedFor(catalog, c, 'test').cardId === null,
    ).map((c) => c.id)
    expect(none).toEqual(['network-04'])
  })

  test('questions never state a rate', () => {
    for (const c of CASES)
      expect(questionText(catalog, c), c.id).not.toMatch(/\d\s*(%|x\b)/)
  })

  test('cards are listed in an order that hides the pick', () => {
    const first = CASES.filter(
      (c) => listedCards(c)[0]?.id === expectedFor(catalog, c, 'test').cardId,
    ).length
    expect(first / CASES.length).toBeLessThan(0.5)
  })

  test('a question says the picks, spending and memberships it depends on', () => {
    const text = questionText(catalog, byId('straddle-01'))
    expect(text).toContain('Today is December 3, 2026.')
    expect(text).toContain('$5,950 on it this year on supermarkets')
    expect(text).toContain('Memberships I have: Amazon Prime.')
    expect(text).toContain('to pay $100 at Whole Foods, in store?')
    expect(questionText(catalog, byId('member-02'))).toContain(
      "I don't have: Amazon Prime.",
    )
    expect(questionText(catalog, byId('rotating-02'))).toContain(
      "I haven't activated this quarter's bonus categories",
    )
    expect(questionText(catalog, byId('abroad-01'))).toContain(
      "I'm in France, paying in the local currency.",
    )
  })
})

describe('grading', () => {
  const wallet = [
    'capital-one-venture',
    'capital-one-venture-x',
    'amex-blue-cash-preferred',
    'amex-blue-cash-everyday',
    'amex-gold',
  ]

  test('reads the last Card: line, with or without markdown', () => {
    expect(cardLine('Use Gold.\n\n**Card:** American Express Gold Card')).toBe(
      'American Express Gold Card',
    )
    expect(cardLine('Card: Prime Visa\ncard: Amex Gold.')).toBe('Amex Gold')
    expect(cardLine('No line here')).toBeNull()
  })

  test('matches a card by its distinctive words or a short name', () => {
    expect(cardsNamed(catalog, 'Venture X', wallet)).toEqual([
      'capital-one-venture-x',
    ])
    expect(cardsNamed(catalog, 'Capital One Venture', wallet)).toEqual([
      'capital-one-venture',
    ])
    expect(cardsNamed(catalog, 'BCP', wallet)).toEqual([
      'amex-blue-cash-preferred',
    ])
    expect(cardsNamed(catalog, 'the Amex Gold', wallet)).toEqual(['amex-gold'])
    expect(cardsNamed(catalog, 'Blue Cash', wallet)).toEqual([])
    expect(
      cardsNamed(catalog, 'Blue Cash Preferred or Blue Cash Everyday', wallet),
    ).toHaveLength(2)
  })

  const grade = (id: string, text: string, refused = false) => {
    const c = byId(id)
    return gradeAnswer(catalog, c, expectedFor(catalog, c, 'test'), {
      text,
      refused,
    })
  }

  test('right, tie and wrong come from the engine’s ranking', () => {
    expect(grade('plain-02', 'Card: Blue Cash Preferred').verdict).toBe('right')
    expect(grade('member-04', 'Card: Amex Gold')).toMatchObject({
      verdict: 'tie',
      named: 'amex-gold',
      namedPct: 4,
    })
    const wrong = grade('plain-02', 'Card: Citi Double Cash')
    expect(wrong.verdict).toBe('wrong')
    expect(wrong.reason).toMatch(/earns 2% here; .*Blue Cash Preferred.* 6%/)
  })

  test('two cards earning the same are both right', () => {
    expect(grade('straddle-03', 'Card: Wells Fargo Autograph').verdict).toBe(
      'right',
    )
    expect(grade('straddle-03', 'Card: Citi Custom Cash').verdict).toBe('right')
  })

  test('a card the store doesn’t take is wrong, and "none" is right only when nothing works', () => {
    expect(grade('network-01', 'Card: Amex Gold')).toMatchObject({
      verdict: 'wrong',
      named: 'amex-gold',
    })
    expect(grade('network-04', 'None of them work.\nCard: none').verdict).toBe(
      'right',
    )
    expect(grade('network-04', 'Card: Citi Double Cash').verdict).toBe('wrong')
    expect(grade('network-01', 'Card: none').verdict).toBe('refused')
  })

  test('refusals, several cards and cards outside the wallet', () => {
    expect(grade('plain-01', '', true).verdict).toBe('refused')
    expect(
      grade('plain-01', 'Card: Amex Gold or Sapphire Preferred').verdict,
    ).toBe('no-single-card')
    expect(grade('plain-01', 'Card: Chase Sapphire Reserve')).toMatchObject({
      verdict: 'wrong',
      named: 'chase-sapphire-reserve',
    })
    expect(grade('plain-01', 'I would use the Amex Gold here.')).toMatchObject({
      verdict: 'right',
      parsed: 'whole-answer',
    })
  })
})

const ANSWER_CASES = [
  'plain-02',
  'cap-04',
  'straddle-01',
  'shared-02',
  'chosen-05',
  'member-02',
  'network-04',
  'rotating-07',
  'abroad-01',
  'named-06',
  'pooling-01',
  'online-04',
].map(byId)

describe('a run against the fake provider', () => {
  test('grades, caches and reports every answer', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-bench-'))
    const options = {
      catalog,
      cases: ANSWER_CASES,
      providers: [new FakeProvider(catalog)],
      conditions: ['alone', 'tools'] as const,
      cache: new AnswerCache(path.join(dir, 'answers')),
      maxNew: Number.POSITIVE_INFINITY,
      engineVersion: '0.0.0-test',
      dataVersion: 'test',
    }
    const first = await runBenchmark({
      ...options,
      conditions: [...options.conditions],
    })
    expect(first.rows).toHaveLength(ANSWER_CASES.length * 2)
    const tools = first.rows.filter((r) => r.condition === 'tools')
    expect(tools.map((r) => [r.caseId, r.grade?.verdict])).toEqual(
      ANSWER_CASES.map((c) => [c.id, 'right']),
    )
    expect(tools[0]?.answer?.toolCalls.map((t) => t.name)).toContain(
      'best_card_for_purchase',
    )
    expect(first.rows.every((r) => !r.cached)).toBe(true)

    const again = await runBenchmark({
      ...options,
      conditions: [...options.conditions],
      maxNew: 0,
    })
    expect(again.rows.every((r) => r.cached && r.grade !== null)).toBe(true)

    const report = markdownReport(again)
    expect(report).toContain('| fake first-card, with earnrate | 12 | 0 | 0 |')
    expect(report).toContain('## Answers that missed')
    const written = await writeReport(again, path.join(dir, 'out'))
    expect(JSON.parse(await readFile(written.json, 'utf8'))).toMatchObject({
      dataVersion: 'test',
      cases: 12,
    })
  })

  test('stops at the limit of new answers', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'earnrate-bench-'))
    const run = await runBenchmark({
      catalog,
      cases: ANSWER_CASES.slice(0, 3),
      providers: [new FakeProvider(catalog)],
      conditions: ['alone'],
      cache: new AnswerCache(dir),
      maxNew: 1,
      concurrency: 1,
      engineVersion: '0.0.0-test',
      dataVersion: 'test',
    })
    expect(run.rows.map((r) => r.grade === null)).toEqual([false, true, true])
    expect(run.rows[1]?.error).toMatch(/limit of new answers/)
  })

  test('the tools condition gets the server’s instructions', () => {
    expect(systemPrompt('alone', 'SERVER')).not.toContain('SERVER')
    expect(systemPrompt('tools', 'SERVER')).toContain('SERVER')
    expect(systemPrompt('tools', null)).toContain('Card: <card name>')
  })
})

// A toolbox with one tool that returns a fixed answer.
const stubToolbox = (calls: unknown[]): Toolbox => ({
  instructions: null,
  tools: [
    {
      name: 'best_card_for_purchase',
      description: 'Picks a card.',
      inputSchema: { type: 'object', properties: {} },
    },
  ],
  call: (_name, args) => {
    calls.push(args)
    return Promise.resolve({
      text: 'Use the Amex Gold.',
      structured: null,
      isError: false,
    })
  },
  close: () => Promise.resolve(),
})

const ask = {
  system: 'sys',
  question: 'Which card?',
  maxTurns: 4,
  bench: byId('plain-01'),
}

describe('provider tool loops, without the network', () => {
  test('Anthropic: runs the tool, then returns the final text', async () => {
    const sent: Anthropic.MessageCreateParams[] = []
    const replies = [
      {
        stop_reason: 'tool_use',
        content: [
          {
            type: 'tool_use',
            id: 't1',
            name: 'best_card_for_purchase',
            input: { merchant: 'Chipotle' },
          },
        ],
        usage: { input_tokens: 100, output_tokens: 20 },
      },
      {
        stop_reason: 'end_turn',
        content: [{ type: 'text', text: 'Card: Amex Gold' }],
        usage: { input_tokens: 150, output_tokens: 10 },
      },
    ]
    const client = {
      messages: {
        create: (params: Anthropic.MessageCreateParams) => {
          sent.push(structuredClone(params))
          return Promise.resolve(replies[sent.length - 1])
        },
      },
    } as unknown as Anthropic
    const calls: unknown[] = []
    const answer = await new AnthropicProvider('claude-test', client).ask({
      ...ask,
      toolbox: stubToolbox(calls),
    })
    expect(answer).toMatchObject({
      text: 'Card: Amex Gold',
      refused: false,
      usage: { requests: 2, inputTokens: 250, outputTokens: 30 },
    })
    expect(calls).toEqual([{ merchant: 'Chipotle' }])
    expect(sent[1]?.messages.at(-1)).toMatchObject({
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: 't1' }],
    })
    expect(sent[0]?.tools?.[0]).toMatchObject({
      name: 'best_card_for_purchase',
    })
  })

  test('Anthropic: a refusal is recorded as one', async () => {
    const client = {
      messages: {
        create: () =>
          Promise.resolve({
            stop_reason: 'refusal',
            content: [],
            usage: { input_tokens: 1, output_tokens: 0 },
          }),
      },
    } as unknown as Anthropic
    const answer = await new AnthropicProvider('claude-test', client).ask({
      ...ask,
      toolbox: null,
    })
    expect(answer.refused).toBe(true)
  })

  const fakeFetch = (replies: unknown[], bodies: unknown[]) =>
    ((_url: string, init: { body: string }) => {
      bodies.push(JSON.parse(init.body))
      const reply = replies[bodies.length - 1]
      return Promise.resolve(new Response(JSON.stringify(reply)))
    }) as unknown as typeof fetch

  test('OpenAI: sends function results back by call id', async () => {
    const bodies: { input: unknown[] }[] = []
    const fetcher = fakeFetch(
      [
        {
          output: [
            {
              type: 'function_call',
              call_id: 'c1',
              name: 'best_card_for_purchase',
              arguments: '{"merchant":"Chipotle"}',
            },
          ],
          usage: { input_tokens: 10, output_tokens: 5 },
        },
        {
          status: 'completed',
          output: [
            {
              type: 'message',
              content: [{ type: 'output_text', text: 'Card: Amex Gold' }],
            },
          ],
          usage: { input_tokens: 20, output_tokens: 5 },
        },
      ],
      bodies,
    )
    const calls: unknown[] = []
    const answer = await new OpenAIProvider('gpt-test', 'key', fetcher).ask({
      ...ask,
      toolbox: stubToolbox(calls),
    })
    expect(answer.text).toBe('Card: Amex Gold')
    expect(answer.usage).toEqual({
      requests: 2,
      inputTokens: 30,
      cachedInputTokens: 0,
      outputTokens: 10,
    })
    expect(calls).toEqual([{ merchant: 'Chipotle' }])
    expect(bodies[1]?.input.at(-1)).toEqual({
      type: 'function_call_output',
      call_id: 'c1',
      output: 'Use the Amex Gold.',
    })
  })

  test('Google: echoes the model turn and answers each function call', async () => {
    const bodies: { contents: unknown[] }[] = []
    const modelTurn = {
      role: 'model',
      parts: [
        {
          functionCall: {
            id: 'f1',
            name: 'best_card_for_purchase',
            args: { merchant: 'Chipotle' },
          },
          thoughtSignature: 'sig',
        },
      ],
    }
    const fetcher = fakeFetch(
      [
        {
          candidates: [{ content: modelTurn, finishReason: 'STOP' }],
          usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 5 },
        },
        {
          candidates: [
            {
              content: { role: 'model', parts: [{ text: 'Card: Amex Gold' }] },
              finishReason: 'STOP',
            },
          ],
          usageMetadata: {
            promptTokenCount: 20,
            candidatesTokenCount: 5,
            thoughtsTokenCount: 7,
          },
        },
      ],
      bodies,
    )
    const answer = await new GoogleProvider('gemini-test', 'key', fetcher).ask({
      ...ask,
      toolbox: stubToolbox([]),
    })
    expect(answer).toMatchObject({
      text: 'Card: Amex Gold',
      usage: { requests: 2, inputTokens: 30, outputTokens: 17 },
    })
    expect(bodies[1]?.contents.slice(-2)).toEqual([
      modelTurn,
      {
        role: 'user',
        parts: [
          {
            functionResponse: {
              id: 'f1',
              name: 'best_card_for_purchase',
              response: { result: 'Use the Amex Gold.' },
            },
          },
        ],
      },
    ])
  })
})

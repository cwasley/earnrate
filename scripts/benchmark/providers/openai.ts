import {
  noUsage,
  parseArgs,
  ProviderError,
  TURNS_RAN_OUT,
  type AskInput,
  type Provider,
  type ProviderAnswer,
  type ToolCall,
} from './types.ts'

type OutputItem =
  | {
      type: 'message'
      content: (
        | { type: 'output_text'; text: string }
        | { type: 'refusal'; refusal: string }
      )[]
    }
  | { type: 'function_call'; call_id: string; name: string; arguments: string }
  | { type: string }

type ResponsesReply = {
  status?: string
  output?: OutputItem[]
  usage?: {
    input_tokens?: number
    output_tokens?: number
    input_tokens_details?: { cached_tokens?: number }
  }
  incomplete_details?: { reason?: string } | null
}

// The Responses API over fetch: OpenAI's newer models call tools only
// through it. Untested against the live API (no key on this machine).
export class OpenAIProvider implements Provider {
  readonly name = 'openai' as const
  readonly model: string
  private readonly apiKey: string
  private readonly fetcher: typeof fetch

  constructor(model: string, apiKey: string, fetcher: typeof fetch = fetch) {
    this.model = model
    this.apiKey = apiKey
    this.fetcher = fetcher
  }

  async ask({ system, question, toolbox, maxTurns }: AskInput) {
    const usage = noUsage()
    const toolCalls: ToolCall[] = []
    const input: unknown[] = [{ role: 'user', content: question }]
    const tools = toolbox?.tools.map((t) => ({
      type: 'function',
      name: t.name,
      description: t.description,
      parameters: t.inputSchema,
    }))
    for (let turn = 0; turn < maxTurns; turn++) {
      const res = await this.fetcher('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          instructions: system,
          input,
          store: false,
          include: ['reasoning.encrypted_content'],
          ...(tools === undefined ? {} : { tools }),
        }),
      })
      if (!res.ok)
        throw new ProviderError(
          `OpenAI ${String(res.status)}: ${(await res.text()).slice(0, 300)}`,
          res.status,
        )
      const reply = (await res.json()) as ResponsesReply
      usage.requests++
      usage.inputTokens += reply.usage?.input_tokens ?? 0
      usage.cachedInputTokens +=
        reply.usage?.input_tokens_details?.cached_tokens ?? 0
      usage.outputTokens += reply.usage?.output_tokens ?? 0
      const output = reply.output ?? []
      const calls = output.filter(
        (o): o is Extract<OutputItem, { type: 'function_call' }> =>
          o.type === 'function_call' && 'call_id' in o,
      )
      if (calls.length === 0 || toolbox === null) {
        const parts = output.flatMap((o) =>
          o.type === 'message' && 'content' in o ? o.content : [],
        )
        return {
          text: parts
            .flatMap((p) => (p.type === 'output_text' ? [p.text] : []))
            .join('\n'),
          refused: parts.some((p) => p.type === 'refusal'),
          stop: reply.incomplete_details?.reason ?? reply.status ?? 'unknown',
          toolCalls,
          usage,
        } satisfies ProviderAnswer
      }
      input.push(...output)
      for (const call of calls) {
        const args = parseArgs(call.arguments)
        const result = await toolbox.call(call.name, args)
        toolCalls.push({ name: call.name, args, isError: result.isError })
        input.push({
          type: 'function_call_output',
          call_id: call.call_id,
          output: result.text,
        })
      }
    }
    return {
      text: '',
      refused: false,
      stop: TURNS_RAN_OUT,
      toolCalls,
      usage,
    } satisfies ProviderAnswer
  }
}

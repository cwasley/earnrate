import {
  noUsage,
  ProviderError,
  TURNS_RAN_OUT,
  type AskInput,
  type Provider,
  type ProviderAnswer,
  type ToolCall,
} from './types.ts'

type Part = {
  text?: string
  thought?: boolean
  functionCall?: { id?: string; name: string; args?: unknown }
  functionResponse?: { id?: string; name: string; response: unknown }
}

type Content = { role: 'user' | 'model'; parts: Part[] }

type GenerateReply = {
  candidates?: { content?: Content; finishReason?: string }[]
  promptFeedback?: { blockReason?: string }
  usageMetadata?: {
    promptTokenCount?: number
    cachedContentTokenCount?: number
    candidatesTokenCount?: number
    thoughtsTokenCount?: number
  }
}

// Finish reasons that mean the model's safety filters stopped it.
const BLOCKED = new Set([
  'SAFETY',
  'PROHIBITED_CONTENT',
  'BLOCKLIST',
  'SPII',
  'RECITATION',
])

// generateContent over fetch. Model turns go back unchanged, since they can
// carry thought signatures the API checks. Untested against the live API
// (no key on this machine).
export class GoogleProvider implements Provider {
  readonly name = 'google' as const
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
    const contents: Content[] = [{ role: 'user', parts: [{ text: question }] }]
    const tools =
      toolbox === null
        ? undefined
        : [
            {
              functionDeclarations: toolbox.tools.map((t) => ({
                name: t.name,
                description: t.description,
                parametersJsonSchema: t.inputSchema,
              })),
            },
          ]
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`
    for (let turn = 0; turn < maxTurns; turn++) {
      const res = await this.fetcher(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': this.apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents,
          ...(tools === undefined ? {} : { tools }),
        }),
      })
      if (!res.ok)
        throw new ProviderError(
          `Google ${String(res.status)}: ${(await res.text()).slice(0, 300)}`,
          res.status,
        )
      const reply = (await res.json()) as GenerateReply
      usage.requests++
      usage.inputTokens += reply.usageMetadata?.promptTokenCount ?? 0
      usage.cachedInputTokens +=
        reply.usageMetadata?.cachedContentTokenCount ?? 0
      usage.outputTokens +=
        (reply.usageMetadata?.candidatesTokenCount ?? 0) +
        (reply.usageMetadata?.thoughtsTokenCount ?? 0)
      const candidate = reply.candidates?.[0]
      const parts = candidate?.content?.parts ?? []
      const calls = parts.flatMap((p) =>
        p.functionCall === undefined ? [] : [p.functionCall],
      )
      const blocked =
        reply.promptFeedback?.blockReason !== undefined ||
        BLOCKED.has(candidate?.finishReason ?? '')
      if (calls.length === 0 || toolbox === null || blocked)
        return {
          text: parts
            .flatMap((p) =>
              p.text !== undefined && !p.thought ? [p.text] : [],
            )
            .join(''),
          refused: blocked,
          stop:
            reply.promptFeedback?.blockReason ??
            candidate?.finishReason ??
            'unknown',
          toolCalls,
          usage,
        } satisfies ProviderAnswer
      contents.push(candidate?.content ?? { role: 'model', parts })
      const responses: Part[] = []
      for (const call of calls) {
        const result = await toolbox.call(call.name, call.args ?? {})
        toolCalls.push({
          name: call.name,
          args: call.args ?? null,
          isError: result.isError,
        })
        responses.push({
          functionResponse: {
            ...(call.id === undefined ? {} : { id: call.id }),
            name: call.name,
            response: result.isError
              ? { error: result.text }
              : { result: result.text },
          },
        })
      }
      contents.push({ role: 'user', parts: responses })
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

import Anthropic from '@anthropic-ai/sdk'
import {
  noUsage,
  ProviderError,
  TURNS_RAN_OUT,
  type AskInput,
  type Provider,
  type ProviderAnswer,
  type ToolCall,
} from './types.ts'

// Plain Messages API with a manual tool loop. No server-side fallback: an
// answer from another model would be scored under this one.
export class AnthropicProvider implements Provider {
  readonly name = 'anthropic' as const
  readonly model: string
  private readonly client: Anthropic

  constructor(model: string, client: Anthropic = new Anthropic()) {
    this.model = model
    this.client = client
  }

  async ask({ system, question, toolbox, maxTurns }: AskInput) {
    const usage = noUsage()
    const toolCalls: ToolCall[] = []
    const messages: Anthropic.MessageParam[] = [
      { role: 'user', content: question },
    ]
    // A breakpoint on the last tool lets every case read the tool list from
    // the cache. The request-level one below ends at the question, so on its
    // own each case would write the list again.
    const tools: Anthropic.Tool[] | undefined = toolbox?.tools.map(
      (t, i, all) => ({
        name: t.name,
        description: t.description,
        input_schema: t.inputSchema as Anthropic.Tool.InputSchema,
        ...(i === all.length - 1
          ? { cache_control: { type: 'ephemeral' as const } }
          : {}),
      }),
    )
    for (let turn = 0; turn < maxTurns; turn++) {
      let response: Anthropic.Message
      try {
        response = await this.client.messages.create({
          model: this.model,
          max_tokens: 16000,
          cache_control: { type: 'ephemeral' },
          system,
          messages,
          ...(tools === undefined ? {} : { tools }),
        })
      } catch (error) {
        if (error instanceof Anthropic.APIError)
          throw new ProviderError(
            error.message,
            typeof error.status === 'number' ? error.status : null,
          )
        throw error
      }
      usage.requests++
      usage.inputTokens +=
        response.usage.input_tokens +
        (response.usage.cache_read_input_tokens ?? 0) +
        (response.usage.cache_creation_input_tokens ?? 0)
      usage.cachedInputTokens += response.usage.cache_read_input_tokens ?? 0
      usage.outputTokens += response.usage.output_tokens
      const text = response.content
        .flatMap((b) => (b.type === 'text' ? [b.text] : []))
        .join('\n')
      if (response.stop_reason !== 'tool_use' || toolbox === null)
        return {
          text,
          refused: response.stop_reason === 'refusal',
          stop: response.stop_reason ?? 'unknown',
          toolCalls,
          usage,
        } satisfies ProviderAnswer
      messages.push({ role: 'assistant', content: response.content })
      const results: Anthropic.ToolResultBlockParam[] = []
      for (const block of response.content) {
        if (block.type !== 'tool_use') continue
        const result = await toolbox.call(block.name, block.input)
        toolCalls.push({
          name: block.name,
          args: block.input,
          isError: result.isError,
        })
        results.push({
          type: 'tool_result',
          tool_use_id: block.id,
          content: result.text,
          ...(result.isError ? { is_error: true } : {}),
        })
      }
      messages.push({ role: 'user', content: results })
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

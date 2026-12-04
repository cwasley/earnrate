import type { BenchCase } from '../cases.ts'
import type { Toolbox } from '../tools.ts'

export type ProviderName = 'anthropic' | 'openai' | 'google' | 'fake'

export type Usage = {
  requests: number
  inputTokens: number // all of them, cached ones included
  cachedInputTokens: number // read from the provider's prompt cache
  outputTokens: number // thinking included
}

export type ToolCall = { name: string; args: unknown; isError: boolean }

export type ProviderAnswer = {
  text: string
  refused: boolean
  stop: string
  toolCalls: ToolCall[]
  usage: Usage
}

export type AskInput = {
  system: string
  question: string
  toolbox: Toolbox | null
  // The most model turns one answer may take, tool calls included.
  maxTurns: number
  // Only the fake provider reads it; real ones see the question alone.
  bench: BenchCase
}

export interface Provider {
  readonly name: ProviderName
  readonly model: string
  ask(input: AskInput): Promise<ProviderAnswer>
}

export const noUsage = (): Usage => ({
  requests: 0,
  inputTokens: 0,
  cachedInputTokens: 0,
  outputTokens: 0,
})

export class ProviderError extends Error {
  readonly status: number | null
  constructor(message: string, status: number | null = null) {
    super(message)
    this.name = 'ProviderError'
    this.status = status
  }
}

// What a tool call's arguments parse to; a model can send broken JSON.
export function parseArgs(text: string): unknown {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}

export const TURNS_RAN_OUT =
  'The model kept calling tools past the turn limit without answering.'

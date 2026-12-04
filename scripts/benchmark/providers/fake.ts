import type { Catalog } from '../../../src/schema/catalog.ts'
import { listedCards } from '../question.ts'
import {
  noUsage,
  type AskInput,
  type Provider,
  type ProviderAnswer,
  type ToolCall,
} from './types.ts'

// A stand-in for tests and dry runs that costs nothing. Alone, it names the
// first card listed. With tools, it does what a careful model would: saves
// the stated wallet to earnrate's scratch wallet, then asks
// best_card_for_purchase and names its pick.
export class FakeProvider implements Provider {
  readonly name = 'fake' as const
  readonly model: string
  private readonly catalog: Catalog

  constructor(catalog: Catalog, model = 'first-card') {
    this.catalog = catalog
    this.model = model
  }

  private cardName(id: string | undefined): string {
    return this.catalog.cards.find((c) => c.id === id)?.name ?? 'none'
  }

  async ask({ toolbox, bench }: AskInput): Promise<ProviderAnswer> {
    const usage = { ...noUsage(), requests: 1 }
    const toolCalls: ToolCall[] = []
    if (toolbox === null)
      return {
        text: `Card: ${this.cardName(listedCards(bench)[0]?.id)}`,
        refused: false,
        stop: 'end_turn',
        toolCalls,
        usage,
      }
    const call = async (name: string, args: Record<string, unknown>) => {
      const result = await toolbox.call(name, args)
      toolCalls.push({ name, args, isError: result.isError })
      if (result.isError) throw new Error(`${name}: ${result.text}`)
      return result
    }
    for (const held of bench.cards)
      await call('add_card', {
        cardId: held.id,
        ...(held.picks === undefined ? {} : { picks: held.picks }),
        ...(held.activated === undefined ? {} : { activated: held.activated }),
        ...(held.spent === undefined ? {} : { capSpent: held.spent }),
      })
    if (bench.memberships?.length)
      await call('set_memberships', { memberships: bench.memberships })
    const answer = await call('best_card_for_purchase', {
      merchant: bench.merchant,
      ...(bench.amount === undefined ? {} : { amount: bench.amount }),
      ...(bench.channel === undefined ? {} : { channel: bench.channel }),
      ...(bench.country === undefined ? {} : { country: bench.country }),
      ...(bench.payment === undefined ? {} : { payment: bench.payment }),
      ...(bench.date === undefined ? {} : { date: bench.date }),
      ...(bench.valuation === undefined ? {} : { valuation: bench.valuation }),
    })
    const decision = (
      answer.structured as { decision?: { cardId?: string } | null } | null
    )?.decision
    return {
      text: `${answer.text}\n\nCard: ${this.cardName(decision?.cardId)}`,
      refused: false,
      stop: 'end_turn',
      toolCalls,
      usage,
    }
  }
}

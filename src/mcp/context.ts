import { walletProblems } from '../data/integrity.ts'
import type { SetupResult } from '../data/store.ts'
import { checklist, type ChecklistItem } from '../engine/checklist.ts'
import { membershipsFor, type SetupNote } from '../engine/setup.ts'
import {
  effectiveMemberships,
  membershipName,
  membershipsThatCount,
  rowMembership,
} from '../engine/memberships.ts'
import { EMPTY_WALLET, walletFromCards } from '../engine/transient.ts'
import type { Channel, MerchantResolution } from '../engine/types.ts'
import {
  capitalize,
  listed,
  pointValuesText,
  SAVED_HISTORY_USED,
} from '../engine/text.ts'
import { cardValuation, currencyValuation } from '../engine/valuation.ts'
import { isValuationProfile, savedValueIds } from '../engine/profiles.ts'
import { cardText } from '../format/card-text.ts'
import { formatNotes } from '../format/cards.ts'
import { resolvePlace, withCallerCategory } from '../merchants/resolve.ts'
import type { Wallet, WalletCard } from '../schema/wallet.ts'
import { defined, type NamedCard } from './inputs.ts'
import type { ServerDeps } from './server.ts'

export const fail = (text: string) => ({
  content: [{ type: 'text' as const, text }],
  isError: true,
})

export const ALL_CARDS_NOTE =
  'No cards are saved or named, so this covers every card earnrate knows. To rank only your own cards, name them; saving them is optional.'

export type Context = ReturnType<typeof makeContext>

type Given = {
  memberships?: string[] | undefined
  valuation?: string | undefined
}
type Leaned = { currencies: readonly string[]; memberships: readonly string[] }

// To-do items a card change's setup notes already say.
// News about the card's terms isn't something left to do for it.
const LEFT_OUT: ChecklistItem['kind'][] = [
  'pick',
  'activate',
  'rotation',
  'change',
]

// What every tool shares: the saved wallet, merchant resolution, and which
// cards an answer is about.
export function makeContext(deps: ServerDeps) {
  const { catalog } = deps
  const theWallet =
    deps.savedWallets === 'file'
      ? `the wallet at ${deps.store.where}`
      : 'the saved wallet'
  // Which wallet this server keeps, for replies and tool descriptions. The
  // local extension and the hosted connector can both be connected at once,
  // each with its own wallet, and their tools are otherwise identical.
  const walletName =
    deps.savedWallets === 'file'
      ? `the wallet file on this computer (${deps.store.where})`
      : 'your hosted earnrate wallet'
  const walletUse =
    deps.savedWallets === 'file'
      ? "It uses the wallet file on this computer, not the hosted earnrate connector's wallet."
      : "It uses the user's hosted earnrate wallet, not a wallet file on their computer."
  const startHint =
    'Answers cover every card, or the cards the user names. If the user wants their cards remembered, find each with search_cards and save it with add_card.'
  const noCards =
    deps.savedWallets === 'file'
      ? `The wallet at ${deps.store.where} has no cards yet. ${startHint}`
      : `The user's saved wallet has no cards yet. ${startHint}`
  const noWallet =
    deps.savedWallets === 'file'
      ? `There's no saved wallet yet (${deps.store.where}). Answers don't need one: they cover every card, or the cards the user names. If the user wants their cards remembered, find each with search_cards and save it with add_card.`
      : noCards

  // Read on every call, so edits to the wallet apply without a restart.
  async function wallet(): Promise<Wallet | string> {
    let loaded: Wallet
    try {
      const found = await deps.store.load()
      if (found === null) return noWallet
      loaded = found
    } catch (e) {
      return `Couldn't read ${theWallet}: ${e instanceof Error ? e.message : String(e)}`
    }
    const problems = walletProblems(loaded, catalog)
    return problems.length > 0
      ? `${capitalize(theWallet)} has problems:\n${problems.map((p) => `- ${p}`).join('\n')}`
      : loaded
  }

  // No saved wallet, or one with no cards, is the normal state, not a
  // failure: it reads as an empty one, with a note on how to add cards.
  async function readableWallet(): Promise<
    { wallet: Wallet; start: string | null } | string
  > {
    const w = await wallet()
    if (typeof w !== 'string')
      return { wallet: w, start: w.cards.length === 0 ? noCards : null }
    return w === noWallet ? { wallet: EMPTY_WALLET, start: w } : w
  }

  // The caller's category is free and comes before the paid Claude fallback;
  // neither ever overrides a merchant earnrate already knows.
  async function resolve(
    merchant: string,
    channel: Channel | null,
    category: string | null,
  ): Promise<{ merchant: MerchantResolution; notices: string[] }> {
    const known = resolvePlace(catalog, merchant, channel)
    const resolved =
      known.source !== 'none' || category !== null || !deps.llm
        ? {
            merchant: withCallerCategory(known, category, catalog),
            notices: [],
          }
        : await deps.llm.resolve(catalog, merchant, channel)
    const source = resolved.merchant.source
    if (
      deps.missed &&
      (source === 'none' || source === 'caller' || source === 'llm')
    )
      await deps.missed.note(
        merchant,
        source === 'none' ? null : resolved.merchant.category,
        deps.today(),
      )
    return resolved
  }

  // Cards named in the conversation come first, then the saved wallet; with
  // neither (null), answers cover every card earnrate knows.
  // Saved point values, memberships, skipped banks and card history apply to
  // every answer, not just ones from saved cards. A wallet that can't be read
  // has none.
  async function saved(): Promise<
    Pick<
      Wallet,
      'valuations' | 'memberships' | 'skipped_issuers' | 'past_cards'
    > & {
      heldCards: WalletCard[]
    }
  > {
    try {
      const wallet = await deps.store.load()
      return {
        valuations: wallet?.valuations ?? {},
        // A saved card's own membership counts: its holder has it.
        memberships: effectiveMemberships(
          catalog,
          wallet?.memberships ?? [],
          wallet?.cards.map((c) => c.id) ?? [],
        ),
        ...(wallet?.skipped_issuers
          ? { skipped_issuers: wallet.skipped_issuers }
          : {}),
        ...(wallet?.past_cards && wallet.past_cards.length > 0
          ? { past_cards: wallet.past_cards }
          : {}),
        heldCards: wallet?.cards ?? [],
      }
    } catch {
      return { valuations: {}, memberships: [], heldCards: [] }
    }
  }

  async function cardsFor(
    cards: NamedCard[] | undefined,
    memberships: string[] | undefined,
  ): Promise<Wallet | null | string> {
    if (cards && cards.length > 0) {
      const named = walletFromCards(
        catalog,
        {
          cards: cards.map(({ cardId, ...rest }) => ({
            id: cardId,
            ...defined(rest),
          })),
          memberships: memberships ?? (await saved()).memberships,
        },
        deps.today(),
      )
      if (typeof named === 'string') return named
      const { valuations, skipped_issuers, past_cards } = await saved()
      return {
        ...named,
        valuations,
        ...(skipped_issuers ? { skipped_issuers } : {}),
        ...(past_cards ? { past_cards } : {}),
      }
    }
    const read = await readableWallet()
    if (typeof read === 'string') return read
    return read.start === null ? read.wallet : null
  }

  // A card change reports what that card still needs, and what's on the
  // to-do list for it that setting it up doesn't cover; other changes don't.
  function changed(
    result: SetupResult,
    message: string,
    {
      notes = true,
      cardId,
      more = [],
    }: { notes?: boolean; cardId?: string; more?: SetupNote[] } = {},
  ) {
    if (!result.ok) return fail(result.error)
    const setup = [...more, ...result.notes]
    const todo =
      notes && cardId !== undefined
        ? checklist(
            catalog,
            result.wallet,
            deps.today(),
            undefined,
            cardText(catalog).shortName,
          )
            .filter((i) => i.cardId === cardId && !LEFT_OUT.includes(i.kind))
            .map((i) => i.text)
        : []
    const output = {
      message,
      created: result.created,
      cardIds: result.wallet.cards.map((c) => c.id),
      memberships: result.wallet.memberships,
      notes: setup,
    }
    const text = [
      message,
      output.cardIds.length > 0
        ? `Saved in ${walletName}, which has ${String(output.cardIds.length)} ${output.cardIds.length === 1 ? 'card' : 'cards'}.`
        : `Saved in ${walletName}, which has no cards now; answers cover every card.`,
      ...(notes ? [formatNotes(setup, todo)] : []),
    ]
      .filter((line) => line !== '')
      .join('\n')
    return {
      content: [{ type: 'text' as const, text }],
      structuredContent: output,
    }
  }

  const cardName = (id: string) =>
    catalog.cards.find((c) => c.id === id)?.name ?? id

  // The saved point values an answer counts (unless the call gave its own),
  // marked as saved where the answer gives its point values; and for cards
  // named in the conversation, the saved memberships, which its first line
  // states so the rest of the answer leaves them out.
  async function savedStated(
    named: unknown[] | undefined,
    given: Given,
  ): Promise<{ values: string[]; memberships: string[] }> {
    const { valuations, memberships } = await saved()
    const profile =
      given.valuation !== undefined && isValuationProfile(given.valuation)
        ? given.valuation
        : null
    return {
      values: savedValueIds(valuations, profile).filter((id) =>
        catalog.currencies.some((c) => c.id === id),
      ),
      memberships:
        named === undefined ||
        named.length === 0 ||
        given.memberships !== undefined
          ? []
          : memberships,
    }
  }

  // The first line of an answer from the user's own cards: which ones, and
  // for cards named in the conversation, the saved memberships its rows need.
  async function fromCards(
    named: unknown[] | undefined,
    given: Given,
    leaned: Leaned,
    { history = false } = {},
  ): Promise<string> {
    if (named === undefined || named.length === 0)
      return `From ${walletName}.\n`
    const stated = await savedStated(named, given)
    const members = membershipsThatCount(
      catalog,
      stated.memberships,
      leaned.memberships,
    ).map((m) => membershipName(catalog, m))
    const past = history && ((await saved()).past_cards ?? []).length > 0
    return `For the cards named in this conversation.${members.length === 0 ? '' : ` Using your saved memberships (${listed(members)}).`}${past ? ` ${SAVED_HISTORY_USED}` : ''}\n`
  }

  // The first line of an answer from every card, when settings saved in the
  // wallet shaped it: which ones, and where they came from. Settings the call
  // gave in their place don't count.
  async function savedSettingsLine(
    given: Given & { skippedIssuers?: unknown },
    { history = false, skipped = false } = {},
  ): Promise<string> {
    const s = await saved()
    const used = [
      ...(history && (s.past_cards ?? []).length > 0 ? ['card history'] : []),
      ...(given.memberships === undefined && s.memberships.length > 0
        ? ['memberships']
        : []),
      ...(skipped &&
      given.skippedIssuers === undefined &&
      (s.skipped_issuers ?? []).length > 0
        ? ['banks to leave out']
        : []),
      ...(given.valuation === undefined &&
      savedValueIds(s.valuations).some((id) =>
        catalog.currencies.some((c) => c.id === id),
      )
        ? ['point values']
        : []),
    ]
    return used.length === 0
      ? ''
      : `From ${walletName}: your ${listed(used)}.\n`
  }

  // For an answer that gives no point values of its own (welcome offers,
  // cards to add, simulations), the saved ones it counted, as its last line:
  // the currencies of the cards it shows.
  async function countedValuesLine(
    given: Given,
    leaned: Leaned,
  ): Promise<string> {
    const { values } = await savedStated(undefined, given)
    const used = values.filter((id) => leaned.currencies.includes(id))
    if (used.length === 0) return ''
    const { valuations } = await saved()
    const text = pointValuesText(
      catalog,
      used.map((id) => ({
        currency: id,
        centsPerUnit: currencyValuation(catalog, { valuations }, id)
          .centsPerUnit,
      })),
      used,
    )
    return text === null ? '' : `\n${text}\n`
  }

  // What an answer leaned on: the currencies of the cards it shows (after
  // pooling) and the memberships the cards need: with `rows`, only those
  // the shown rows' rates need.
  function leanedOn(
    wallet: Wallet,
    cardIds: readonly string[],
    rows?: readonly { cardId: string | null; matchedRule: string | null }[],
  ): Leaned {
    const cards = catalog.cards.filter((c) => cardIds.includes(c.id))
    return {
      currencies: cards.map((c) => cardValuation(catalog, wallet, c).currency),
      memberships: [
        ...(rows === undefined ? cards.flatMap((c) => membershipsFor(c)) : []),
        ...(rows ?? []).flatMap((r) => {
          const m = rowMembership(catalog, r.cardId, r.matchedRule)
          return m === null ? [] : [m]
        }),
      ],
    }
  }

  return {
    walletName,
    fromCards,
    savedSettingsLine,
    countedValuesLine,
    savedStated,
    leanedOn,
    walletUse,
    wallet,
    readableWallet,
    resolve,
    cardsFor,
    saved,
    changed,
    cardName,
  }
}

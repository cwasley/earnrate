import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { DAY_ONE_OFFER } from '../ios/engine/day-one.ts'
import { cardPage, dayOneInvitation, useCatalog } from '../ios/engine/entry.ts'

const catalog = await loadCatalog()
beforeAll(() => {
  useCatalog(catalog)
})

const swift = (file: string) =>
  readFileSync(
    new URL(`../ios/earnrate/earnrate/${file}`, import.meta.url),
    'utf8',
  )
const wallet = { version: 1, cards: [{ id: 'amex-gold' }] }

describe('Day one from the card page', () => {
  test('a held card opens its setup, any other card a preview', () => {
    expect(cardPage({ id: 'amex-gold', wallet }).dayOne).toBe('Day one')
    expect(cardPage({ id: 'chase-sapphire-preferred', wallet }).dayOne).toBe(
      'Day one preview',
    )
    const page = swift('CardPageView.swift')
    expect(page).toContain('Route.dayOne(id, preview: false)')
    expect(page).toContain('Route.dayOne(id, preview: true)')
    expect(swift('EarnrateApp.swift')).toContain(
      'case .dayOne(let id, let preview): DayOneView(id: id, preview: preview)',
    )
  })

  test('a card with no credits and no offer has no Day one row', () => {
    const bare = catalog.cards.find(
      (c) =>
        c.credits.length === 0 &&
        c.welcome_offer === undefined &&
        c.id !== 'amex-gold',
    )
    if (!bare) return
    expect(cardPage({ id: bare.id, wallet }).dayOne).toBeNull()
  })
})

describe('the Day one screens', () => {
  test('each credit tile reads as one element with the engine’s words', () => {
    const view = swift('DayOneView.swift')
    expect(view).toContain('.accessibilityLabel(credit.spoken)')
    expect(view).toContain('.accessibilityFocused($focused, equals: credit.id)')
  })

  test('a preview never shows an answer to save', () => {
    const sheet = swift('DayOneCreditView.swift')
    const answers = sheet.indexOf('if !preview {')
    expect(answers).toBeGreaterThan(-1)
    expect(sheet.indexOf('save("use")')).toBeGreaterThan(answers)
    expect(sheet.indexOf('save("skip")')).toBeGreaterThan(answers)
  })

  test('a save sends the answer the screen showed, so a stale one is refused', () => {
    expect(swift('DayOneView.swift')).toContain('was: credit.answer')
    expect(swift('AppModel.swift')).toContain(
      '"was": was?.rawValue ?? NSNull()',
    )
  })
})

describe('the welcome bonus screens', () => {
  test('the bonus row and the debug route reach the same offer; My offer in settings opens its editor', () => {
    expect(swift('DayOneView.swift')).toContain(
      'RowLink(value: .dayOneOffer(id, preview: preview))',
    )
    const settings = swift('CardSettingsView.swift')
    expect(settings).not.toContain('.dayOneOffer(id, preview: false))')
    expect(settings).toContain('model.dayOneOffer(id, preview: false).editor')
    expect(settings).toContain('DayOneOfferView(id: id, start: item.editor)')
    expect(swift('EarnrateApp.swift')).toContain(
      'case .dayOneOffer(let id, let preview): DayOneBonusView(id: id, preview: preview)',
    )
  })

  test('Confirm and Enter open one editor, which saves once and asks before moving the deadline', () => {
    const bonus = swift('DayOneBonusView.swift')
    expect(bonus.match(/Button \{ editing = editor \}/g)).toHaveLength(2)
    const editor = swift('DayOneOfferView.swift')
    expect(editor.match(/model\.dayOneOfferSave\(/g)).toHaveLength(1)
    expect(editor).toContain('if refused.confirm')
    expect(editor).toContain('save(moveDeadline: true)')
    expect(editor).toContain('savedBonus: start.savedBonus')
  })

  test('the empty reward field shows a zero prompt and keeps its row tap target', () => {
    const editor = swift('DayOneOfferView.swift')
    expect(editor).toContain(
      'text: $rewardText, prompt: Text("0").foregroundStyle(Color.inkSecondary.opacity(0.75))',
    )
    expect(editor).toContain('start.draft.reward.map { Self.plain($0) } ?? ""')
    expect(editor).toContain('.frame(minHeight: 44)')
    expect(editor).toContain('.frame(minWidth: 120, alignment: .trailing)')
    expect(editor).toContain('.onTapGesture { rewardFocused = true }')
  })

  test("spending the editor can't read is refused, not saved as its last figure", () => {
    const editor = swift('DayOneOfferView.swift')
    expect(editor).toContain('unreadable: $spendUnreadable')
    expect(editor).toContain('unreadable: $spentUnreadable')
    expect(editor).toContain('if spendUnreadable { submit.spend = nil }')
    expect(editor).toContain(
      `if spentUnreadable { return fail("${DAY_ONE_OFFER.badSpent}") }`,
    )
  })

  test("a refusal goes once what it's about changes, and one from Save's own spend-by day stays", () => {
    const editor = swift('DayOneOfferView.swift')
    expect(editor).toContain(
      '.onChange(of: entered) { if failure?.entered != entered { failure = nil } }',
    )
    expect(editor).toContain(
      'Entered(draft: draft, spendUnreadable: spendUnreadable, spentUnreadable: spentUnreadable)',
    )
    expect(editor).toContain(
      'failure = Failure(error: error, entered: entered)',
    )
  })

  test("a spend-by day worked out for an earlier opening day isn't taken", () => {
    const editor = swift('DayOneOfferView.swift')
    expect(editor.match(/, for: asked\)/g)).toHaveLength(2)
    expect(editor).toContain(
      'guard draft.opened == asked.opened else { return false }',
    )
    const save = editor.slice(editor.indexOf('private func save('))
    expect(save).toContain('for: asked) else { return }')
  })

  test('spending typed while Save waits for a spend-by day is read after the wait', () => {
    const editor = swift('DayOneOfferView.swift')
    const save = editor.slice(editor.indexOf('private func save('))
    const wait = save.indexOf('try await model.dayOneOffer(')
    expect(wait).toBeGreaterThan(0)
    expect(save.indexOf('if spentUnreadable {')).toBeGreaterThan(wait)
    expect(save.indexOf('if spendUnreadable {')).toBeGreaterThan(wait)
  })

  test('working the editor out again never writes', () => {
    const editor = swift('DayOneOfferView.swift')
    const rework = editor.slice(editor.indexOf('private func rework()'))
    expect(rework.slice(0, rework.indexOf('\n    }\n'))).not.toContain(
      'dayOneOfferSave',
    )
  })
})

describe('the invitation after adding cards', () => {
  const today = '2026-12-17'
  const two = {
    version: 1,
    cards: [
      { id: 'amex-gold', added: today },
      { id: 'citi-double-cash', added: today },
    ],
  }

  test('one card says what it holds and what to review', () => {
    expect(
      dayOneInvitation({ wallet: two, ids: ['amex-gold'], today }),
    ).toMatchObject({
      title: 'Amex Gold added',
      setUp: 'Set it up',
      cards: [
        {
          card: { id: 'amex-gold' },
          headline: 'Up to $424 a year in credits',
          line: 'Review 4 credits and your welcome bonus.',
        },
      ],
    })
  })

  test('several cards each keep their own figure, never a sum', () => {
    const invite = dayOneInvitation({
      wallet: {
        version: 1,
        cards: [...two.cards, { id: 'amex-platinum', added: today }],
      },
      ids: ['amex-gold', 'amex-platinum'],
      today,
    })
    expect(invite?.title).toBe('2 to set up')
    expect(invite?.cards.map((c) => c.card.id)).toEqual([
      'amex-gold',
      'amex-platinum',
    ])
  })

  test('the title counts only the added cards that have setup steps', () => {
    const ids = ['amex-gold', 'chase-freedom-unlimited', 'citi-custom-cash']
    const invite = dayOneInvitation({
      wallet: { cards: ids.map((id) => ({ id, added: today })) },
      ids,
      today,
    })
    expect(invite?.title).toBe('2 to set up')
    expect(invite?.cards).toHaveLength(2)
  })

  test('one of three added cards needs setup', () => {
    const ids = ['amex-gold', 'apple-card', 'citi-custom-cash']
    const invite = dayOneInvitation({
      wallet: { cards: ids.map((id) => ({ id, added: today })) },
      ids,
      today,
    })
    expect(invite?.title).toBe('1 to set up')
    expect(invite?.cards.map((c) => c.card.id)).toEqual(['amex-gold'])
  })

  test('nothing to set up, nothing held or nothing added offers nothing', () => {
    const answered = {
      version: 1,
      cards: [
        {
          id: 'amex-gold',
          added: today,
          enrolled: ['uber-cash', 'dining', 'resy', 'dunkin'],
          bonus: { opened: today, spent: 0 },
        },
      ],
    }
    expect(
      dayOneInvitation({ wallet: answered, ids: ['amex-gold'], today }),
    ).toBeNull()
    expect(
      dayOneInvitation({ wallet: two, ids: ['amex-platinum'], today }),
    ).toBeNull()
    expect(dayOneInvitation({ wallet: two, ids: [], today })).toBeNull()
  })

  test('only Done offers it, after the picker closes, and Day one replaces the credits step', () => {
    const flow = swift('AddCardsFlow.swift')
    expect(flow).toContain('done(invite: false)')
    expect(flow).toContain('model.dayOneInvitation(')
    expect(swift('EarnrateApp.swift')).toContain('DayOneInvitationSheet(')
  })
})

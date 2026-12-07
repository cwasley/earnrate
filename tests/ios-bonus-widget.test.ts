import { beforeAll, describe, expect, test } from 'vitest'
import { loadCatalog } from '../src/data/load.ts'
import { bonusWidget, useCatalog } from '../ios/engine/entry.ts'

const today = '2026-11-19'

const onPace = {
  id: 'chase-sapphire-preferred',
  bonus: { opened: '2026-10-01', spent: 2500, spend: 4000, by: '2027-01-01' },
}
const behind = {
  id: 'amex-gold',
  bonus: { opened: '2026-10-01', spent: 500, spend: 3000, by: '2026-12-31' },
}
const met = {
  id: 'citi-double-cash',
  bonus: {
    opened: '2026-09-01',
    spent: 1500,
    spend: 1500,
    by: '2026-12-01',
    met: '2026-11',
  },
}

beforeAll(async () => {
  useCatalog(await loadCatalog())
})

describe('the welcome-bonus widget', () => {
  test('shows each tracked bonus, the soonest deadline first, with its pace', () => {
    const widget = bonusWidget({ wallet: { cards: [onPace, behind] }, today })
    expect(widget.title).toBe('Welcome bonus')
    const first = widget.days[0]
    expect(first?.day).toBe(today)
    expect(first?.bonuses.map((b) => b.cardId)).toEqual([
      'amex-gold',
      'chase-sapphire-preferred',
    ])
    expect(first?.bonuses[0]).toMatchObject({
      name: 'Amex Gold',
      progress: '$500 of $3,000',
      figure: '$500',
      of: 'of $3,000',
      days: '42 days left',
      pace: { verdict: 'Behind pace', behind: true },
      posts: null,
    })
    expect(first?.bonuses[0]?.fraction).toBeCloseTo(1 / 6)
    expect(first?.bonuses[0]?.art.color).toMatch(/^#/)
    expect(first?.bonuses[1]).toMatchObject({
      name: 'Sapphire Preferred',
      fullName: 'Chase Sapphire Preferred',
      progress: '$2,500 of $4,000',
      fraction: 0.625,
      days: '43 days left',
      pace: { verdict: 'On pace', behind: false },
    })
    expect(first?.bonuses[1]?.pace?.short).toMatch(
      /^About \$[\d,]+ a month, on pace$/,
    )
  })

  test('says nothing about pace before any spending', () => {
    const fresh = {
      id: 'amex-gold',
      bonus: { opened: '2026-11-13', spent: 0, spend: 3000, by: '2027-02-13' },
    }
    const pace = bonusWidget({ wallet: { cards: [fresh] }, today }).days[0]
      ?.bonuses[0]?.pace
    expect(pace?.behind).toBe(false)
    expect(pace?.short).toMatch(/^About \$[\d,]+ a month$/)
    expect(pace?.verdict).toBe(pace?.short)
  })

  test('works out each morning ahead, counting the days down', () => {
    const { days } = bonusWidget({ wallet: { cards: [behind] }, today })
    expect(days).toHaveLength(31)
    expect(days[1]?.day).toBe('2026-11-20')
    expect(days[1]?.bonuses[0]?.days).toBe('41 days left')
    const end = bonusWidget({
      wallet: { cards: [behind] },
      today: '2026-12-30',
    })
    expect(end.days[0]?.bonuses[0]?.days).toBe('1 day left')
    expect(end.days[1]?.bonuses[0]?.days).toBe('Last day')
    expect(end.days[2]?.bonuses).toEqual([])
  })

  test('a met bonus says so, after the open ones, until it posts', () => {
    const wallet = { cards: [met, onPace] }
    const shown = bonusWidget({ wallet, today }).days[0]?.bonuses
    expect(shown?.map((b) => b.cardId)).toEqual([
      'chase-sapphire-preferred',
      'citi-double-cash',
    ])
    expect(shown?.[1]).toMatchObject({
      progress: 'Spend met',
      figure: 'Spend met',
      of: null,
      fraction: 1,
      days: null,
      pace: null,
      posts: 'Bonus posts Nov 2026 or later',
    })
    const later = bonusWidget({ wallet: { cards: [met] }, today: '2027-01-31' })
    expect(later.days[0]?.bonuses).toHaveLength(1)
    expect(later.days[1]?.bonuses).toEqual([])
    const posted = bonusWidget({
      wallet: { cards: [{ ...met, bonus_received: '2026-12' }] },
      today,
    })
    expect(posted.days).toEqual([])
  })

  test('with no bonus tracked, nothing but a line pointing into the app', () => {
    for (const wallet of [
      null,
      { cards: [{ id: 'amex-gold' }] },
      { cards: [{ ...behind, bonus: { ...behind.bonus, by: '2026-11-01' } }] },
    ]) {
      const widget = bonusWidget({ wallet, today })
      expect(widget.days).toEqual([])
      expect(widget.empty).toEqual({
        text: 'Track a welcome bonus in earnrate',
        short: 'No bonus tracked',
      })
    }
  })
})

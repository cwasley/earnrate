// The welcome-bonus widget's days, worked out ahead so the widget never runs
// the engine: each tracked bonus as it will stand on each of the next 31
// mornings if nothing more is recorded, as the reminders say a pace.
// Node-free, like the rest of the iPhone engine.
import {
  bonusStatus,
  firstPurchaseBonus,
  type BonusStatus,
} from '../../src/engine/bonus.ts'
import { bonusPace } from '../../src/engine/held-text.ts'
import { addDays } from '../../src/engine/periods.ts'
import { capitalize, shortMonth, wholeDollars } from '../../src/engine/text.ts'
import type { Catalog } from '../../src/schema/catalog.ts'
import type { Wallet } from '../../src/schema/wallet.ts'

export type BonusWidgetRow<Art> = {
  cardId: string
  name: string // "Sapphire Preferred"
  fullName: string // for VoiceOver
  art: Art
  progress: string // "$1,800 of $4,000", "Spend met"
  // The same in two sizes: "$1,800" over "of $4,000".
  figure: string
  of: string | null
  fraction: number | null // of the spend, 0 to 1; null when it isn't known
  days: string | null // "41 days left"
  // The to-do's pace: "About $770 a month, on pace", and its last words.
  pace: { short: string; verdict: string; behind: boolean } | null
  posts: string | null // "Bonus posts Nov 2026 or later"
}

export type BonusWidgetDay<Art> = {
  day: string // YYYY-MM-DD
  bonuses: BonusWidgetRow<Art>[]
}

export const BONUS_WIDGET_DAYS = 31

// A met bonus stays up through the second month after the one its spend
// was reached in, unless the bonus is marked posted sooner.
const MET_MONTHS_SHOWN = 2

const daysText = (n: number) =>
  n === 0 ? 'Last day' : n === 1 ? '1 day left' : `${String(n)} days left`

const monthsAfter = (month: string, n: number) => {
  const [y = 0, m = 1] = month.split('-').map(Number)
  const total = y * 12 + (m - 1) + n
  return `${String(Math.floor(total / 12))}-${String((total % 12) + 1).padStart(2, '0')}`
}

function shown(
  status: BonusStatus,
  met: string | undefined,
  day: string,
): boolean {
  if (status.state === 'expired') return false
  if (status.state !== 'met') return true
  if (met !== undefined)
    return day.slice(0, 7) <= monthsAfter(met, MET_MONTHS_SHOWN)
  return status.deadline === null || day <= status.deadline
}

function row<Art>(
  status: BonusStatus,
  met: string | undefined,
  day: string,
  look: { name: string; fullName: string; art: Art },
): BonusWidgetRow<Art> {
  const pace = bonusPace(status, day)
  const done = status.state === 'met'
  const firstPurchase = firstPurchaseBonus(status)
  const figure = firstPurchase
    ? done
      ? 'Purchase recorded'
      : 'Purchase pending'
    : done
      ? 'Spend met'
      : wholeDollars(status.spent)
  const of =
    done || firstPurchase
      ? null
      : status.spend === null
        ? 'spent'
        : `of ${wholeDollars(status.spend)}`
  return {
    cardId: status.cardId,
    ...look,
    progress: of === null ? figure : `${figure} ${of}`,
    figure,
    of,
    fraction: done
      ? 1
      : status.spend === null || status.spend === 0
        ? null
        : Math.min(1, status.spent / status.spend),
    days:
      status.state === 'open' && status.daysLeft !== null
        ? daysText(status.daysLeft)
        : null,
    pace: pace && {
      short: pace.short,
      verdict: capitalize(pace.short.split(', ').at(-1) ?? pace.short),
      behind: pace.behind,
    },
    posts:
      done && met !== undefined
        ? `Bonus posts ${shortMonth(met)} or later`
        : null,
  }
}

// Open bonuses by deadline, soonest first (one with no deadline after
// those), then met ones, the latest met first.
function order(a: BonusStatus, b: BonusStatus): number {
  const doneA = a.state === 'met'
  const doneB = b.state === 'met'
  if (doneA !== doneB) return doneA ? 1 : -1
  return (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999')
}

export function bonusWidgetDays<Art>(
  catalog: Catalog,
  wallet: Wallet | null,
  today: string,
  look: (cardId: string) => { name: string; fullName: string; art: Art },
): BonusWidgetDay<Art>[] {
  const held = (wallet?.cards ?? []).filter(
    (h) => h.bonus !== undefined && h.bonus_received === undefined,
  )
  if (wallet === null || held.length === 0) return []
  const days: BonusWidgetDay<Art>[] = []
  for (let i = 0; i < BONUS_WIDGET_DAYS; i++) {
    const day = addDays(today, i)
    const statuses = held
      .map((h) => ({ h, status: bonusStatus(catalog, wallet, h, day) }))
      .filter(
        (x): x is { h: typeof x.h; status: BonusStatus } =>
          x.status !== null && shown(x.status, x.h.bonus?.met, day),
      )
      .sort((a, b) => order(a.status, b.status))
    days.push({
      day,
      bonuses: statuses.map(({ h, status }) =>
        row(status, h.bonus?.met, day, look(h.id)),
      ),
    })
  }
  return days.some((d) => d.bonuses.length > 0) ? days : []
}

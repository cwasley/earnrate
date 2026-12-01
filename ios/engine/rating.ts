import { addDays } from '../../src/engine/periods.ts'

// When the app may hand iOS its rating prompt, which iOS may still not show
// and caps at three a year. Kept only on the phone: nothing is sent.
export const RATING_GATE = {
  daysSinceFirstOpened: 7,
  daysOpened: 4,
  daysBetweenAsks: 120,
}

export type RatingState = {
  firstOpened: string | null // the day the app was first opened
  daysOpened: number // different days it's been opened on
  lastAsked: string | null
}

export function ratingDue(state: RatingState, today: string): boolean {
  const gate = RATING_GATE
  if (state.firstOpened === null) return false
  return (
    addDays(state.firstOpened, gate.daysSinceFirstOpened) <= today &&
    state.daysOpened >= gate.daysOpened &&
    (state.lastAsked === null ||
      addDays(state.lastAsked, gate.daysBetweenAsks) <= today)
  )
}

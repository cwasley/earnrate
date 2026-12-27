import { useEffect, useState } from 'preact/hooks'
import { localToday } from '../../src/engine/periods.ts'

// The day the page's answers are for. A tab left open past midnight, or
// brought back days later, moves to the new day by itself.
const listeners = new Set<() => void>()
let shown = localToday()
let timer: ReturnType<typeof setTimeout> | undefined

// Whether the day had turned since the page last drew: what's tapped then was
// drawn for another day.
export function dayTurned(): boolean {
  const now = localToday()
  if (now === shown) return false
  shown = now
  for (const fn of listeners) fn()
  return true
}

function wait() {
  clearTimeout(timer)
  const now = new Date()
  const midnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
  )
  timer = setTimeout(
    () => {
      dayTurned()
      wait()
    },
    midnight.getTime() - now.getTime() + 50,
  )
}

// A phone stops a hidden page's timers, so coming back into view checks too.
const seen = () => {
  if (document.visibilityState !== 'visible') return
  dayTurned()
  wait()
}

export function useToday(): string {
  const [today, setToday] = useState(localToday)
  useEffect(() => {
    const turn = () => {
      setToday(localToday())
    }
    if (listeners.size === 0) {
      dayTurned()
      wait()
      document.addEventListener('visibilitychange', seen)
      addEventListener('pageshow', seen)
      addEventListener('focus', seen)
    }
    listeners.add(turn)
    turn()
    return () => {
      listeners.delete(turn)
      if (listeners.size > 0) return
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', seen)
      removeEventListener('pageshow', seen)
      removeEventListener('focus', seen)
    }
  }, [])
  return today
}

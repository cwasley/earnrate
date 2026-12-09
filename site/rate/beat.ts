// Beat my score: /rate#88 shows the score a friend sent. The number lives
// only in the fragment, which browsers never send, and nothing here sends
// or stores it.

// A whole number from 0 to 100 and nothing else, or null: a report link
// (#w=…), #101, #-1, #08 and #abc all give null.
export function beatOf(fragment: string): number | null {
  const m = /^#?(0|[1-9]\d?|100)$/.exec(fragment)
  return m ? Number(m[1]) : null
}

export const beatLink = (score: number) =>
  `https://earnrate.dev/rate#${String(score)}`

export const scoreToBeatText = (score: number) =>
  `Score to beat: ${String(score)}`

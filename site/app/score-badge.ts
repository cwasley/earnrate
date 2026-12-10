export const RANKS = ['1x', '2x', '3x', '4x', '5x', '10x'] as const
export type Rank = (typeof RANKS)[number]

// SCORE_RANKS in src/engine/wallet-score.ts, copied so the site Worker can
// check a rank without bundling the engine; tests/site-report-score.test.ts
// holds the two equal.
export const RANK_FROM: Record<Rank, number> = {
  '1x': 0,
  '2x': 50,
  '3x': 70,
  '4x': 80,
  '5x': 90,
  '10x': 97,
}

export const rankOfScore = (score: number): Rank =>
  RANKS.findLast((r) => score >= RANK_FROM[r]) ?? '1x'

// app.css colors .score-badge by data-rank with these same values
// (tests/score-badge.test.ts holds them together).
export const RANK_COLORS: Record<
  Rank,
  { bg: string; bg2: string; ink: string }
> = {
  '1x': { bg: '#fbf3ed', bg2: '#f1e2d4', ink: '#7f4119' },
  '2x': { bg: '#f1bd94', bg2: '#e6a574', ink: '#4a2410' },
  '3x': { bg: '#a86127', bg2: '#9f561b', ink: '#fff8f1' },
  '4x': { bg: '#7f4119', bg2: '#63300f', ink: '#fde9d9' },
  '5x': { bg: '#2e1b11', bg2: '#1c0f08', ink: '#f1bd94' },
  '10x': { bg: '#0b0b0c', bg2: '#000000', ink: '#ffffff' },
}

export const FOIL = [
  '#f1bd94',
  '#fff3e6',
  '#e08a45',
  '#ffd9b8',
  '#c9742f',
  '#f1bd94',
]

export const rankLabel = (rank: Rank) => `earnrate rank ${rank}`

export const rankNumber = (rank: Rank) => rank.slice(0, -1)

// How many of the six dots are lit: the rank's place in the ladder.
export const litDots = (rank: Rank) => RANKS.indexOf(rank) + 1

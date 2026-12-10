import {
  litDots,
  rankLabel,
  rankNumber,
  RANKS,
  type Rank,
} from './score-badge.ts'

export { RANK_COLORS, RANKS, type Rank } from './score-badge.ts'

export type ScoreBadgeSize = 'small' | 'regular'

// The rank rides in data-* only: classes and ids reach Cloudflare's analytics.
export function ScoreBadge({
  rank,
  size = 'regular',
}: {
  rank: Rank
  size?: ScoreBadgeSize
}) {
  const lit = litDots(rank)
  return (
    <span
      class="score-badge"
      role="img"
      aria-label={rankLabel(rank)}
      data-rank={rank}
      data-size={size}
    >
      <span class="score-badge-brand">earnrate</span>
      <span class="score-badge-dots">
        {RANKS.map((r, i) => (
          <b key={r} data-on={i < lit ? 'true' : 'false'} />
        ))}
      </span>
      <span class="score-badge-mult">
        {rankNumber(rank)}
        <i>x</i>
      </span>
    </span>
  )
}

import { catalog } from 'virtual:catalog'
import { cardColor } from '../../src/format/card-art.ts'
import {
  SCORE_PICTURE_FILE,
  scorePictureName,
} from '../../src/format/score-picture.ts'
import { cards, shortName } from '../app/format.ts'
import { pngNow, prefersDark, savePicture } from '../app/picture.ts'
import { drawScorePicture } from '../app/score-picture.ts'
import type { Rank } from '../app/score-badge.ts'
import { track } from '../app/track.ts'

// The score picture the iPhone app saves: the badge, the score and the
// cards' names. Waits for the score to be worked out.
export function SaveImage({
  score,
  cardIds,
}: {
  score: { score: number; rank: Rank } | undefined
  cardIds: readonly string[]
}) {
  return (
    <button
      type="button"
      disabled={score === undefined}
      onClick={() => {
        if (score === undefined) return
        // Drawn and encoded within the tap: Safari opens the share sheet
        // only while the tap is fresh.
        const canvas = drawScorePicture({
          rank: score.rank,
          score: score.score,
          cards: cardIds.map((id) => ({
            name: scorePictureName(cards.get(id), shortName(id)),
            color: cardColor(catalog, id),
          })),
          dark: prefersDark(),
        })
        if (canvas === null) return
        track('rate-image')
        void savePicture(pngNow(canvas), SCORE_PICTURE_FILE, { share: true })
      }}
    >
      Save as image
    </button>
  )
}

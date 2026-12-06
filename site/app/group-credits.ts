import type { ChecklistRowItem } from '../../src/engine/checklist.ts'

// A card's credits to use are one to-do row, at the place of its soonest:
// "Use 6 credits", its ids joined in `ref` so its button opens them all.
export function groupCredits(items: ChecklistRowItem[]): ChecklistRowItem[] {
  return items.flatMap((item) => {
    if (item.kind !== 'credit') return [item]
    const same = items.filter(
      (i) => i.kind === 'credit' && i.cardId === item.cardId,
    )
    if (same.length === 1) return [item]
    if (same[0] !== item) return []
    return [
      {
        ...item,
        ref: same.map((i) => i.ref ?? '').join(','),
        text: same.map((i) => i.text).join(' '),
        row: {
          ...item.row,
          title: `Use ${String(same.length)} credits`,
          amount: null,
        },
      },
    ]
  })
}

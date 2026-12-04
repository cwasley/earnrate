// The bills picked on /bills, kept in this browser only (`earnrate:bills`):
// which ones and any amount given, never sent anywhere.
export type SavedBill = { key: string; monthly: number | null }

// What was saved, keeping only bills the picker still offers, once each.
export function savedBills(
  raw: unknown[],
  known: ReadonlyMap<string, unknown>,
): SavedBill[] {
  const seen = new Set<string>()
  return raw.flatMap((r): SavedBill[] => {
    if (typeof r !== 'object' || r === null) return []
    const { key, monthly } = r as { key?: unknown; monthly?: unknown }
    if (typeof key !== 'string' || !known.has(key) || seen.has(key)) return []
    seen.add(key)
    const amount =
      typeof monthly === 'number' && Number.isFinite(monthly) && monthly > 0
        ? monthly
        : null
    return [{ key, monthly: amount }]
  })
}

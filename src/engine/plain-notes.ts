import type { Rule } from '../schema/card.ts'
import type { Catalog } from '../schema/catalog.ts'
import { noteHash } from '../schema/checks.ts'

// Whether a rule's note is one `plain_rule_notes` in data/perks.yaml approves:
// listed for the card and rule, with the fingerprint of the note the rule has
// now. Node-free: the iPhone engine runs it.
export function plainRuleNote(
  catalog: Pick<Catalog, 'perks'>,
  cardId: string,
  rule: Pick<Rule, 'id' | 'note'>,
): boolean {
  if (!rule.note) return false
  const entry = catalog.perks?.plain_rule_notes?.find(
    (n) => n.card === cardId && n.rule === rule.id,
  )
  return entry !== undefined && entry.note_hash === noteHash(rule.note)
}

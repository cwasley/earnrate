import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

const swift = (name: string) =>
  readFileSync(`ios/earnrate/earnrate/${name}.swift`, 'utf8')
const editor = swift('MySpendingView')

test('Replace submits the dialog preview and reloads a rejected revision', () => {
  expect(editor).toContain(
    'apply(c.keys, preview: c.result.preview, policy: choice.policy)',
  )
  expect(editor).toMatch(/case \.review:\s+expanded = true\s+await load\(\)/)
})

test('retry overlays pending changes including removed keys on restored amounts', () => {
  expect(swift('AppModel')).toContain(
    'for key in draft.pendingKeys { amounts[key] = draft.amounts[key] }',
  )
})

test('Who pays leaves typed amounts intact until the chip overrides or clears them', () => {
  const request = swift('AppModel')
    .split('func whoPays(query:')[1]
    ?.split('return try await request')[0]
  expect(request).not.toContain('amount ?? 0')
  expect(request).toContain('if let amount { fields["amount"] = amount }')
  expect(swift('WhoPaysView')).toContain('amount: $amount')
})

test('Every card shows booking and payment terms alongside warnings', () => {
  const result = swift('WhoPaysResult')
  for (const field of [
    'pick.site',
    'pick.compact?.conditions',
    'pick.siteLines',
    'pick.warnings',
  ]) {
    expect(result).toContain(field)
  }
})

test('annual worth only includes spending lines from its own revision', () => {
  const wallet = swift('WalletTab')
  expect(wallet).toContain('let at = model.spendingRevision')
  expect(wallet).toContain('worthRevision == model.spendingRevision')
  expect(wallet).toContain('basisRevision == worthRevision')
})

test('an unavailable log leaves spending visible with edits and reset disabled', () => {
  expect(editor).toContain('if s.preview == nil')
  expect(editor).toContain('.disabled(s.preview == nil)')
  expect(editor).toContain('if s.preview != nil { manage(s) }')
})

test('a clear error alerts even while the editor is loaded', () => {
  expect(editor).toContain('.alert(actionFailure ?? ""')
  expect(editor).toMatch(
    /clearLoggedTotals\(\)\s+\} catch \{\s+actionFailure = .*clear/,
  )
})

test('a failed suggestion points back to Use and only pending edits offer retry', () => {
  expect(editor).toContain('draft.pending, draft.saveFailed')
  expect(editor).toContain('actionFailure = model.home?.failed.suggestion')
})

test('Send link and Show code share only the currently checked cards', () => {
  const share = swift('WhoPaysShare')
  expect(share).toContain('encoded?.ids == picked ? encoded?.link : nil')
  expect(share).toContain('let next = try await model.whoPaysShare(ids)')
  expect(share).toContain('encoded = (ids, next)')
  expect(share).toContain('.disabled(url == nil)')
  expect(share).toMatch(/if let url \{\s+ShareLink\(item: url/)
})

test('Who pays compares again when the resolved guest changes role or cards', () => {
  const view = swift('WhoPaysView')
  expect(view).toContain('draft.resolved(partner: model.partner.cards)')
  expect(view).toMatch(/\.task\(id: Ask\([^)]*guest: guest/)
  expect(view).toContain(
    'model.whoPays(query: asked, amount: amount, guest: guest)',
  )
})

test('Who pays shows only current friend art and ignores canceled lookups', () => {
  const view = swift('WhoPaysView')
  expect(view).toContain(
    'arts: theirArts.ids == guest.cards ? theirArts.arts : []',
  )
  expect(view).toMatch(
    /await model\.partnerRows\(ids\).*\s+guard !Task\.isCancelled else \{ return \}\s+theirArts = \(ids, arts\)/,
  )
})

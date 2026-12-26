// /abroad's answer from the saved wallet. The page loads this only when the
// browser has one; it reads that wallet, and saves and sends nothing.
import { catalog } from 'virtual:catalog'
import { localToday } from '../../src/engine/periods.ts'
import { ABROAD } from '../../src/engine/recommend.ts'
import { loadWallet } from '../app/saved-wallet.ts'
import { yourCards } from './your-cards-html.ts'

const box = document.getElementById('your-cards')
const answer = box?.querySelector<HTMLElement>('[data-answer]')
const status = box?.querySelector('[data-status]')
const more = box?.querySelector('select')

if (box && answer && status && more) {
  const taps = [...box.querySelectorAll<HTMLInputElement>('[name="country"]')]
  const known = new Set(catalog.cards.map((c) => c.id))
  const draw = (say = false) => {
    const wallet = loadWallet()
    const cards = (wallet?.cards ?? []).filter((c) => known.has(c.id))
    box.hidden = cards.length === 0
    if (wallet === null || cards.length === 0) return
    const country = taps.find((t) => t.checked)?.value ?? (more.value || ABROAD)
    const shown = yourCards(
      catalog,
      { ...wallet, cards },
      country,
      localToday(),
    )
    answer.innerHTML = shown.html
    if (say) status.textContent = shown.status
  }
  for (const tap of taps)
    tap.addEventListener('change', () => {
      more.value = ''
      draw(true)
    })
  more.addEventListener('change', () => {
    for (const tap of taps) tap.checked = false
    draw(true)
  })
  addEventListener('storage', (e) => {
    if (e.key === null || e.key === 'earnrate:wallet') draw()
  })
  // Coming back to the page restores the country picked, after this runs.
  addEventListener('pageshow', () => {
    draw()
  })
  // The day may have turned since, and a quarter's picks with it.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') draw()
  })
  draw()
}

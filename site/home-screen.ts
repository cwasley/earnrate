// On Android, Add to Home Screen stands where other visitors see the iPhone
// app. This runs in each page's head, so the right button is there at the
// first paint; it reads only the user agent, whether the page is open from
// the Home Screen and, where `storage` allows, a note that earnrate was added.
export const ADDED_KEY = 'earnrate:home-screen'

export const HOW_TO_ADD =
  "Open your browser's menu, then tap Add to Home Screen or Install."

// Opening /sheet or a shared /rate report may not touch the visitor's
// storage, so those pages pass `storage: false`.
export const homeScreenScript = ({ storage }: { storage: boolean }) =>
  `<script>(() => {
  if (!/Android/.test(navigator.userAgent)) return
  const root = document.documentElement
  const opened = matchMedia('(display-mode: standalone)').matches
  let added = opened
${
  storage
    ? `  const note = (on) => {
    try {
      if (on) localStorage.setItem('${ADDED_KEY}', '1')
      else localStorage.removeItem('${ADDED_KEY}')
    } catch {}
  }
  if (opened) note(true)
  else
    try {
      added = localStorage.getItem('${ADDED_KEY}') !== null
    } catch {}
`
    : `  const note = () => {}
`
}  root.dataset.android = added ? 'added' : 'add'
  let offer = null
  let arrived = null
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    offer = e
    note(false)
    if (arrived) arrived()
  })
  addEventListener('appinstalled', () => {
    note(true)
    root.dataset.android = 'added'
    for (const how of document.querySelectorAll('[data-add-how]')) how.remove()
  })
  const toggleHow = (button) => {
    const spot = button.closest('[data-add-spot]') || button
    const next = spot.nextElementSibling
    if (next && next.hasAttribute('data-add-how')) return next.remove()
    const how = document.createElement('p')
    how.dataset.addHow = ''
    how.setAttribute('role', 'status')
    spot.after(how)
    how.textContent = ${JSON.stringify(HOW_TO_ADD)}
  }
  document.addEventListener('click', async (e) => {
    const button = e.target.closest && e.target.closest('[data-add-home]')
    if (!button || arrived) return
    if (!document.querySelector('link[rel="manifest"]')) {
      const link = document.createElement('link')
      link.rel = 'manifest'
      link.href = '/manifest.webmanifest'
      document.head.append(link)
      if ('onbeforeinstallprompt' in window) {
        await new Promise((resolve) => {
          arrived = resolve
          setTimeout(resolve, 1000)
        })
        arrived = null
      }
    }
    if (!offer) return toggleHow(button)
    const asked = offer
    offer = null
    try {
      await asked.prompt()
    } catch {
      toggleHow(button)
    }
  })
})()</script>`

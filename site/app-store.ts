import { deviceOf } from './events.ts'

export const APP_STORE_ID = '6837844691'
export const APP_STORE_URL = `https://apps.apple.com/app/id${APP_STORE_ID}`

// Safari's Smart App Banner. Never on /statement: its policy is pinned.
export const APP_BANNER = `<meta name="apple-itunes-app" content="app-id=${APP_STORE_ID}" />`

// After the # (never sent to the server) when the iPhone app opens a page in
// its Safari view: SafariView in ios/earnrate/earnrate/LinkSheets.swift.
export const IN_APP_MARK = 'earnrate-app'

// Goes right after APP_BANNER: in the app's Safari view it removes the banner
// for the rest of the visit and drops the mark from the address. Keep the meta
// static in the HTML: Safari may not see one a script adds.
export const IN_APP_SCRIPT = `<script>(() => {
  const mark = '${IN_APP_MARK}'
  const hash = location.hash
  const at = hash === '#' + mark ? 0 : hash.endsWith('&' + mark) ? hash.length - mark.length - 1 : -1
  let inApp = at >= 0
  try {
    if (inApp) sessionStorage.setItem(mark, '1')
    else inApp = sessionStorage.getItem(mark) === '1'
  } catch {}
  if (at >= 0) history.replaceState(history.state, '', location.pathname + location.search + hash.slice(0, at))
  if (inApp) document.querySelector('meta[name="apple-itunes-app"]')?.remove()
})()</script>`

export const onIPhone = () => deviceOf(navigator.userAgent) === 'iphone'

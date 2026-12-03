import { deviceOf } from './events.ts'

export const APP_STORE_ID = '6837844691'
export const APP_STORE_URL = `https://apps.apple.com/app/id${APP_STORE_ID}`

// Safari's Smart App Banner. Never on /statement: its policy is pinned.
export const APP_BANNER = `<meta name="apple-itunes-app" content="app-id=${APP_STORE_ID}" />`

export const onIPhone = () => deviceOf(navigator.userAgent) === 'iphone'

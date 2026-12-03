// The iPhone app's Universal Links file, and /move, the page a move link
// lands on without the app. earnrate.dev's _headers sends these; the
// preview Worker sets them itself.
export const AASA_PATH = '/.well-known/apple-app-site-association'

// /move runs no script and loads nothing but its own styles and icons, so
// the wallet after its # can't leave the page.
export const MOVE_POLICY =
  "default-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'"

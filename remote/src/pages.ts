// The sign-in pages for saved wallets. The policy below allows one script,
// PAGE_SCRIPT, by its hash. Everything from the client (its name, the
// redirect host) is escaped.

import { RETENTION_MONTHS, UNUSED_NEW_WALLET } from './policy.ts'
import { NEW_CODE_PATH } from './tickets.ts'

type ClientFacts = {
  clientName: string
  clientDomain?: string | undefined // set only for a verified (CIMD) client
  redirectHost: string
  redirectIsLoopback: boolean
}

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${String(c.charCodeAt(0))};`)

const STYLE = `
:root { --bg: #fbf9f6; --text: #1d1b19; --muted: #625d58; --line: #e8e1d9; --accent: #9a5020; --accent-text: #fff; --warn: #7a5900; --field: #ffffff; }
@media (prefers-color-scheme: dark) { :root { --bg: #141312; --text: #eeebe6; --muted: #a8a29c; --line: #2e2a27; --accent: #e8a877; --accent-text: #1f150e; --warn: #f0c46a; --field: #1c1a18; } }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
body { margin: 0; background: var(--bg); color: var(--text); font: 100%/1.5 system-ui, -apple-system, sans-serif; }
main { max-width: 34rem; margin: 0 auto; padding: 32px 16px 48px; overflow-wrap: anywhere; }
h1 { font-size: 1.5rem; line-height: 1.25; margin: 0 0 12px; }
h2 { font-size: 1.05rem; margin: 0 0 8px; }
p { margin: 0 0 12px; }
a { color: var(--accent); }
.muted { color: var(--muted); font-size: 0.94rem; }
.warn { color: var(--warn); }
.error { color: var(--warn); font-weight: 600; }
form { margin-bottom: 16px; }
.links { margin-top: 32px; }
button, .button { display: inline-block; font: inherit; font-weight: 600; padding: 10px 18px; border-radius: 8px; border: 1px solid var(--accent); background: var(--accent); color: var(--accent-text); cursor: pointer; text-decoration: none; }
button.quiet { background: transparent; color: var(--muted); border-color: var(--line); font-weight: 500; }
input[type=text] { width: 100%; font: 1.05rem ui-monospace, monospace; padding: 10px 12px; border-radius: 8px; border: 1px solid var(--line); background: var(--field); color: var(--text); margin-bottom: 12px; }
.copy { margin: -4px 0 16px; }
.busy { cursor: progress; }
.busy::after { content: ''; display: inline-block; width: 0.9em; height: 0.9em; margin-left: 8px; vertical-align: -0.1em; border: 2px solid currentColor; border-right-color: transparent; border-radius: 50%; animation: spin 0.7s linear infinite; }
button:disabled { opacity: 0.7; }
@keyframes spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .busy::after { animation-duration: 2.4s; } }
.code { font: 600 1.2rem/1.6 ui-monospace, monospace; letter-spacing: 0.04em; overflow-wrap: normal; padding: 14px 16px; border: 1px solid var(--line); border-radius: 8px; background: var(--field); margin: 12px 0 16px; user-select: all; }
.confirm { display: grid; grid-template-columns: auto 1fr; gap: 16px 10px; align-items: center; margin-top: 16px; }
.confirm input { width: 20px; height: 20px; margin: 0; accent-color: var(--accent); }
.confirm label { padding: 10px 0; }
.confirm .button { grid-column: 1 / -1; justify-self: start; min-height: 48px; padding-top: 11px; }
#saved:not(:checked) ~ .button { opacity: 0.45; pointer-events: none; }
.rows { list-style: none; margin: 20px 0 16px; padding: 0; display: grid; gap: 12px; }
.rows form { margin: 0; }
.row, .rows summary { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 72px; padding: 12px 16px; text-align: left; font: inherit; color: var(--text); background: var(--field); border: 1px solid var(--line); border-radius: 12px; cursor: pointer; list-style: none; }
.rows summary::-webkit-details-marker { display: none; }
.row > span, .rows summary > span { flex: 1; }
.row b, .rows summary b { display: block; font-size: 1.06rem; }
.row small, .rows summary small { display: block; color: var(--muted); font-size: 0.94rem; }
.row:not(.busy)::after, .rows summary::after { content: ''; flex: none; width: 9px; height: 9px; border: solid var(--accent); border-width: 2px 2px 0 0; transform: rotate(45deg); }
.rows details[open] { border: 1px solid var(--accent); border-radius: 12px; background: var(--field); }
.rows details[open] summary { border: 0; background: none; min-height: 60px; padding-bottom: 4px; }
.rows details[open] summary small { display: none; }
.rows details[open] summary::after { transform: rotate(135deg); }
.in { padding: 4px 16px 16px; }
.in ol { margin: 0 0 14px; padding-left: 1.3em; }
.in li { margin-bottom: 6px; }
.lost { margin: 14px 0 0; }
label.f { display: block; font-weight: 600; margin-bottom: 6px; }
.in button, .big button { min-height: 48px; padding: 11px 22px; }
.big { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.foot { margin-top: 20px; }
button.plain { background: none; border: 0; color: var(--muted); font-weight: 500; padding: 12px 0; min-height: 44px; }
.big button.plain { padding: 11px 22px; }
.brand { display: flex; align-items: center; gap: 10px; margin: 0 0 24px; color: var(--accent); font-weight: 700; font-size: 1.125rem; letter-spacing: -0.02em; line-height: 1.25; }
.brand small { display: block; color: var(--muted); font-weight: 500; font-size: 0.94rem; letter-spacing: 0; }
.mark { width: 52px; flex: none; overflow: visible; }
.back { fill: none; stroke: var(--accent); stroke-width: 7; opacity: .35; }
.front { fill: var(--accent); }
.chip { fill: var(--bg); }
.tick { fill: none; stroke: var(--bg); stroke-width: 8; stroke-linecap: round; stroke-linejoin: round; }
.done { min-height: 100vh; min-height: 100svh; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; padding-bottom: 12vh; }
.done .mark { width: 136px; margin-bottom: 28px; }
.done .chip { opacity: 0; }
.done h1 { margin-bottom: 8px; }
.done p { margin: 0; }
.done a { display: inline-block; padding: 10px 0; }
@media (prefers-reduced-motion: no-preference) {
.settle .front { animation: deal .3s cubic-bezier(.2,.8,.2,1) backwards; }
.settle .back { animation: slide .35s .15s cubic-bezier(.2,.9,.3,1.15) backwards; }
.settle .chip { animation: pop .2s .35s backwards; transform-box: fill-box; transform-origin: center; }
.done .back { animation: slide .5s .1s cubic-bezier(.2,.9,.3,1.15) backwards; }
.done .chip { animation: gone .3s .45s backwards; }
.done .tick { stroke-dasharray: 1; animation: draw .35s .6s ease-out backwards; }
@keyframes deal { from { transform: translate(-26px, 14px) rotate(-7deg); opacity: 0; } }
@keyframes slide { from { transform: translate(-14px, 15px); opacity: 0; } }
@keyframes pop { from { transform: scale(0); } }
@keyframes gone { from { opacity: 1; } }
@keyframes draw { from { stroke-dashoffset: 1; opacity: 0; } 1% { opacity: 1; } }
}
`

// Shows the hidden copy button and copies the code above it, and marks a
// pressed button as working while the next page loads. On "Connected" it goes
// back to the app once, two seconds in or at a tap on the link: the same
// address sent twice can sign the app out. A tap in the next five seconds is
// left out while the app's page loads; after that it was stopped, so the tap
// asks the server for another. An app opened by its own scheme leaves this page
// up, so there every tap does. So does a page brought back. On
// the page with a changed code it says that page loaded, which ends the old
// code, again until it's heard. Changing a single character changes its hash:
// update PAGE_SCRIPT_HASH (a test checks).
export const PAGE_SCRIPT =
  "for(const b of document.querySelectorAll('.copy')){b.hidden=false;b.onclick=()=>navigator.clipboard.writeText(document.querySelector('.code').textContent).then(()=>{b.textContent='Copied'})};const busy=(b,on)=>{b.classList.toggle('busy',on);if(on)b.setAttribute('aria-busy','true');else b.removeAttribute('aria-busy')};for(const f of document.forms)f.addEventListener('submit',e=>{if(e.submitter)busy(e.submitter,true);setTimeout(()=>{for(const b of document.querySelectorAll('button'))b.disabled=true})});for(const a of document.querySelectorAll('a.button'))a.addEventListener('click',()=>{busy(a,true);setTimeout(()=>busy(a,false),8000)});addEventListener('pageshow',e=>{if(e.persisted)for(const b of document.querySelectorAll('button,a.button')){b.disabled=false;busy(b,false)}});const go=document.querySelector('a.return');if(go){let gone=null;const t=setTimeout(()=>{gone=Date.now();location.replace(go.href)},2000);go.addEventListener('click',e=>{clearTimeout(t);if(gone!==null){e.preventDefault();if(/^https?:/.test(go.href)&&Date.now()-gone<5000)return;location.assign(location.href+'&now')}gone=Date.now()});addEventListener('pageshow',e=>{if(e.persisted&&gone!==null)location.reload()})};const end=document.querySelector('.end');if(end){const show=c=>{end.hidden=c!=='end';document.querySelector('.'+c).hidden=false};end.hidden=true;const tell=n=>fetch('/change-code/seen',{method:'POST',body:new URLSearchParams(new FormData(end)),keepalive:true}).then(r=>{if(r.ok)show('ended');else if(r.status===410)show('undone');else throw r}).catch(()=>{if(n===3)show('end');if(n<9)setTimeout(()=>tell(n+1),1000*2**n)});tell(0)}"
export const PAGE_SCRIPT_HASH =
  'sha256-DF3N46DacSX13JqNI8m1rXYbZ1E86SdjaQ9coXMuP1w='

const PAGE_HEADERS = {
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': `default-src 'none'; script-src '${PAGE_SCRIPT_HASH}'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'`,
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store, no-transform', // keeps Cloudflare from injecting scripts
}

// `posts` lets the page's script send to its own address, and nowhere else.
export function html(
  body: string,
  status = 200,
  extra?: Headers,
  { posts = false } = {},
): Response {
  const headers = new Headers(extra)
  for (const [k, v] of Object.entries(PAGE_HEADERS)) headers.set(k, v)
  if (posts)
    headers.set(
      'Content-Security-Policy',
      `${PAGE_HEADERS['Content-Security-Policy']}; connect-src 'self'`,
    )
  return new Response(body, { status, headers })
}

function page(
  title: string,
  body: string,
  done?: { to: string | null },
): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escape(title)}</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>${STYLE}</style>${
    done?.to
      ? `
<noscript><meta http-equiv="refresh" content="2;url=${escape(done.to)}"></noscript>`
      : ''
  }
</head>
<body>${done ? `<main class="done">${body}</main>` : `<main>${body}<p class="muted links"><a href="https://earnrate.dev/terms">Terms</a> · <a href="https://earnrate.dev/privacy">Privacy</a></p></main>`}<script>${PAGE_SCRIPT}</script></body>
</html>`
}

const mark = (kind: '' | 'settle' | 'tick') =>
  `<svg class="mark${kind === 'settle' ? ' settle' : ''}" viewBox="2 2 116 86" aria-hidden="true"><rect class="back" x="24" y="8" width="88" height="56" rx="10"/><rect class="front" x="8" y="22" width="92" height="58" rx="10"/><rect class="chip" x="20" y="38" width="18" height="13" rx="3"/>${kind === 'tick' ? '<path class="tick" pathLength="1" d="M37 51l12 12 23-24"/>' : ''}</svg>`

const brand = (line = 'earnrate', moves = false) =>
  `<div class="brand">${mark(moves ? 'settle' : '')}<span>${line}<small>The best card for any store</small></span></div>\n`

function whoIsAsking(client: ClientFacts, app: string | null): string {
  const name = `<strong>${escape(client.clientName)}</strong>`
  const host = `<strong>${escape(client.redirectHost)}</strong>`
  if (app !== null)
    return `<p class="muted">${name} wants to use your earnrate wallet. Access goes to ${host}.</p>`
  const origin = client.clientDomain
    ? `It's published by <strong>${escape(client.clientDomain)}</strong>.`
    : "This app registered itself, so its name isn't verified."
  // Anyone can register an app with any name, so an unverified one could be
  // a link someone sent to get a recovery code typed in.
  const warning = client.redirectIsLoopback
    ? '<p class="warn">This sends access to an app on your computer. Continue only if you just started connecting from it.</p>'
    : client.clientDomain
      ? ''
      : `<p class="warn">Continue only if you just started connecting earnrate from ${host}. If someone sent you this link, close this page.</p>`
  return `<p>${name} wants to use your earnrate wallet. ${origin} Access goes to ${host}.</p>${warning}`
}

const hidden = (name: string, value: string) =>
  `<input type="hidden" name="${name}" value="${escape(value)}">`

const codeInput = (id: string, label: string) =>
  `<input type="text" id="${id}" name="code"${label} autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX">`

const problem = (error: string | null) =>
  error === null ? '' : `<p class="error">${escape(error)}</p>`

// Which answer a code was typed under, so a wrong one opens it again.
export type Row = 'site' | 'app'
export type Mistake = { error: string; row: Row }

const startRow = (handle: string, title: string, line: string) =>
  `<li><form method="post">${hidden('handle', handle)}<button class="row" name="choice" value="new"><span><b>${title}</b><small>${line}</small></span></button></form></li>`

function codeRow(
  handle: string,
  row: Row,
  text: { title: string; line: string; before?: string; after?: string },
  mistake: Mistake | null,
): string {
  const wrong = mistake?.row === row ? mistake.error : null
  return `<li><details name="where"${wrong === null ? '' : ' open'}><summary><span><b>${text.title}</b><small>${text.line}</small></span></summary><form class="in" method="post">${hidden('handle', handle)}${hidden('row', row)}${text.before ?? ''}${problem(wrong)}<label class="f" for="code-${row}">Recovery code</label>${codeInput(`code-${row}`, '')}<button name="choice" value="recover">Connect</button>${text.after ?? ''}</form></details></li>`
}

const CONNECT_PAGE = 'https://earnrate.dev/connect'

export function choosePage(
  client: ClientFacts,
  app: string | null, // its name, only when that's verified
  handle: string,
  mistake: Mistake | null = null,
): string {
  const settles =
    mistake === null &&
    client.clientDomain !== undefined &&
    !client.redirectIsLoopback
  return page(
    'Connect earnrate',
    `${brand('Welcome to earnrate', settles)}<h1>Where are your cards now?</h1>
${whoIsAsking(client, app)}
<ul class="rows">
${startRow(handle, 'Nowhere yet', 'Start a new wallet')}
${codeRow(
  handle,
  'site',
  {
    title: 'On earnrate.dev',
    line: 'Get a code there, even if you lost yours',
    before: `<ol><li>Open <a href="${CONNECT_PAGE}" target="_blank" rel="noopener">earnrate.dev/connect</a> where you see your cards.</li><li>Get a code there.</li><li>Type it here.</li></ol>`,
  },
  mistake,
)}
${codeRow(
  handle,
  'app',
  {
    title: 'In Claude or ChatGPT',
    line: 'Type your recovery code',
    after: `<p class="muted lost">Lost it? If you also see your cards on earnrate.dev, <a href="${CONNECT_PAGE}" target="_blank" rel="noopener">get a new one there</a>.</p>`,
  },
  mistake,
)}
</ul>
<p class="muted foot">No email, no name, never a card number. Your wallet is stored encrypted. It's deleted after ${String(RETENTION_MONTHS)} months unused, or after ${UNUSED_NEW_WALLET.words} if you never use it.</p>
<form method="post">${hidden('handle', handle)}<button class="plain" name="choice" value="deny">Cancel</button></form>`,
  )
}

// earnrate.dev's own sign-in, by which button was pressed there. `home` is
// the site's address: earnrate.dev or its preview.
export type SiteStart = 'new' | 'code' | 'new-code' | null

export function sitePage(
  start: SiteStart,
  home: string,
  handle: string,
  mistake: Mistake | null = null,
): string {
  const twoButtons = (choice: string, label: string) =>
    `<form method="post">${hidden('handle', handle)}<div class="big"><button name="choice" value="${choice}">${label}</button><button class="plain" name="choice" value="deny">Cancel</button></div></form>`
  if (start === 'new')
    return page(
      'Get your code',
      `${brand()}<h1>Get your code</h1>
<p>Use it to open these cards in Claude, ChatGPT or on another device.</p>
<p class="muted">Your cards will be stored encrypted on earnrate's server. No email, no name, never a card number. They're deleted after ${String(RETENTION_MONTHS)} months unused.</p>
${twoButtons('new', 'Show my code')}`,
    )
  if (start === 'new-code')
    return page(
      'Get a new recovery code',
      `${brand()}<h1>Get a new recovery code?</h1>
<p>Your old code stops working. Claude, ChatGPT and your other devices are signed out until you type the new one.</p>
<p>Your cards stay. This browser stays synced.</p>
${twoButtons('new-code', 'Show my new code')}`,
    )
  if (start === 'code')
    return page(
      'Type your recovery code',
      `${brand()}<h1 id="type">Type your recovery code</h1>
<p>It's the one you saved when you connected Claude or ChatGPT.</p>
${problem(mistake?.error ?? null)}
<form method="post">${hidden('handle', handle)}${codeInput('code', ' aria-labelledby="type"')}<button name="choice" value="recover">Connect</button></form>
<p class="muted">Lost it? <a href="${escape(home)}/connect">Go back</a> and tap Get a code. You'll start fresh with the cards on earnrate.dev.</p>`,
    )
  return page(
    'Connect earnrate',
    `${brand()}<h1>Where are your cards now?</h1>
<ul class="rows">
${startRow(handle, 'On earnrate.dev', 'Get a code')}
${codeRow(handle, 'app', { title: 'In Claude or ChatGPT', line: 'Type your recovery code' }, mistake)}
</ul>
<form method="post">${hidden('handle', handle)}<button class="plain" name="choice" value="deny">Cancel</button></form>`,
  )
}

function codePage(text: {
  title: string
  lead: string
  code: string
  after?: string
  next?: { to: string; label: string }
}): string {
  return page(
    text.title,
    `${brand()}<h1>${text.title}</h1>
<p>${text.lead}</p>
<div class="code">${escape(text.code)}</div>
<button type="button" class="copy quiet" hidden>Copy code</button>
${text.after ?? ''}<p class="muted">Never paste it into a chat.</p>${
      text.next
        ? `
<div class="confirm"><input type="checkbox" id="saved"><label for="saved">I've saved my code</label><a class="button" href="${escape(text.next.to)}">${escape(text.next.label)}</a></div>`
        : ''
    }`,
  )
}

const KEEP_IT = "Keep it in your password manager. earnrate can't look it up."

export const newCodePage = (code: string, to: string, app: string | null) =>
  codePage({
    title: 'Save your code',
    lead: `It opens this wallet in your other apps. ${KEEP_IT}`,
    code,
    after:
      '<p>Use earnrate.dev too? Type this code at <strong>earnrate.dev/connect</strong>. If you ever lose it, you can get a new one there.</p>\n',
    next: { to, label: app === null ? 'Continue' : `Continue to ${app}` },
  })

export const siteCodePage = (code: string, to: string) =>
  codePage({
    title: 'Save your code',
    lead: KEEP_IT,
    code,
    after:
      "<p>Don't type it in Claude or ChatGPT yet. Add your cards first.</p>\n",
    next: { to, label: 'Next: add my cards' },
  })

export const siteNewCodePage = (code: string, to: string, proof: string) =>
  codePage({
    title: 'Save your new code',
    lead: `Keep it in your password manager. ${ENDED}<noscript>Your old code stops working when you go back to earnrate.dev.</noscript>`,
    code,
    after: endForm(proof, false),
    next: { to, label: 'Back to earnrate.dev' },
  })

// earnrate.dev couldn't be signed in again yet, so the new code waits.
export const stoppedPage = () =>
  page(
    'Get a new recovery code',
    `${brand()}<h1>Your new code is almost ready</h1><p>This browser isn't synced again yet.</p><p><a class="button" href="${NEW_CODE_PATH}">Try again</a></p>`,
  )

// `to` is null once the app is connected.
export const connectedPage = (to: string | null, app: string | null = null) =>
  page(
    'earnrate',
    `${mark('tick')}<h1>Connected</h1><p>${
      to === null
        ? 'You can close this page.'
        : `<a class="return" href="${escape(to)}">${app === null ? 'Continue' : `Back to ${escape(app)}`}</a>`
    }</p>`,
    { to },
  )

export function errorPage(
  message: string,
  next = 'Go back to the app and try connecting again.',
): string {
  return page(
    "earnrate couldn't connect",
    `${brand()}<h1>That didn't work</h1><p>${escape(message)}</p><p class="muted">${escape(next)}</p>`,
  )
}

// `again`: the change this browser was already sent a code for, which only
// typing the old code here gives up.
export function changeCodePage(
  error: string | null = null,
  again: string | null = null,
): string {
  return page(
    'Change your earnrate recovery code',
    `${brand()}<h1>Change your recovery code</h1>
<p>Enter your current code. You'll get a new one, and the old one stops working. Every app connected to your wallet is signed out; reconnect them with the new code.</p>
${problem(error)}
<form method="post">
<label class="f" for="code">Current recovery code</label>
${codeInput('code', '')}
${again === null ? '' : hidden('again', again)}<button>Change my code</button>
</form>
<p class="muted">Lost it? If you also see your cards on earnrate.dev, <a href="${CONNECT_PAGE}">get a new one there</a>.</p>`,
  )
}

const ENDED = '<span class="ended" hidden>Your old code no longer works.</span>'

// `proof` lets a changed code's page, and only it, end the old one (auth.ts,
// seen). Its script sends this form; `button` shows it with scripts off too.
const endForm = (proof: string, button: boolean) =>
  `<p class="error undone" hidden>This code doesn't work. If you changed it again, use the newer one. If not, your old one still works.</p>
<form class="end" method="post" action="/change-code/seen"${button ? '' : ' hidden'}>${hidden('seen', proof)}<p>Saved it? End your old code. It may still work until you do.</p><button>End my old code</button></form>
`

export const changedCodePage = (code: string, proof: string) =>
  codePage({
    title: 'Save your new code',
    lead: `Keep it in your password manager. Your apps are signed out until you type it there. ${ENDED}`,
    code,
    after: endForm(proof, true),
  })

export const codeEndedPage = (ended: boolean) =>
  ended
    ? page(
        'Your old code no longer works',
        `${brand()}<h1>Your old code no longer works</h1><p>Use the new one from now on.</p>`,
      )
    : page(
        "That code doesn't work",
        `${brand()}<h1>That code doesn't work</h1><p>If you changed it again, use the newer one. If not, your old one still works.</p>`,
      )

// The same mark as earnrate.dev's favicon (site/public/favicon.svg; a test
// keeps them equal), served here so apps that look up mcp.earnrate.dev's
// icon find it.
export const FAVICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -20 120 120"><g fill="none" stroke="#9a5020" stroke-width="7"><rect x="24" y="8" width="88" height="56" rx="10" opacity=".35"/><rect x="8" y="22" width="92" height="58" rx="10" fill="#9a5020" stroke="none"/><rect x="20" y="38" width="18" height="13" rx="3" fill="#ffffff" stroke="none"/></g></svg>'

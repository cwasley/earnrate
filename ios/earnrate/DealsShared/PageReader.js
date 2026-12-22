// Reads a supported bank's page once, as it stands. Adding a finalize step, or
// anything that clicks, scrolls, writes, stores or requests, fails
// tests/ios-deals-reader.test.ts.
var PageReader = function () {}

PageReader.prototype = {
  run: function (args) {
    var out
    try {
      out = readPage()
    } catch {
      out = { v: 1, failed: true }
    }
    args.completionFunction({ json: JSON.stringify(out) })
  },
}

var ExtensionPreprocessingJS = new PageReader()

var BANKS = { 'chase.com': 'chase', 'usbank.com': 'usbank' }
var MAX_ELEMENTS = 60000
var MAX_CHARS = 2000000
var MAX_LINE = 1000
var MAX_LABEL = 300
var SKIP = /^(script|style|noscript|template|link|meta|head|select|option|input|textarea|object|embed|video|audio|canvas)$/
var LABELS = ['role', 'aria-label', 'aria-description', 'aria-pressed', 'aria-checked', 'aria-selected', 'aria-current', 'title']
var PARTS = ['text', 'label', 'type', 'state', 'accessible-text']
var TILE_MARK = /^commerce-tile(?:-(icon|button)(?:-?\d+)?|-[A-Za-z][\w-]*)?$/
var STATUS_MARK = /^(?=[A-Za-z_-]{3,40}$)(?!.*(padd|address)).*(add|activat|enroll|check)/i

function bankOf(place) {
  if (place.protocol !== 'https:') return null
  var found = null
  Object.keys(BANKS).forEach(function (domain) {
    if (place.hostname === domain || place.hostname.slice(-domain.length - 1) === '.' + domain) found = BANKS[domain]
  })
  return found
}

// Parts that hold names and balances. Only the KEEP lines in them are read.
var ASIDE = /^(header|nav|footer|aside|banner|navigation|contentinfo|complementary)$/
var KEEP = /^(?:(?:sign|log) ?(?:in|on|out|off)|forgot (?:your )?(?:username|user id|password)(?: or (?:username|user id|password))?\??|(?:your )?session (?:has )?(?:expired|timed out|ended)[.!]?|(?:my |your )?(?:all|added|activated|enrolled)?\s*(?:cash back |merchant )?(?:offers|deals)?\s*(?:\([\d,]+\))?|pagination|next(?: page)?|page \d+ of \d+|(?:see|show|load|view) (?:more|all) (?:offers|deals)|loading more (?:offers|deals)[.…]*)$/i

// Text the reader leaves out rules out a full read unless it's plainly the
// site's own. In the page's own header, menu or footer that's anything but talk
// of the list; anywhere else, only these.
var SITE = /^(?:header|nav|footer|banner|navigation|contentinfo)$/
var ABOUT_LIST = /\b(?:filter|sort|result|match|search|page|show|load|offer|deal|pick|recommend|suggest|add|activat|enroll)|\b(?:more|next|previous|for you|\d+ of \d+)\b|^\W*\d{1,3}\W*$/i
var SITE_LINE = /^(?:home|menu|help|search|contact us|about us|careers|security|privacy(?: (?:notice|policy|center))?|terms of use|accessibility|site map|member fdic\.?|equal housing (?:lender|opportunity)\.?|(?:©|copyright) ?[\d-]+[^.]{0,40}\.?(?: all rights reserved\.?)?)$/i

// EDGE is where two elements meet, for tidy only. The other two reach Swift:
// CUT where something was scrubbed, JOIN where digits of two elements touched.
var EDGE = '\u0001'
var CUT = '\u2062'
var JOIN = '\u2063'

// Same rules as Scrub in DealParser.swift, so nothing they drop reaches the
// extension. Each repeat has a bound: an open one takes seconds on a long run.
function scrub(s) {
  if (s.length > MAX_LINE) return CUT
  return s
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, CUT)
    .replace(/\S+/g, function (word) {
      var at = word.indexOf('@', 1)
      return word.toLowerCase().indexOf('_key=') >= 0 || (at > 0 && word.lastIndexOf('.', word.length - 2) > at + 1) ? CUT : word
    })
    .replace(/\s*\b(?:ending|ends)\s*(?:in|with|:)\s*[.•*x…]*\s*\d{2,6}\b(?!\s*(?:%|d\b|days?|hours?|hrs?|weeks?|months?|min))/gi, CUT)
    .replace(/\b(?:cards?|account|acct|checking|savings|visa|mastercard|member(?:ship)?|number)\b[\s.:#(…•*x-]{0,40}(?:(?:ending|number|no|in|with|is)\b[\s.:#…•*x-]{0,40}){0,4}\d{3,6}(?:[ -]\d{2,6})*\b(?!\s*%)/gi, CUT)
    .replace(/(?:[.•*x]{2,40}|[…•*]|\bx|\([-–])\s?-?\d{3,6}(?:[ -]\d{2,6})*\b(?!\s?%)/gi, CUT)
    .replace(/\b\d{2,6}(?:[ -]\d{2,6}){2,}\b/g, function (m) {
      return m.replace(/\D/g, '').length > 8 ? CUT : m
    })
    .replace(/(\$\s?)?\d[\d,]*(?:\.\d+)?/g, function (m, dollar) {
      return !dollar && /\d{6}/.test(m) ? CUT : m
    })
}

// Only a part of the address made of nothing else: "date-added" is a sort order.
var ADDED_WORDS = /^(?:my|your|card|merchant|cash|back|offers?|deals?|added|activated|enrolled)$/

function saysAdded(address) {
  return address.split('/').some(function (part) {
    var words = part.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
    return /(?:^|-)(?:added|activated|enrolled)(?:-|$)/.test(words.join('-')) && words.every(function (w) { return ADDED_WORDS.test(w) })
  })
}

function readPage() {
  var bank = bankOf(location)
  if (!bank) return { v: 1, bank: null }

  var elements = 0
  var chars = 0
  var cutShort = false
  var signIn = false
  var quiet = false
  var isSiteFrame = false
  var lost = null
  var within = 0

  function attrsOf(el, tag, visible) {
    var a = {}
    function put(name) {
      var v = el.getAttribute(name)
      if (v === null) return
      v = plain(v).trim()
      v = scrub(v.slice(0, MAX_LABEL)) + (v.length > MAX_LABEL ? CUT : '')
      if (v && quiet && !KEEP.test(v)) lose(v)
      else if (v) a[name] = v
    }
    if (quiet) {
      put('aria-label')
      ;['title', 'alt'].forEach(function (name) {
        var v = scrub(plain(el.getAttribute(name) || '')).trim()
        if (v && !KEEP.test(v)) lose(v)
      })
      ;['aria-pressed', 'aria-checked', 'aria-selected'].forEach(function (name) {
        var v = el.getAttribute(name)
        if (v === 'true' || v === 'false') a[name] = v
      })
      return Object.keys(a).length ? a : null
    }
    LABELS.forEach(put)
    if (tag === 'img') put('alt')
    if (tag.indexOf('-') > 0) PARTS.forEach(put)
    if (visible) {
      var marks = [tag]
      ;['class', 'id', 'data-testid', 'data-cy'].forEach(function (name) {
        marks = marks.concat((el.getAttribute(name) || '').split(/\s+/))
      })
      marks.forEach(function (m) {
        var tile = TILE_MARK.exec(m)
        if (!tile) return
        if (!tile[1]) { if (!a.tile || a.tile === 'part') a.tile = m === 'commerce-tile' ? 'box' : 'part' }
        else a.tile = /^(icon|button|both)$/.test(a.tile) && a.tile !== tile[1] ? 'both' : tile[1]
      })
      marks = marks.slice(1).filter(function (m) { return STATUS_MARK.test(m) }).slice(0, 12)
      if (marks.length) a.marks = marks.join(' ')
    }
    return Object.keys(a).length ? a : null
  }

  function lose(line) {
    if (!/[^\s\d!-/:-@[-`{-~•·–—|›»×]|\d/.test(line)) return
    // A long line in the page's own frame is legal text.
    var isSite = SITE_LINE.test(line) || (isSiteFrame && (line.length > 120 || !ABOUT_LIST.test(line)))
    if (!isSite) lost = 'other'
    else lost = lost || 'site'
  }

  function plain(s) {
    return s.replace(/[\u0001\u2062\u2063]/g, '').replace(/\s+/g, ' ')
  }

  function addText(out, s) {
    if (out.length && typeof out[out.length - 1] === 'string') out[out.length - 1] += s
    else out.push(s)
  }

  function tidy(kids) {
    var done = []
    kids.forEach(function (k) {
      if (typeof k !== 'string') { done.push(k); return }
      k.split('\n').forEach(function (line) {
        // "$12" with a raised "50" is $12.50, and joined up would read $1250.
        line = line.replace(/[\d.,\u0001]+/g, function (run) { return /\d\u0001+\d/.test(run) ? JOIN : run }).replace(/\u0001/g, '')
        line = scrub(line.replace(/\s+/g, ' ')).trim()
        if (line && quiet && !KEEP.test(line)) { lose(line); return }
        if (line) { done.push(line); chars += line.length }
      })
    })
    return done
  }

  function walkKids(nodes, out, visible) {
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i]
      if (n.nodeType === 3) { if (visible) addText(out, plain(n.nodeValue)) }
      else if (n.nodeType === 1) walk(n, out)
    }
  }

  function frameBody(el) {
    try {
      return el.contentDocument && el.contentDocument.body
    } catch {
      return null
    }
  }

  function walk(el, out) {
    if (elements >= MAX_ELEMENTS || chars >= MAX_CHARS) { cutShort = true; return }
    elements++
    var tag = el.localName
    if (tag === 'br') { addText(out, '\n'); return }
    var type = tag === 'input' ? el.getAttribute('type') : null
    var isPassword = type === 'password'
    var isChoice = type === 'checkbox' || type === 'radio' || tag === 'select'
    var isTyped = tag === 'input' && /^(?:|text|search)$/.test(type || '')
    if (SKIP.test(tag) && !isPassword && !isChoice && !isTyped) return
    var cs = (el.ownerDocument.defaultView || window).getComputedStyle(el)
    if (cs.display === 'none') return
    var visible = cs.visibility === 'visible'
    if (isPassword) { signIn = signIn || visible; return }
    if (isChoice) {
      // Whether something is picked, never what.
      if (visible) out.push([tag, { 'aria-checked': String(tag === 'select' ? el.selectedIndex > 0 : el.checked) }, []])
      return
    }
    if (isTyped) {
      // Whether a search is typed in, never what.
      if (visible && !el.matches(':placeholder-shown')) out.push(['search', { 'aria-checked': 'true' }, []])
      return
    }
    var isAside = !quiet && (ASIDE.test(tag) || ASIDE.test(el.getAttribute('role') || ''))
    if (isAside) {
      quiet = true
      lost = null
      isSiteFrame = !within && (SITE.test(tag) || SITE.test(el.getAttribute('role') || ''))
    }
    var isGroup = /^(main|article|section|li)$/.test(tag)
    if (isGroup) within++
    readElement(el, out, tag, cs, visible, isAside)
    if (isGroup) within--
    if (isAside) quiet = false
  }

  function readElement(el, out, tag, cs, visible, isAside) {
    var a = attrsOf(el, tag, visible)
    var kids = []
    if (tag === 'svg') {
      for (var i = 0; i < el.childNodes.length; i++) {
        var part = el.childNodes[i]
        if (visible && part.localName === 'title' && part.childNodes.length) {
          var name = scrub(plain(part.childNodes[0].nodeValue || '')).trim()
          if (name && quiet) { if (!KEEP.test(name)) lose(name) }
          else if (name) { a = a || {}; a.text = name }
        }
      }
      if (a) out.push([tag, a, []])
      return
    }
    if (tag === 'iframe' || tag === 'frame') {
      var body = frameBody(el)
      if (body) walk(body, kids)
      else if (visible && el.getBoundingClientRect().width > 2 && el.getBoundingClientRect().height > 2) { a = a || {}; a.dropped = 'other' }
    } else if (el.shadowRoot) {
      walkKids(el.shadowRoot.childNodes, kids, true)
    } else if (tag === 'slot') {
      var given = el.assignedNodes()
      walkKids(given.length ? given : el.childNodes, kids, visible)
    } else {
      walkKids(el.childNodes, kids, visible)
    }
    if (cs.position === 'absolute' && kids.length) {
      var r = el.getBoundingClientRect()
      if (r.width <= 2 || r.height <= 2 || /rect\((0|1)px/.test(cs.clip)) { a = a || {}; a.sr = '1' }
    }
    if (!a && !isAside && (cs.display === 'inline' || cs.display === 'contents')) {
      addText(out, EDGE)
      kids.forEach(function (k) { if (typeof k === 'string') addText(out, k); else out.push(k) })
      addText(out, EDGE)
      return
    }
    kids = tidy(kids)
    if (isAside && lost) { a = a || {}; a.dropped = lost }
    if (!kids.length && !a) return
    if (!a && kids.length === 1 && typeof kids[0] !== 'string' && /^(div|span|slot)$/.test(tag)) { out.push(kids[0]); return }
    out.push([tag, a || 0, kids])
  }

  var top = []
  walk(document.body, top)
  return {
    v: 1,
    bank: bank,
    // A yes or no only: the address itself can hold an account key.
    addedPage: saysAdded(location.pathname + location.hash.split('?')[0]),
    signIn: signIn,
    cutShort: cutShort,
    tree: ['body', 0, tidy(top)],
  }
}

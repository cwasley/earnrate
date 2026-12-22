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
var SKIP = /^(script|style|noscript|template|link|meta|head|select|option|input|textarea|object|embed|video|audio|canvas)$/
var LABELS = ['role', 'aria-label', 'aria-pressed', 'aria-checked', 'aria-selected', 'aria-current', 'title']
var PARTS = ['text', 'label', 'type', 'state', 'accessible-text']
var TILE_MARK = /^commerce-tile-(icon|button)(-?\d+)?$/
var STATUS_MARK = /^(?=[A-Za-z_-]{3,40}$)(?!.*(padd|address)).*(add|activat|enroll|check)/i

function bankOf(place) {
  if (place.protocol !== 'https:') return null
  var found = null
  Object.keys(BANKS).forEach(function (domain) {
    if (place.hostname === domain || place.hostname.slice(-domain.length - 1) === '.' + domain) found = BANKS[domain]
  })
  return found
}

// Same rules as Scrub in DealParser.swift, so nothing they drop reaches the extension.
function scrub(s) {
  return s
    .replace(/\b(?:https?:\/\/|www\.)\S+/gi, '')
    .replace(/\S+@\S+\.\S+/g, '')
    .replace(/\s*\b(?:ending|ends)\s+(?:in|with)\s+[.•*x…]*\s*\d{4,5}\b/gi, '')
    .replace(/[.•*x…]{2,}\s?-?\d{3,6}\b(?!%)/gi, '')
    .replace(/\b\d{2,6}(?:[ -]\d{2,6}){2,}\b/g, function (m) {
      return m.replace(/\D/g, '').length > 8 ? '' : m
    })
    .replace(/(\$\s?)?\d[\d,]*(?:\.\d+)?/g, function (m, dollar, at, all) {
      if (dollar || !/\d{4}/.test(m)) return m
      var before = all.slice(Math.max(0, at - 14), at)
      var after = all.slice(at + m.length, at + m.length + 6)
      var year = /^20[2-4]\d,?$/.test(m)
      if (year && /^-\d\d-\d\d/.test(after)) return m
      if (year && /(\d[/-]|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2},?\s+)?)$/i.test(before)) return m
      return ''
    })
}

function readPage() {
  var bank = bankOf(location)
  if (!bank) return { v: 1, bank: null }

  var elements = 0
  var chars = 0
  var cutShort = false
  var signIn = false

  function attrsOf(el, tag, visible) {
    var a = {}
    function put(name) {
      var v = el.getAttribute(name)
      if (v === null) return
      v = scrub(v).replace(/\s+/g, ' ').trim().slice(0, 300)
      if (v) a[name] = v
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
        if (tile) a.tile = a.tile && a.tile !== tile[1] ? 'both' : tile[1]
      })
      marks = marks.slice(1).filter(function (m) { return STATUS_MARK.test(m) }).slice(0, 4)
      if (marks.length) a.marks = marks.join(' ')
    }
    return Object.keys(a).length ? a : null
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
        line = scrub(line.replace(/\s+/g, ' ')).trim()
        if (line) { done.push(line); chars += line.length }
      })
    })
    return done
  }

  function walkKids(nodes, out, visible) {
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i]
      if (n.nodeType === 3) { if (visible) addText(out, n.nodeValue.replace(/\s+/g, ' ')) }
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
    var isPassword = tag === 'input' && el.getAttribute('type') === 'password'
    if (SKIP.test(tag) && !isPassword) return
    var cs = (el.ownerDocument.defaultView || window).getComputedStyle(el)
    if (cs.display === 'none') return
    var visible = cs.visibility === 'visible'
    if (isPassword) { signIn = signIn || visible; return }
    var a = attrsOf(el, tag, visible)
    var kids = []
    if (tag === 'svg') {
      if (a) out.push([tag, a, []])
      return
    }
    if (tag === 'iframe' || tag === 'frame') {
      var body = frameBody(el)
      if (body) walk(body, kids)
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
    if (!a && (cs.display === 'inline' || cs.display === 'contents')) {
      kids.forEach(function (k) { if (typeof k === 'string') addText(out, k); else out.push(k) })
      return
    }
    kids = tidy(kids)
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
    addedPage: /(^|[^a-z])(enrolled|activated|added)/i.test(location.pathname + location.hash.split('?')[0]),
    signIn: signIn,
    cutShort: cutShort,
    tree: ['body', 0, tidy(top)],
  }
}

/**
 * What `scripts/verify-fit.mjs` measures on one screen at one size. `measureFit` runs inside the page (Playwright
 * sends its source, so it may use nothing from outside itself) and returns every fault it finds, each with the rule,
 * the element and by how many pixels.
 *
 * It reads text by its line boxes (`Range.getClientRects`), not by element boxes, so a long word, a cut label and two
 * labels drawn over each other are found where the reader sees them. Text inside an `<svg>` is left out: chart labels
 * are placed by the chart's own code and have checks of their own (`verify-chart-tooltip-rows.mjs`).
 *
 * The rules, by the name a fault carries:
 * - `cut`: a line of text partly outside an ancestor that clips it (ellipsis, `overflow: hidden`, a line clamp). A
 *   line wholly outside is hidden on purpose (a closed panel, another page of a pager) and is not a fault.
 * - `field`: a field's value or placeholder wider than the field's content box, measured in the field's own font.
 * - `screen-edge`: a line of text running past the left or right edge of the screen.
 * - `card`: a line of text running past the box it sits in (the nearest ancestor with a background or a border).
 * - `overlap`: two texts drawn over each other, compared only within one layer (the page, or one fixed or sticky
 *   surface), since a pinned bar passes over the page by design.
 * - `word-break`: a word split across two lines anywhere but after a hyphen or a slash.
 * - `target`: a control under 44px tall, counting a tap area drawn by `::before` or `::after` as far as no `overflow`
 *   clips it. Something drawn over the control is not seen (`verify-tap-strips.mjs` presses the pairs it lists). A link inside
 *   running text is exempt, as WCAG exempts it; a checkbox or radio is judged by the label round it, which takes its
 *   tap, and by its own size where it is drawn too faint to see.
 * - `no-press`: a control that is drawn and neither disabled nor hidden from screen readers (a decoration), but lets a
 *   press through (`pointer-events: none`).
 * - `scroll-x`: a strip that scrolls sideways because its content is wider than it.
 * - `fade`: a strip showing the fade the app draws where there is more to scroll (it marks the strip with
 *   `data-more-before` or `data-more-after`). Any overflow counts, however small, since the fade then covers the end of
 *   what the strip holds.
 * - `keyboard` (from `measureKeyboard`): with a phone keyboard up, a sheet that cannot keep its title, the focused field
 *   and its main button within reach.
 * - `walk`: nothing was measured, or no control was, which is a fault of the check: every screen has one.
 *
 * `knownFaults.mjs` has one of each; a new rule gets its fault there.
 */

/** @typedef {{ rule: string, element: string, px: number, detail?: string }} Fault */

/**
 * @param {{ root: Element | null }} options `root` is what to measure, the page's body or an open sheet
 * @returns {Fault[]}
 */
export function measureFit(options) {
  /** @type {Fault[]} */
  const faults = []
  const vw = document.documentElement.clientWidth
  const round = (n) => Math.round(n * 10) / 10

  const root = options.root
  if (!root) return [{ rule: 'walk', element: 'screen', px: 0, detail: 'nothing to measure' }]

  const styleCache = new Map()
  const css = (el) => {
    let s = styleCache.get(el)
    if (!s) {
      s = getComputedStyle(el)
      styleCache.set(el, s)
    }
    return s
  }
  /** Inside a closed `<details>` and not its summary: laid out by some engines, drawn by none. */
  const folded = (el) => {
    for (let d = el.closest('details:not([open])'); d; d = d.parentElement?.closest('details:not([open])') ?? null) {
      const summary = d.querySelector(':scope > summary')
      if (!summary?.contains(el)) return true
    }
    return false
  }
  /**
   * Wholly outside an ancestor that clips it, such as a panel folded to no height. A strip that scrolls does not count:
   * what is scrolled out of its view is still there.
   */
  const clippedAway = (el) => {
    let box = el.getBoundingClientRect()
    const clips = (value) => value === 'hidden' || value === 'clip'
    const scrolls = (value) => value === 'auto' || value === 'scroll'
    // Past a strip that scrolls along an axis, nothing above clips along it: what the strip has scrolled out of view
    // is a scroll away, and where the strip happens to be scrolled (one that centres the section being read moves by
    // itself) must not decide whether it is measured.
    let scrollerX = false
    let scrollerY = false
    for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
      const s = css(e)
      const x = clips(s.overflowX) && !scrollerX
      const y = clips(s.overflowY) && !scrollerY
      scrollerX ||= scrolls(s.overflowX)
      scrollerY ||= scrolls(s.overflowY)
      if (!x && !y) continue
      const clip = e.getBoundingClientRect()
      box = {
        left: x ? Math.max(box.left, clip.left) : box.left,
        right: x ? Math.min(box.right, clip.right) : box.right,
        top: y ? Math.max(box.top, clip.top) : box.top,
        bottom: y ? Math.min(box.bottom, clip.bottom) : box.bottom,
      }
      if (box.right - box.left < 1 || box.bottom - box.top < 1) return true
    }
    return false
  }
  const shown = (
    el,
    { opacity = true } = {},
  ) => {
    if (folded(el)) return false
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: opacity, visibilityProperty: true })) return false
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
      const s = css(e)
      if (s.display === 'none' || s.visibility === 'hidden' || (opacity && s.opacity === '0')) return false
      if (e.hasAttribute('inert')) return false
    }
    return true
  }
  const clean = (text) => text.replace(/\s+/g, ' ').trim()
  const short = (text) => (text.length > 48 ? `${text.slice(0, 47)}…` : text)
  /** A name a person can find the element by: its role or tag, and its label or text. */
  const describe = (el) => {
    const role = el.getAttribute('role')
    const tag = el.tagName.toLowerCase()
    const name =
      el.getAttribute('aria-label') ??
      el.getAttribute('placeholder') ??
      (el instanceof HTMLSelectElement ? el.selectedOptions[0]?.textContent : null) ??
      el.textContent ??
      ''
    // A CSS module's class reads `_rowTitle_1a2b3_40` in development: its own name is what the code calls it.
    const local = [...el.classList].map((c) => /^_([A-Za-z][A-Za-z0-9]*)_[a-z0-9]+_\d+$/.exec(c)?.[1]).find(Boolean)
    return `${role ?? tag}${local ? `.${local}` : ''} "${short(clean(name))}"`
  }
  /** The nearest ancestor that clips or scrolls along an axis, and whether it scrolls. html and body only clip. */
  const clipperOn = (
    el,
    axis,
  ) => {
    for (let e = el; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      const value = axis === 'x' ? css(e).overflowX : css(e).overflowY
      if (value !== 'visible') return { el: e, scrolls: value === 'auto' || value === 'scroll' }
    }
    return null
  }
  /** The layer a box is drawn in: the nearest fixed or sticky ancestor, or the page. */
  const layerOf = (el) => {
    for (let e = el; e && e !== root.parentElement; e = e.parentElement) {
      const p = css(e).position
      if (p === 'fixed' || p === 'sticky') return e
    }
    return root
  }
  const isBoxed = (el) => {
    const s = css(el)
    if (s.display.startsWith('inline') || s.display === 'contents') return false
    const bg = s.backgroundColor
    if (bg && bg !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(bg)) return true
    return ['Top', 'Right', 'Bottom', 'Left'].some(
      (side) => parseFloat(s[`border${side}Width`]) > 0 && s[`border${side}Style`] !== 'none',
    )
  }
  const intersect = (
    a,
    b,
  ) => ({
    left: Math.max(a.left, b.left),
    right: Math.min(a.right, b.right),
    top: Math.max(a.top, b.top),
    bottom: Math.min(a.bottom, b.bottom),
  })
  const empty = (r) => r.right - r.left <= 0.5 || r.bottom - r.top <= 0.5
  /** An element's padding box, the area its overflow is clipped to. */
  const paddingBox = (el) => {
    const r = el.getBoundingClientRect()
    const s = css(el)
    return {
      left: r.left + parseFloat(s.borderLeftWidth),
      right: r.right - parseFloat(s.borderRightWidth),
      top: r.top + parseFloat(s.borderTopWidth),
      bottom: r.bottom - parseFloat(s.borderBottomWidth),
    }
  }

  // Every line of visible text in the scope, with what clips it along each axis.
  const lines = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.textContent || !node.textContent.trim()) continue
    const el = node.parentElement
    if (!el || el.closest('svg, script, style, noscript, template, option') || !shown(el)) continue
    const x = clipperOn(el, 'x')
    const y = clipperOn(el, 'y')
    range.selectNodeContents(node)
    const size = parseFloat(css(el).fontSize)
    const layer = layerOf(el)
    for (const rect of range.getClientRects()) {
      if (rect.width < 0.5) continue
      lines.push({ node, el, rect, size, layer, x, y })
    }
  }

  // cut, screen-edge, card
  /** @type {Map<string, Fault>} */
  const worst = new Map()
  const note = (fault) => {
    const key = `${fault.rule} ${fault.element}`
    const had = worst.get(key)
    if (!had || had.px < fault.px) worst.set(key, fault)
  }
  for (const line of lines) {
    const { x, y } = line
    // Vertically a line is judged by its font size around its middle: the box a range reports is the font's whole
    // height, which pokes past a single line whose line height is shorter, as every line here is (1.2 against 1.37).
    const mid = (line.rect.top + line.rect.bottom) / 2
    const half = Math.min(line.size / 2, line.rect.height / 2)
    const rect = { left: line.rect.left, right: line.rect.right, top: mid - half, bottom: mid + half }
    let visible = rect
    let cut = 0
    let wholly = false
    // A box of a pixel or none: text kept for screen readers only, placed and clipped away on purpose, or a label
    // squeezed to nothing, which is the worst cut there is and counts as one the width of its text.
    const tiny = (c) => {
      const r = c.el.getBoundingClientRect()
      return r.width < 2 || r.height < 2
    }
    const forReaders = (c) => {
      const s = css(c.el)
      return s.position === 'absolute' || s.position === 'fixed' || s.clip !== 'auto' || s.clipPath !== 'none'
    }
    const squeezed = [x, y].find((c) => c && tiny(c))
    if (squeezed) {
      if (!forReaders(squeezed)) note({ rule: 'cut', element: describe(line.el), px: round(rect.right - rect.left) })
      continue
    }
    // A sideways clip as wide as the screen (the app's frame, a phone sheet) is the screen's own edge: text it hides is
    // text past the screen, not a cut, and a line wholly beyond it is a line nobody can read.
    const screenWide = (box) => box.left <= 0.5 && box.right >= vw - 0.5
    // A line in a strip that scrolls is judged by its own box along that axis, wherever the strip is scrolled: what it
    // has scrolled out of view is a scroll away, not hidden, and scroll-x reports the strip itself.
    if (x && !x.scrolls) {
      const box = paddingBox(x.el)
      visible = { ...visible, left: Math.max(visible.left, box.left), right: Math.min(visible.right, box.right) }
      const over = Math.max(rect.right - box.right, box.left - rect.left)
      if (screenWide(box) && over > 0) {
        note({ rule: 'screen-edge', element: describe(line.el), px: round(Math.max(rect.right - vw, -rect.left)) })
      } else if (visible.right - visible.left <= 0.5) wholly = true
      else cut = Math.max(cut, over)
    }
    if (y && !y.scrolls) {
      const box = paddingBox(y.el)
      visible = { ...visible, top: Math.max(visible.top, box.top), bottom: Math.min(visible.bottom, box.bottom) }
      if (visible.bottom - visible.top <= 0.5) wholly = true
      else cut = Math.max(cut, rect.bottom - box.bottom, box.top - rect.top)
    }
    if (visible.right - visible.left <= 0.5) wholly = true
    line.visible = wholly ? null : visible
    if (wholly) continue
    if (cut > 0) note({ rule: 'cut', element: describe(line.el), px: round(cut) })
    if (!x) {
      const past = Math.max(rect.right - vw, -rect.left)
      if (past > 0) note({ rule: 'screen-edge', element: describe(line.el), px: round(past) })
    }
    // Past its card: the nearest box with a background or a border, whatever clips further up. A clip or a scroller
    // inside the card, or the card itself clipping, makes it a cut or a scroll instead, reported as such.
    for (let e = line.el; e && e !== root.parentElement; e = e.parentElement) {
      if (!isBoxed(e)) continue
      if (x && (x.el === e || e.contains(x.el))) break
      const box = e.getBoundingClientRect()
      const over = Math.max(rect.right - box.right, box.left - rect.left)
      if (over > 0) note({ rule: 'card', element: `${describe(line.el)} in ${describe(e)}`, px: round(over) })
      break
    }
  }

  // overlap: each line's core is its font size around the middle of its box, so lines of one paragraph, whose boxes
  // touch where the line height is shorter than the font's own, are not counted as drawn over each other.
  const scrollerOf = (line) => (line.x?.scrolls ? line.x.el : null) ?? (line.y?.scrolls ? line.y.el : null)
  const cores = lines
    .filter((line) => line.visible)
    .map((line) => ({ ...line, core: line.visible }))
    .filter((line) => !empty(line.core))
    .sort((a, b) => a.core.top - b.core.top)
  for (let i = 0; i < cores.length; i++) {
    const a = cores[i]
    for (let j = i + 1; j < cores.length && cores[j].core.top < a.core.bottom; j++) {
      const b = cores[j]
      if (a.node === b.node || a.layer !== b.layer) continue
      // Content that scrolls passes under what sits over its strip (an arrow, a fade) by design; the strip itself is
      // reported by scroll-x when its content does not fit.
      if (scrollerOf(a) !== scrollerOf(b)) continue
      const both = intersect(a.core, b.core)
      const w = both.right - both.left
      const h = both.bottom - both.top
      if (w > 1 && h > 1) {
        const [first, second] = [describe(a.el), describe(b.el)].sort()
        note({ rule: 'overlap', element: `${first} and ${second}`, px: round(Math.min(w, h)) })
      }
    }
  }

  // word-break
  const checkedNodes = new Set()
  for (const line of lines) {
    if (!line.visible || checkedNodes.has(line.node)) continue
    checkedNodes.add(line.node)
    const node = line.node
    range.selectNodeContents(node)
    const tops = new Set([...range.getClientRects()].filter((r) => r.width >= 0.5).map((r) => Math.round(r.top)))
    if (tops.size < 2) continue
    const text = node.textContent ?? ''
    for (const match of text.matchAll(/\S{2,}/g)) {
      const start = match.index
      let previousTop = null
      for (let k = 0; k < match[0].length; k++) {
        range.setStart(node, start + k)
        range.setEnd(node, start + k + 1)
        const r = range.getClientRects()[0]
        if (!r) continue
        if (previousTop !== null && r.top > previousTop + 2) {
          const before = match[0][k - 1]
          if (!'-/\u2013\u2014\u00ad'.includes(before)) {
            note({ rule: 'word-break', element: describe(line.el), px: 0, detail: short(match[0]) })
          }
          break
        }
        previousTop = r.top
      }
    }
  }

  // field
  const canvas = document.createElement('canvas').getContext('2d')
  const textWidth = (
    text,
    s,
  ) => {
    canvas.font = `${s.fontStyle} ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`
    const spacing = parseFloat(s.letterSpacing) || 0
    return canvas.measureText(text).width + spacing * text.length
  }
  const TEXT_INPUTS = new Set(['text', 'search', 'email', 'tel', 'url', 'number', 'password', ''])
  for (const field of root.querySelectorAll('input, select')) {
    if (!shown(field) || clippedAway(field)) continue
    const s = css(field)
    let text = ''
    if (field instanceof HTMLInputElement) {
      if (!TEXT_INPUTS.has(field.type)) continue
      text = field.value || field.placeholder
    } else if (field instanceof HTMLSelectElement) {
      // A native arrow takes room the style does not say; only a drawn select has a known content box.
      if (s.appearance !== 'none' && s.webkitAppearance !== 'none') continue
      text = field.selectedOptions[0]?.textContent ?? ''
    }
    if (!text.trim()) continue
    const content = field.clientWidth - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight)
    const over = textWidth(text, s) - content
    if (over > 0) note({ rule: 'field', element: describe(field), px: round(over), detail: short(text) })
  }

  // target
  const CONTROLS =
    'button, a[href], select, textarea, summary, input:not([type="hidden"]), [role="button"], [role="tab"], [role="radio"], [role="checkbox"], [role="switch"], [role="menuitem"], [role="option"], [role="link"]'
  /**
   * How far up and down something positioned in `holder` reaches before an `overflow` clips it. A box that scrolls cuts
   * it at the ends of what it holds, and nothing above that box counts, as in `clippedAway`: what is past a clip further
   * up is a scroll away. One that holds no more than it shows cannot bring anything back, so it is a clip like another.
   */
  const unclipped = (holder) => {
    let top = -Infinity
    let bottom = Infinity
    let pastStatic = false
    for (let e = holder; e && e !== document.body && e !== document.documentElement; e = e.parentElement) {
      const s = css(e)
      // An absolutely placed box is not clipped by what lies between it and the box it is placed in.
      if (pastStatic && s.position === 'static') continue
      pastStatic = s.position === 'absolute'
      if (s.overflowY !== 'visible') {
        const box = paddingBox(e)
        const scrolls = /auto|scroll/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 1
        const start = scrolls ? box.top - e.scrollTop : box.top
        top = Math.max(top, start)
        bottom = Math.min(bottom, scrolls ? start + e.scrollHeight : box.bottom)
        if (scrolls) break
      }
      if (s.position === 'fixed') break
    }
    return { top, bottom }
  }
  const pseudoReach = (
    el,
    base,
  ) => {
    let top = base.top
    let bottom = base.bottom
    for (const which of ['::before', '::after']) {
      const p = getComputedStyle(el, which)
      if (p.content === 'none' || p.position !== 'absolute' || p.pointerEvents === 'none') continue
      let cb = el
      while (cb && cb !== document.body && css(cb).position === 'static') cb = cb.parentElement
      if (!cb) continue
      const box = cb.getBoundingClientRect()
      const t = parseFloat(p.top)
      const b = parseFloat(p.bottom)
      const h = parseFloat(p.height)
      const pTop = Number.isFinite(t)
        ? box.top + t
        : Number.isFinite(b) && Number.isFinite(h)
          ? box.bottom - b - h
          : null
      const pBottom = Number.isFinite(b) ? box.bottom - b : pTop !== null && Number.isFinite(h) ? pTop + h : null
      if (pTop !== null && pBottom !== null) {
        const within = unclipped(cb)
        top = Math.min(top, Math.max(pTop, within.top))
        bottom = Math.max(bottom, Math.min(pBottom, within.bottom))
      }
    }
    return bottom - top
  }
  const inSideScroller = (el) => {
    for (let e = el.parentElement; e && e !== document.body; e = e.parentElement) {
      if (/auto|scroll/.test(css(e).overflowX) && e.scrollWidth > e.clientWidth + 1) return true
    }
    return false
  }
  let controls = 0
  for (const control of root.querySelectorAll(CONTROLS)) {
    if (control.closest('svg')) continue
    let target = control
    const s = css(control)
    if (control instanceof HTMLInputElement && (control.type === 'checkbox' || control.type === 'radio')) {
      // Unless it is there but too faint to see. One hidden altogether has a label that draws its state instead.
      const opacity = Number(s.opacity)
      if (opacity === 0 || opacity >= 0.5) target = control.closest('label') ?? control
    }
    if (control instanceof HTMLAnchorElement && s.display === 'inline') {
      const parent = control.parentElement
      const others = parent ? [...parent.childNodes].some((n) => n !== control && (n.textContent ?? '').trim()) : false
      if (others) continue
    }
    // Opacity is not asked: a see-through select laid over a chip is still where the finger lands.
    const r = target.getBoundingClientRect()
    if (!shown(target, { opacity: false }) || r.width < 2 || r.height < 2) continue
    // A control past the screen's edge, even one a clip hides altogether, unless a strip it sits in scrolls to it.
    const past = Math.max(r.right - vw, -r.left)
    if (past > 1 && !inSideScroller(target)) note({ rule: 'screen-edge', element: describe(control), px: round(past) })
    if (clippedAway(target)) continue
    controls++
    // One that takes no tap has no area to judge. That is right for one that is off or not drawn (the hidden colour input
    // that a swatch opens); any other looks like a control and does nothing.
    if (css(target).pointerEvents === 'none') {
      const off = control.matches(':disabled') || control.closest('[aria-disabled="true"], [aria-hidden="true"]')
      if (!off && shown(target)) note({ rule: 'no-press', element: describe(target), px: 0 })
      continue
    }
    const reach = pseudoReach(target, r)
    if (reach < 43.5) note({ rule: 'target', element: describe(control), px: round(44 - reach) })
  }
  if (!controls) note({ rule: 'walk', element: 'controls', px: 0, detail: 'no control was measured' })

  // scroll-x
  for (const el of root.querySelectorAll('*')) {
    if (el.closest('svg')) continue
    const s = css(el)
    if (!/auto|scroll/.test(s.overflowX)) continue
    const over = el.scrollWidth - el.clientWidth
    if (over > 1 && shown(el)) note({ rule: 'scroll-x', element: describe(el), px: round(over) })
  }

  // fade
  for (const strip of root.querySelectorAll('[data-more-before], [data-more-after]')) {
    if (!shown(strip)) continue
    note({ rule: 'fade', element: describe(strip), px: round(Math.max(strip.scrollWidth - strip.clientWidth, 1)) })
  }

  faults.push(...worst.values())
  return faults
}

/**
 * With the visible height cut to a keyboard's leftover and `field` focused, what a person cannot reach: the top of the
 * sheet (its title), the field itself, or the main button, which counts as reachable when scrolling its own sheet
 * brings it into view. Runs in the page.
 *
 * @param {{ field: Element, main: Element | null }} handles
 * @returns {Fault[]}
 */
export function measureKeyboard({ field, main }) {
  const vh = window.visualViewport?.height ?? window.innerHeight
  const vw = document.documentElement.clientWidth
  const round = (n) => Math.round(n * 10) / 10
  const name = (el) =>
    `${el.getAttribute('role') ?? el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 48)}"`
  const offBy = (el) => {
    const r = el.getBoundingClientRect()
    return Math.max(-r.top, r.bottom - vh, -r.left, r.right - vw, 0)
  }
  /** What is out of reach, and by how much. */
  const out = []
  const dialog = field.closest('[role="dialog"], [role="alertdialog"]')
  const title = dialog?.querySelector('h1, h2, h3, [role="heading"]') ?? null
  if (title && offBy(title) > 1) out.push(['title', offBy(title)])
  if (offBy(field) > 1) out.push([`field ${name(field)}`, offBy(field)])
  if (main && offBy(main) > 1) {
    const scrollers = []
    for (let e = main.parentElement; e && dialog?.contains(e); e = e.parentElement) {
      if (/auto|scroll/.test(getComputedStyle(e).overflowY)) scrollers.push([e, e.scrollTop])
    }
    const pageAt = [window.scrollX, window.scrollY]
    main.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const after = offBy(main)
    for (const [e, top] of scrollers) e.scrollTop = top
    window.scrollTo(pageAt[0], pageAt[1])
    if (after > 1) out.push([`button ${name(main)}`, after])
  }
  // One fault for the sheet, whichever part is out: which one it is can turn on a frame of scrolling.
  if (!out.length) return []
  const sheet = dialog ? name(dialog) : 'page'
  const detail = out.map(([what, px]) => `${what} ${round(px)}px out`).join(', ')
  return [{ rule: 'keyboard', element: sheet, px: round(Math.max(...out.map(([, px]) => px))), detail }]
}

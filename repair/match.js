// locator-repair: find the element a broken locator meant, on the changed page.
//
// Plain script like src/locators.js (load that first): defines
// globalThis.LocatorRepair. A fingerprint is taken from the element while the
// locator still worked (the last passing run). On the changed page every
// element is scored against it, and the best is accepted only when it's both
// close enough and clearly ahead of the next one. A wrong repair is worse than
// none: it makes a test pass while pointing at the wrong thing, so when in
// doubt this refuses, and the test fails as it should.
(function (root) {
  "use strict";
  const L = root.LocatorLens;

  const ACCEPT = 0.6; // the best match must score at least this (0 to 1)
  const MARGIN = 0.15; // and beat the runner-up by at least this

  const words = (s) => (s || "").toLowerCase().match(/[a-z0-9]+/g) || [];
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();

  function overlap(a, b) {
    const x = new Set(words(a));
    const y = new Set(words(b));
    if (!x.size && !y.size) return null; // nothing to compare
    if (!x.size || !y.size) return 0;
    let shared = 0;
    for (const w of x) if (y.has(w)) shared += 1;
    return shared / (x.size + y.size - shared);
  }

  // The nearest heading before the element, and the landmark it's in: where it is.
  function context(el) {
    let landmark = null;
    for (let p = el.parentElement; p; p = p.parentElement) {
      const role = L.getRole(p);
      if (["form", "dialog", "navigation", "main", "banner", "contentinfo", "region", "complementary"].includes(role)) {
        landmark = role + ":" + clean(L.accessibleName(p)).toLowerCase();
        break;
      }
    }
    let heading = null;
    const all = Array.from(el.ownerDocument.querySelectorAll("h1,h2,h3,h4,h5,h6,[role=heading]"));
    for (const h of all) {
      if (h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) heading = clean(h.textContent);
    }
    return { landmark, heading };
  }

  function fingerprint(el) {
    const { landmark, heading } = context(el);
    return {
      tag: el.tagName.toLowerCase(),
      role: L.getRole(el),
      name: clean(L.accessibleName(el)),
      text: clean(el.textContent).slice(0, 120),
      testid: el.getAttribute("data-testid"),
      type: el.getAttribute("type"),
      placeholder: el.getAttribute("placeholder"),
      href: el.getAttribute("href"),
      landmark,
      heading,
    };
  }

  // Each clue: its weight, and how alike the two values are (0 to 1), or null
  // when neither element has it (then it doesn't count either way).
  function score(fp, el) {
    const other = fingerprint(el);
    const same = (a, b) => (a == null && b == null ? null : a === b ? 1 : 0);
    const clues = [
      [4, overlap(fp.name, other.name)],
      [3, fp.role && other.role ? (fp.role === other.role ? 1 : similarRoles(fp.role, other.role)) : null],
      [3, fp.testid || other.testid ? same(fp.testid, other.testid) : null],
      [2, fp.placeholder || other.placeholder ? overlap(fp.placeholder, other.placeholder) : null],
      [2, fp.landmark || other.landmark ? same(fp.landmark, other.landmark) : null],
      [1.5, fp.heading || other.heading ? overlap(fp.heading, other.heading) : null],
      [1.5, fp.href || other.href ? same(fp.href, other.href) : null],
      [1, overlap(fp.text, other.text)],
      [1, same(fp.tag, other.tag)],
      [0.5, fp.type || other.type ? same(fp.type, other.type) : null],
    ];
    let got = 0;
    let possible = 0;
    for (const [weight, value] of clues) {
      if (value === null) continue;
      got += weight * value;
      possible += weight;
    }
    // Without a single word of its name in common, it isn't the same control:
    // a renamed button keeps some of its meaning, a different one doesn't.
    if (fp.name && other.name && overlap(fp.name, other.name) === 0 && fp.testid !== other.testid) {
      got *= 0.5;
    }
    return possible ? got / possible : 0;
  }

  // A link that became a button, or a textbox that became a searchbox, is the same control.
  function similarRoles(a, b) {
    const groups = [["link", "button", "menuitem", "tab"], ["textbox", "searchbox", "combobox"], ["checkbox", "switch", "radio"]];
    return groups.some((g) => g.includes(a) && g.includes(b)) ? 0.6 : 0;
  }

  function candidates(doc) {
    // Elements with a role, a test id or a placeholder: what a test targets.
    return Array.from(doc.querySelectorAll("*")).filter(
      (el) => !L.isHidden(el)
        && (L.getRole(el) || el.hasAttribute("data-testid") || el.hasAttribute("placeholder")),
    );
  }

  // others: fingerprints of the other elements on the old page. An element on
  // the new page that matches one of them better is still that element, not
  // the one that went missing: "Delete card" isn't a renamed "Delete account"
  // when "Delete card" was there all along.
  function rank(doc, fp, others = []) {
    return L.withCache(() =>
      candidates(doc)
        .map((el) => ({ el, score: score(fp, el) }))
        .filter(({ el, score: s }) => !others.some((o) => score(o, el) > s))
        .sort((a, b) => b.score - a.score),
    );
  }

  function fingerprintAll(doc, except) {
    return L.withCache(() => candidates(doc).filter((el) => el !== except).map(fingerprint));
  }

  // Returns { el, score, runnerUp } for a confident match, or { refused, reason, ... }.
  function find(doc, fp, others = []) {
    const ranked = rank(doc, fp, others);
    const [best, next] = ranked;
    const runnerUp = next ? next.score : 0;
    if (!best || best.score < ACCEPT) {
      return { refused: true, reason: "nothing on the page is close enough: it may really be gone", score: best ? best.score : 0, runnerUp };
    }
    if (best.score - runnerUp < MARGIN) {
      return { refused: true, reason: "two elements match about equally: a guess could pick the wrong one", score: best.score, runnerUp };
    }
    return { el: best.el, score: best.score, runnerUp };
  }

  root.LocatorRepair = { fingerprint, fingerprintAll, score, rank, find, ACCEPT, MARGIN };
})(globalThis);

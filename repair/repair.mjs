// Repair a Playwright locator that a UI change broke, or refuse to.
//
//   import { repair } from "./repair/repair.mjs";
//   const result = await repair(browser, { before, after, locator });
//
// before and after are the page as it was (where the locator worked) and as it
// is now, as URLs or HTML. locator is the test's own code, such as
// 'page.getByRole("button", { name: "Sign in" })'. The result:
//
//   { status: "still works" }                  nothing to repair
//   { status: "repaired", locator, score }     a replacement, proven to find
//                                              exactly the element that was meant
//   { status: "refused", reason, score }       gone, or too close to call: let
//                                              the test fail, a person decides
//   { status: "broken before" }                the old locator didn't find one
//                                              element even on the old page
import { readFileSync } from "node:fs";

const here = new URL(".", import.meta.url);
const ENGINE = [
  readFileSync(new URL("../src/locators.js", here), "utf8"),
  readFileSync(new URL("match.js", here), "utf8"),
].join("\n");

// The test's own locator code, run against a page. It comes from the user's
// own test file, so it's as trusted as running their tests.
function locate(page, code) {
  return new Function("page", `"use strict"; return (${code});`)(page);
}

async function open(browser, source) {
  const page = await browser.newPage();
  if (/^(https?|file):/.test(source)) await page.goto(source);
  else await page.setContent(source);
  await page.addScriptTag({ content: ENGINE });
  return page;
}

export async function repair(browser, { before, after, locator }) {
  const old = await open(browser, before);
  const now = await open(browser, after);
  try {
    const was = locate(old, locator);
    if ((await was.count()) !== 1) return { status: "broken before" };
    const fp = await was.evaluate((el) => globalThis.LocatorRepair.fingerprint(el));
    const others = await was.evaluate((el) => globalThis.LocatorRepair.fingerprintAll(document, el));

    if ((await locate(now, locator).count()) === 1) {
      // Still finds one element. Is it the same one? A locator that now finds
      // something else (a reused name) needs a person, not a quiet pass.
      const stillSame = await locate(now, locator).evaluate(
        (el, fp) => globalThis.LocatorRepair.score(fp, el) >= globalThis.LocatorRepair.ACCEPT,
        fp,
      );
      return stillSame ? { status: "still works" } : { status: "refused", reason: "it now finds a different element" };
    }

    const found = await now.evaluateHandle(
      ([fp, others]) => globalThis.LocatorRepair.find(document, fp, others),
      [fp, others],
    );
    const refused = await found.evaluate((r) => (r.refused ? { reason: r.reason, score: r.score, runnerUp: r.runnerUp } : null));
    if (refused) return { status: "refused", ...refused };

    const target = await found.evaluateHandle((r) => r.el);
    const { score, runnerUp } = await found.evaluate((r) => ({ score: r.score, runnerUp: r.runnerUp }));
    // The locator-lens ranking picks the most robust locator for the element.
    const options = await target.evaluate((el) =>
      globalThis.LocatorLens.suggest(el).filter((o) => o.matches === 1).map((o) => o.playwright),
    );
    // Proof: the new locator must find exactly this element, on the new page.
    for (const code of options) {
      const candidate = locate(now, code);
      if ((await candidate.count()) !== 1) continue;
      const same = await candidate.evaluate((el, t) => el === t, target);
      if (same) return { status: "repaired", locator: code, score, runnerUp };
    }
    return { status: "refused", reason: "found it, but no locator finds it alone", score };
  } finally {
    await old.close();
    await now.close();
  }
}

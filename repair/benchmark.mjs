// Score locator repair on planted UI refactors (repair/cases.json).
//
// A repaired locator scores only if it finds exactly the element marked
// data-meant on the changed page. The worst outcome is a wrong repair: a test
// that goes green while pointing at the wrong thing. That fails the run
// outright. A refusal where a repair was expected is reported as a miss.
//
//   node repair/benchmark.mjs        (PW_CHANNEL=chrome to use installed Chrome)
import { readFileSync } from "node:fs";
import { chromium } from "@playwright/test";
import { repair } from "./repair.mjs";

const cases = JSON.parse(readFileSync(new URL("cases.json", import.meta.url), "utf8"));
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });

let wrong = 0;
let missed = 0;
let unexpected = 0;
const rows = [];
for (const c of cases) {
  const result = await repair(browser, c);
  let verdict = result.status === c.expect ? "as expected" : "unexpected";
  if (result.status === "repaired") {
    const page = await browser.newPage();
    await page.setContent(c.after);
    const hit = await new Function("page", `return (${result.locator});`)(page)
      .evaluate((el) => el.hasAttribute("data-meant"));
    await page.close();
    if (!hit) verdict = "WRONG ELEMENT";
  }
  if (verdict === "WRONG ELEMENT") wrong += 1;
  else if (c.expect === "repaired" && result.status === "refused") missed += 1;
  else if (verdict === "unexpected") unexpected += 1;
  rows.push({ c, result, verdict });
}
await browser.close();

for (const { c, result, verdict } of rows) {
  const detail = result.locator ?? result.reason ?? "";
  const score = result.score === undefined ? "" : ` (${result.score.toFixed(2)} vs ${(result.runnerUp ?? 0).toFixed(2)})`;
  console.log(`${verdict.padEnd(13)} ${c.name.padEnd(36)} ${result.status}${score}  ${detail}`);
}
const repaired = rows.filter((r) => r.result.status === "repaired" && r.verdict === "as expected").length;
const shouldRepair = cases.filter((c) => c.expect === "repaired").length;
const refused = rows.filter((r) => r.c.expect === "refused" && r.result.status === "refused").length;
const shouldRefuse = cases.filter((c) => c.expect === "refused").length;
console.log(
  `\nRepaired ${repaired} of ${shouldRepair}, refused ${refused} of ${shouldRefuse} that should be, ` +
    `${wrong} wrong repairs, ${missed} missed, ${unexpected} other surprises.`,
);
process.exitCode = wrong || missed || unexpected ? 1 : 0;

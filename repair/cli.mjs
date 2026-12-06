#!/usr/bin/env node
// Repair a broken locator in a spec file, keeping the change only if the test passes.
//
//   node repair/cli.mjs --spec tests/checkout.spec.ts \
//     --locator "page.getByRole('button', { name: 'Sign in' })" \
//     --before http://localhost:4300/signin --after http://localhost:5173/signin \
//     --verify "npx playwright test tests/checkout.spec.ts"
//
// before is the page where the locator worked (the main branch's preview, or
// the last passing run); after is the page now. The spec is changed only when
// repair() finds the element with confidence AND the verify command passes
// with the new locator; otherwise the file is left exactly as it was.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";
import { repair } from "./repair.mjs";

const { values: args } = parseArgs({
  options: {
    spec: { type: "string" },
    locator: { type: "string" },
    before: { type: "string" },
    after: { type: "string" },
    verify: { type: "string" },
  },
});
for (const name of ["spec", "locator", "before", "after", "verify"]) {
  if (!args[name]) {
    console.error(`--${name} is required`);
    process.exit(2);
  }
}

const original = readFileSync(args.spec, "utf8");
const uses = original.split(args.locator).length - 1;
if (uses === 0) {
  console.error(`The locator isn't in ${args.spec} as written.`);
  process.exit(2);
}

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });
const result = await repair(browser, args);
await browser.close();

if (result.status !== "repaired") {
  console.log(`No change: ${result.status}${result.reason ? ` (${result.reason})` : ""}.`);
  process.exit(result.status === "still works" ? 0 : 1);
}

writeFileSync(args.spec, original.split(args.locator).join(result.locator));
// The user's own test command, as they'd type it.
const run = spawnSync(args.verify, { shell: true, stdio: "inherit" });
if (run.status !== 0) {
  writeFileSync(args.spec, original);
  console.log(`Found ${result.locator}, but the test still fails with it: left the spec as it was.`);
  process.exit(1);
}
console.log(`Repaired ${uses} use(s) in ${args.spec}:\n  - ${args.locator}\n  + ${result.locator}`);
console.log(`(score ${result.score.toFixed(2)}, next best ${(result.runnerUp ?? 0).toFixed(2)}; the test passes)`);

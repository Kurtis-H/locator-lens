// The whole loop on a real spec: the demo test fails after "Sign in" became
// "Log in"; the CLI finds the button, patches the spec, and keeps the patch
// only because the test then passes. Runs on a copy; the demo is unchanged.
import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const demo = new URL("demo/", import.meta.url).pathname;
// Inside the repo (git-ignored), so the copy finds node_modules.
const dir = mkdtempSync(new URL(".demo-run-", import.meta.url).pathname);
cpSync(demo, dir, { recursive: true });
writeFileSync(
  join(dir, "playwright.config.mjs"),
  `export default { testDir: ${JSON.stringify(dir)}, testMatch: "*.spec.mjs", reporter: "line",
    use: { channel: process.env.PW_CHANNEL || undefined } };\n`,
);
const after = pathToFileURL(join(dir, "after.html")).href;
const env = { ...process.env, DEMO_PAGE: after };
const test = `npx playwright test --config ${join(dir, "playwright.config.mjs")}`;

const fail = (why) => {
  console.error(`FAIL: ${why}`);
  process.exit(1);
};

if (spawnSync(test, { shell: true, env, stdio: "ignore" }).status === 0) fail("the demo test should fail first");
const spec = join(dir, "signin.spec.mjs");
const run = spawnSync(
  process.execPath,
  [
    new URL("cli.mjs", import.meta.url).pathname,
    "--spec", spec,
    "--locator", "page.getByRole('button', { name: 'Sign in' })",
    "--before", pathToFileURL(join(dir, "before.html")).href,
    "--after", after,
    "--verify", test,
  ],
  { env, encoding: "utf8" },
);
process.stdout.write(run.stdout);
if (run.status !== 0) fail(`the CLI failed:\n${run.stderr}`);
if (!readFileSync(spec, "utf8").includes("page.getByRole('button', { name: 'Log in' })")) fail("the spec wasn't patched");
if (spawnSync(test, { shell: true, env, stdio: "ignore" }).status !== 0) fail("the patched test doesn't pass");
console.log("OK: repaired, verified, and the patched test passes.");

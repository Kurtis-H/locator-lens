import { expect, test } from "@playwright/test";

// Points at the page under test; the CLI check serves the changed one.
test("signing in says welcome", async ({ page }) => {
  await page.goto(process.env.DEMO_PAGE);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator("output")).toHaveText("Welcome back");
});

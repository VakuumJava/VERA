import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

test("deobfuscation report proves an opaque predicate and dead block", async ({
  page,
  request,
}) => {
  const engines = await (
    await request.get("/api/engines", {
      headers: { "X-VERA-Client": "workbench" },
    })
  ).json();
  test.skip(
    !engines.some(
      (e: { id: string; status: string }) =>
        e.id === "ida" && e.status === "available",
    ),
    "IDA unavailable",
  );
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/");
  await button(page, "New project").first().click();
  await page.getByLabel("Project name").fill("Deobf " + Date.now());
  await button(page, "Create project").click();
  await expect(page.getByLabel("Choose binary file")).toBeEnabled();
  await page
    .getByLabel("Choose binary file")
    .setInputFiles(resolve("tests/fixtures/bin/transform-O0"));
  await page
    .getByRole("button", { name: /ƒ opaque / })
    .click({ timeout: 240_000 });
  await expect(page.locator(".explorer-meta .status")).toContainText("ready", {
    timeout: 240_000,
  });
  await page.getByLabel("Readable pseudocode").waitFor({ timeout: 90_000 });
  await page.getByRole("tab", { name: "DEOBF", exact: true }).click();
  const pane = page.locator(".clean-pane");
  await expect(pane.locator(".analysis-note strong")).toHaveText(
    "Deobfuscation report",
  );
  await expect(pane.locator(".deobf-summary")).toContainText(
    "opaque predicates",
  );
  const predicate = pane
    .getByRole("region", { name: "Opaque predicates" })
    .locator(".deobf-card");
  await expect(predicate).toHaveCount(1, { timeout: 60_000 });
  await expect(predicate.locator(".deobf-condition")).toContainText("== 0");
  await expect(predicate.locator(".deobf-outcome")).toContainText(
    "Always nonzero",
  );
  await expect(
    pane.getByRole("region", { name: "Unreachable blocks" }),
  ).toContainText("Only reachable through an opaque edge");
  await expect(
    pane.getByRole("region", { name: "State-machine dispatchers" }),
  ).toContainText("No loop-carried constant dispatcher");
  expect(errors).toEqual([]);
});

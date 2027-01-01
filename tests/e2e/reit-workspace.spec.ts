import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

test("RAW and Assembly send just the selection to REIT and restore its position", async ({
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
  const submitted: { source: string; start_line: number; mode: string }[] = [];
  let runs = 0;
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("request", (r) => {
    const path = new URL(r.url()).pathname;
    if (path === "/api/reit" && r.method() === "POST")
      submitted.push(r.postDataJSON());
    if (path === "/api/solver/run") runs++;
  });
  await page.goto("/");
  await button(page, "New project").first().click();
  await page.getByLabel("Project name").fill("Selections " + Date.now());
  await button(page, "Create project").click();
  await expect(page.getByLabel("Choose binary file")).toBeEnabled();
  await page
    .getByLabel("Choose binary file")
    .setInputFiles(resolve("tests/fixtures/bin/transform-O0"));
  await expect(page.locator(".explorer-meta .status")).toContainText("ready", {
    timeout: 240000,
  });
  await page.getByRole("button", { name: /ƒ transform_byte / }).click();
  await expect(page.getByLabel("Readable pseudocode")).toContainText("0x53");
  await page.getByRole("tab", { name: "RAW", exact: true }).click();
  const begin = button(page, "Send RAW selection to REIT");
  const token = page
    .locator(".monaco-container .raw-inspectable")
    .filter({ hasText: /^0x53$/i })
    .first();
  await expect(token).toBeVisible();
  await expect(begin).toBeDisabled();
  await token.click();
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await expect(begin).toBeEnabled();
  await begin.click();
  const origin = page.locator(".reit-file");
  const output = page.getByLabel("Known output", { exact: true });
  const result = button(page, "Copy recovered value");
  const back = button(page, "Back to the original listing");
  await expect(origin).toContainText("transform_byte · RAW");
  await expect(page.getByLabel("Word width")).toHaveValue("8");
  await output.fill("0x23");
  await expect(result).toHaveText("0x41");
  expect(submitted.at(-1)?.source).toMatch(/^\s*return .*0x53.*0x11.*;$/i);
  const firstLine = submitted.at(-1)!.start_line;
  expect(firstLine).toBeGreaterThan(1);
  await expect(page.locator(".reit-line")).toHaveText([
    "L" + firstLine,
    "L" + firstLine,
  ]);
  await back.click();
  await expect(begin).toBeEnabled();
  await page.keyboard.press("Control+Shift+Enter");
  await expect(origin).toBeVisible();
  await expect(origin).toContainText("transform_byte · RAW");
  await expect(output).toHaveValue("");
  await back.click();
  await page
    .getByRole("tab", { name: "Assembly", exact: true })
    .first()
    .click();
  const rows = page.locator(".assembly-list tr");
  await rows.filter({ hasText: /XOR EAX,\s*0x53/i }).click();
  await rows
    .filter({ hasText: /ADD EAX,\s*0x11/i })
    .click({ modifiers: ["Shift"] });
  const selected = page.locator(".assembly-list tr[aria-selected=true]");
  await expect(selected).toHaveCount(2);
  const addresses = await selected.locator("button").allTextContents();
  const index = Number(await selected.first().getAttribute("data-index"));
  await button(page, "Send selected instructions to REIT").click();
  await expect(origin).toContainText("transform_byte · Assembly");
  await output.fill("0x23");
  await expect(result).toHaveText("0x00000041");
  await expect(page.locator(".reit-line")).toHaveText([
    "L" + (index + 2),
    "L" + (index + 1),
  ]);
  await expect(page.locator(".reit-step small")).toContainText([
    addresses[1],
    addresses[0],
  ]);
  expect(submitted.at(-1)?.source.split("\n")).toHaveLength(2);
  await page.setViewportSize({ width: 720, height: 475 });
  await expect(page.locator(".reit-trace li").last()).toBeInViewport({
    ratio: 0.99,
  });
  await expect(
    page.getByRole("slider", { name: "Inspect bits" }),
  ).toBeInViewport({ ratio: 0.99 });
  await expect(origin.locator("code")).toHaveText(
    "L" + (index + 1) + "–" + (index + 2),
  );
  expect(
    await origin
      .locator("code")
      .evaluate((el) => el.getBoundingClientRect().height),
  ).toBeLessThan(22);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await back.click();
  await expect(selected).toHaveCount(2);
  expect(await selected.locator("button").allTextContents()).toEqual(addresses);
  await page.setViewportSize({ width: 360, height: 740 });
  await expect(
    button(page, "Send selected instructions to REIT"),
  ).toBeVisible();
  expect(
    await page
      .locator(".assembly-actions")
      .evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  expect(runs).toBe(0);
  expect(errors).toEqual([]);
});

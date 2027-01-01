import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

test("arguments keep call context across declaration, caller, history and an unknown input", async ({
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
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await button(page, "New project").first().click();
  await page.getByLabel("Project name").fill("Function inputs " + Date.now());
  await button(page, "Create project").click();
  await expect(page.getByLabel("Choose binary file")).toBeEnabled();
  await page
    .getByLabel("Choose binary file")
    .setInputFiles(resolve("tests/fixtures/bin/callers"));
  await expect(page.locator(".explorer-meta .status")).toContainText("ready", {
    timeout: 240_000,
  });
  // Data from the overview navigates by file offset, never by a virtual address.
  const block = page.locator(".entropy-bars button").nth(2);
  const offset = (await block.getAttribute("aria-label"))!.match(
    /0x[0-9a-f]+/i,
  )![0];
  await block.click();
  await expect(page.getByLabel("HEX file offset")).toHaveValue(offset);
  await expect(page.locator(".hex-table tbody tr").first()).toBeVisible();
  await page.keyboard.press("Control+k");
  const command = page.getByRole("dialog").getByRole("combobox");
  await command.fill("scale");
  await command.press("Enter");
  const reader = page.locator(".reader");
  const token = (role: string, name = "a1") =>
    reader.locator(`button[data-role=${role}]`).filter({ hasText: name });
  const number = page.locator(".passed-number button:first-child code");
  const preview = page.locator(".caller-preview .active");
  await expect(token("declaration")).toBeVisible();
  const reads: string[] = [];
  page.on("request", (r) => {
    if (/\/functions\/0x[0-9a-f]+$/i.test(r.url())) reads.push(r.url());
  });
  await token("declaration").click();
  await expect(number).toHaveText("27");
  await expect(preview).toContainText("scale(0x1b)");
  await expect(page.getByLabel("Call site").locator("option")).toHaveCount(2);
  await token("read").click();
  await button(page, "Next call site").click();
  await expect(number).toHaveText("61");
  await expect(page.locator(".inline-fact")).toContainText("0x3d");
  await expect(preview.locator(".given-argument")).toHaveText("0x3d");
  await button(page, "Show argument bits").click();
  await expect(
    page.locator(".argument-source .bit-scene [role=slider]"),
  ).toHaveAttribute("aria-valuemax", "31");
  await page
    .locator(".source-position")
    .filter({ hasText: "Declared" })
    .click();
  await expect(reader.locator(".reader-current .code-picked")).toHaveAttribute(
    "data-role",
    "declaration",
  );
  await expect(number).toHaveText("61");
  await expect(preview).toContainText("0x3d");
  await button(page, "Open caller").click();
  await expect(reader.locator(".reader-current")).toContainText("scale(0x3d)");
  await page.keyboard.press("Alt+ArrowLeft");
  await expect(number).toHaveText("61");
  await page.keyboard.press("Alt+ArrowRight");
  await reader.locator(".reader-current .code-function").click();
  await token("read").click();
  await expect(number).toHaveText("61");
  expect(reads).toHaveLength(1);
  // In a short window the excerpt can scroll independently from READ.
  // Both locations must be visible without manually scrolling either pane.
  await page.setViewportSize({ width: 612, height: 515 });
  await page
    .locator(".source-position")
    .filter({ hasText: "Declared" })
    .click();
  await expect(preview.locator(".given-argument")).toBeInViewport({
    ratio: 0.99,
  });
  await page.setViewportSize({ width: 568, height: 320 });
  await expect(page.locator(".titlebar")).toBeInViewport({ ratio: 0.99 });
  await expect(reader.locator(".code-picked")).toBeInViewport({ ratio: 0.99 });
  await expect(preview.locator(".given-argument")).toBeInViewport({
    ratio: 0.99,
  });
  await button(page, "Open caller").click();
  await button(page, "Navigate back").click();
  await expect(preview.locator(".given-argument")).toHaveText("0x3d");
  await expect(preview.locator(".given-argument")).toBeInViewport({
    ratio: 0.99,
  });
  await button(page, "Navigate forward").click();
  await expect(reader.locator(".reader-current")).toContainText("scale(0x3d)");
  await button(page, "Navigate back").click();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(number).toHaveText("61");
  await page
    .getByLabel("Search functions", { exact: true })
    .fill("offset_pair");
  await page.locator(".entity-row").filter({ hasText: "offset_pair" }).click();
  await token("read", "a2").click();
  await expect(number).toHaveText("19");
  await token("read").click();
  await expect(page.locator(".passed-expression")).toHaveText("a1");
  await expect(number).toHaveCount(0);
  await expect(preview).toContainText("offset_pair");
  await page.locator(".call-location").click();
  await expect(page.locator(".caller-preview")).toContainText("from_counter");
  await page.locator(".call-location").click();
  await expect(
    page.locator(".value-limit").filter({ hasText: "No direct calls" }),
  ).toBeVisible();
  await expect(number).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("owl replay, display preferences, analysis drawer and reduced motion", async ({
  page,
}) => {
  await page.goto("/");
  const stage = page.locator(".flight-stage");
  await expect(page.getByLabel("Assembly source")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(stage).toHaveCount(0);
  await button(page, "Replay owl flight").click();
  await expect(stage.locator("canvas")).toBeVisible();
  await expect(stage).not.toHaveClass(/flight-still/);
  await page.keyboard.press("Escape");
  await expect(stage).toHaveCount(0);
  await button(page, "Display settings").click();
  await page.getByLabel("Code size").press("End");
  await page.getByLabel("Owl flight on startup").uncheck();
  await button(page, "Done").click();
  await page.reload();
  await expect(page.getByLabel("Assembly source")).toHaveCSS(
    "font-size",
    "20px",
  );
  await expect(stage).toHaveCount(0);
  await button(page, "Analysis logs").click();
  await expect(page.locator(".activity-drawer")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".activity-drawer")).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await button(page, "Replay owl flight").click();
  await expect(stage).toHaveClass(/flight-still/);
  await page.keyboard.press("Escape");
  await expect(stage).toHaveCount(0);
});

test("compact navigation keeps every tool reachable", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/");
  await expect(button(page, "More tools")).toBeVisible();
  const bar = page.locator(".activity-primary");
  expect(
    await bar.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await button(page, "More tools").click();
  await button(page, "Engines").click();
  await expect(page.locator(".engines-page")).toBeVisible();
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Projects", exact: true })
    .click();
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  await button(page, "Display settings").click();
  await expect(page.getByLabel("Code size")).toBeVisible();
  await page.keyboard.press("Escape");
  await button(page, "Open assembly pad").click();
  await expect(page.getByLabel("Assembly source")).toBeVisible();
  // The native menu consumes the top 25 pixels at the minimum window size.
  await page.setViewportSize({ width: 720, height: 475 });
  await expect(button(page, "Display settings")).toBeInViewport({
    ratio: 0.99,
  });
  await expect(button(page, "Engines")).toBeInViewport({ ratio: 0.99 });
  await page.setViewportSize({ width: 660, height: 390 });
  await expect(button(page, "Display settings")).toBeInViewport({
    ratio: 0.99,
  });
  await button(page, "More tools").click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Engines" })
    .click();
  await expect(page.locator(".engines-page")).toBeVisible();
});
test("the import status can open logs, cancel indexing and retry without losing the file", async ({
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
  await page.goto("/");
  await button(page, "New project").first().click();
  await page.getByLabel("Project name").fill("Cancel and retry " + Date.now());
  await button(page, "Create project").click();
  const file = page.getByLabel("Choose binary file");
  await expect(file).toBeEnabled();
  // An identical fixture can finish from the content cache before there
  // is a job to cancel. Add an unused trailer to this upload only, leaving
  // the compiled fixture and any preceding cached run intact.
  const fixture = await readFile(resolve("tests/fixtures/bin/transform-O2"));
  await file.setInputFiles({
    name: "transform-O2",
    mimeType: "application/octet-stream",
    buffer: Buffer.concat([fixture, Buffer.from(randomUUID())]),
  });
  await button(page, "View indexing details").click({ timeout: 20000 });
  await expect(
    page.getByRole("region", { name: "Analysis logs" }),
  ).toBeVisible();
  await button(page, "Cancel indexing").click();
  await expect(page.locator(".explorer-meta .status")).toHaveText("cancelled");
  await expect(page.locator(".indexing-status")).toHaveCount(0);
  await expect(page.locator(".overview [role=alert]")).toContainText("cancel");
  await button(page, "Close logs").click();
  await page
    .locator(".overview")
    .getByRole("button", { name: "Retry" })
    .click();
  await expect(page.locator(".explorer-meta .status")).toHaveText("ready", {
    timeout: 240_000,
  });
  await expect(page.locator(".overview-title h1")).toHaveText("transform-O2");
  await expect(page.locator(".overview [role=alert]")).toHaveCount(0);
});

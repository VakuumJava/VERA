import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

test("a full import gates the workspace, opens main and finds a call in another RAW listing", async ({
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
  const reads: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (req) => {
    if (/\/functions(?:\/0x[0-9a-f]+)?$/i.test(req.url()))
      reads.push(req.url());
  });
  await page.goto("/");
  await button(page, "New project").first().click();
  await page.getByLabel("Project name").fill("Full import " + Date.now());
  await button(page, "Create project").click();
  const file = page.getByLabel("Choose binary file");
  await expect(file).toBeEnabled();
  // Cold checksum with unmodified executable sections.
  const bytes = Buffer.concat([
    await readFile(resolve("tests/fixtures/bin/transform-O0")),
    Buffer.from(randomUUID()),
  ]);
  const upload = {
    name: "transform-O0",
    mimeType: "application/octet-stream",
    buffer: bytes,
  };
  await file.setInputFiles(upload);
  const gate = page.getByRole("region", { name: "Preparing binary" });
  await expect(gate.getByRole("heading")).toHaveText("transform-O0");
  await expect(gate.getByRole("progressbar")).toBeVisible();
  await expect(button(page, "Cancel indexing")).toBeVisible();
  await expect(page.locator(".overview, .entity-row, .code-pane")).toHaveCount(
    0,
  );
  expect(reads).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(gate.getByText("Decompile functions")).toBeVisible();
  expect(
    await gate.evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBeTruthy();
  await expect(page.locator(".prepared-actions")).toBeVisible({
    timeout: 240000,
  });
  const report = await page.locator(".prepared-actions > span").innerText();
  expect(report).toMatch(/^(\d+) \/ \1 decompiled$/);
  await expect(gate).toHaveCount(0);
  await button(page, "Open main").click();
  await expect(page.getByLabel("Readable pseudocode")).toContainText("main");
  await page.keyboard.press("Control+Alt+f");
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("button", { name: "All pseudocode" }),
  ).toHaveAttribute("aria-pressed", "true");
  const search = dialog.getByRole("combobox");
  await search.fill("TRANSFORM_BYTE");
  await search.press("Enter");
  const call = dialog
    .getByRole("option")
    .filter({ hasText: "transform_buffer" });
  await expect(call).toContainText(/L\d+ · transform_buffer/);
  await expect(dialog.locator(".search-summary")).toContainText(
    "non-empty lines",
  );
  await call.click();
  await expect(
    page.getByRole("tab", { name: "RAW", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".code-breadcrumb").first()).toContainText(
    "transform_buffer",
  );
  await expect(button(page, "Send RAW selection to REIT")).toBeEnabled();
  await page.keyboard.press("Control+Shift+Enter");
  await expect(page.getByLabel("REIT source", { exact: true })).toHaveValue(
    "transform_byte",
  );
  await page.setViewportSize({ width: 1440, height: 940 });
  await file.setInputFiles({ ...upload, name: "second-copy" });
  await expect(page.locator(".overview-title h1")).toHaveText("second-copy");
  await expect(page.locator(".prepared-actions > span")).toHaveText(report);
  await button(page, "Search pseudocode").click();
  await search.fill("zz_NO_SUCH_TEXT_zz");
  await search.press("Enter");
  await expect(dialog).toContainText("No results for");
  await page.keyboard.press("Escape");
  await page.getByLabel("Sort functions").selectOption("size");
  const sizes = await page.locator(".entity-row > small").allTextContents();
  expect(sizes.length).toBeGreaterThan(2);
  expect(parseInt(sizes[0])).toBeGreaterThanOrEqual(parseInt(sizes[1]));
  const filter = page.getByLabel("Search functions", { exact: true });
  await filter.fill("transform_buffer");
  await expect(page.locator(".explorer .count")).toContainText("1 / ");
  await filter.press("Enter");
  await expect(page.locator(".code-breadcrumb").first()).toContainText(
    "transform_buffer",
  );
  await filter.press("Escape");
  await expect(filter).toHaveValue("");
  const order = page.getByLabel("Sort functions");
  const list = page.locator(".explorer .virtual-list");
  await order.selectOption("name");
  await list.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
  await order.selectOption("size");
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBe(0);
  await expect(page.locator(".entity-row > small").first()).toHaveText(
    sizes[0],
  );
  expect(errors).toEqual([]);
});

test("byte conversion handles Base64URL, bits, percent notation and reversal in the preview", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await button(page, "Solver and REIT").click();
  const input = page.getByLabel("Standard input", { exact: true });
  await input.fill("-_8");
  await button(page, "Convert input").click();
  await page.getByLabel("From format").selectOption("base64url");
  await page.getByLabel("To format").selectOption("bits");
  const result = page.getByLabel("Converted result");
  await expect(result).toHaveValue("11111011 11111111");
  await page.getByLabel("Reverse byte order").check();
  await expect(result).toHaveValue("11111111 11111011");
  await page.getByLabel("To format").selectOption("percent");
  await expect(result).toHaveValue("%FF%FB");
  await expect(input).toHaveValue("-_8");
  await button(page, "Use as input").click();
  await expect(input).toHaveValue("%FF%FB");
  await button(page, "Convert input").click();
  await expect(page.getByLabel("Reverse byte order")).not.toBeChecked();
  await expect(result).toHaveValue("fffb");
  await expect(page.getByLabel("Standard output", { exact: true })).toHaveCount(
    0,
  );
});

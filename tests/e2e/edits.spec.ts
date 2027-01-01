import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

test.describe.configure({ mode: "parallel" });

const fixture = resolve("tests/fixtures/bin/transform-O0");
const client = { "X-VERA-Client": "workbench" };

test.beforeEach(async ({ page, request }) => {
  const engines = await (
    await request.get("/api/engines", { headers: client })
  ).json();
  test.skip(
    !engines.some(
      (e: { id: string; status: string }) =>
        e.id === "ida" && e.status === "available",
    ),
    "IDA unavailable",
  );
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  test.info().annotations.push({ type: "errors", description: "" });
  (page as Page & { problems?: string[] }).problems = errors;
  await page.addInitScript(() =>
    localStorage.setItem(
      "vera-display-v1",
      JSON.stringify({
        state: { codeSize: 15, motion: true, flight: false },
        version: 0,
      }),
    ),
  );
  await page.goto("/");
  await page
    .getByLabel("Choose binaries for a new project")
    .setInputFiles(fixture);
  await expect(page.locator(".explorer-meta .status")).toContainText("ready", {
    timeout: 180_000,
  });
  await page.keyboard.press("g");
  const input = page.getByRole("dialog").getByRole("combobox");
  await input.fill("transform_buffer");
  await expect(
    page.getByRole("dialog").getByRole("option").first(),
  ).toContainText("transform_buffer");
  await input.press("Enter");
  await expect(page.locator(".reader")).toContainText("transform_buffer");
});
test.afterEach(({ page }) =>
  expect((page as Page & { problems?: string[] }).problems).toEqual([]),
);

const tab = (page: Page, name: string) =>
  page.getByRole("tab", { name, exact: true }).first();
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).first();
const row = (page: Page, address: string) =>
  page.locator(`.assembly-list tr[data-at="${address}"]`);
const byte = (page: Page, offset: number) =>
  page.locator(`.hex-table td[data-offset="${offset}"]`).first();

test("a changed jump is shown as a change everywhere and never touches the imported file", async ({
  page,
}, info) => {
  await tab(page, "Assembly").click();
  await row(page, "0x1271").click({ position: { x: 300, y: 10 } });
  await page.keyboard.press("e");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Always jump" }).click();
  await expect(dialog.locator(".code-change")).toContainText("eb d0");
  await dialog.getByRole("button", { name: "Apply" }).click();
  await expect(dialog).toBeHidden();
  await expect(row(page, "0x1271").locator(".asm-patched")).toContainText(
    "jmp 0x1243",
  );
  await expect(row(page, "0x1271")).toHaveAttribute("data-replaced", "true");

  // C still describes the original, and says so.
  await tab(page, "Decompiler").click();
  await expect(page.locator(".patched-notice")).toContainText(
    "You changed 1 instruction here",
  );
  await expect(page.locator(".reader")).toContainText("i < n");
  await tab(page, "CFG").click();
  await expect(page.locator(".flow-patch")).toHaveText("jmp 0x1243");

  await page.keyboard.press("Control+z");
  await expect(page.locator(".flow-patch")).toHaveCount(0);
  await page.keyboard.press("Control+Shift+z");
  await expect(page.locator(".flow-patch")).toHaveCount(1);

  // The change belongs to the project, not to this window.
  await page.reload();
  await page.getByRole("tab", { name: "Patches" }).click();
  await expect(page.locator(".entity-row")).toContainText("72 → eb");
  const saving = page.waitForEvent("download");
  await button(page, "Save copy").click();
  const saved = await saving;
  expect(saved.suggestedFilename()).toBe("transform-O0.patched");
  const path = info.outputPath("copy");
  await saved.saveAs(path);
  const before = readFileSync(fixture),
    after = readFileSync(path);
  expect(after.length).toBe(before.length);
  expect([...after].flatMap((b, i) => (b === before[i] ? [] : [i]))).toEqual([
    0x1271,
  ]);

  await button(page, "Compare").click();
  await expect(page.getByText("Matched by symbol name")).toBeVisible({
    timeout: 120_000,
  });
  await expect(
    page.getByLabel("Compare with").locator("option:checked"),
  ).toContainText("transform-O0.patched");
  await expect(page.getByText("__noreturn")).toBeVisible();
});

test("bytes can be typed, pasted, filled and restored in HEX", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await tab(page, "HEX").click();
  // Without a selection HEX opens at the current function.
  await expect(byte(page, 0x1222)).toHaveClass(/hex-cursor/);
  await page.keyboard.press("e");
  await page.keyboard.type("4142");
  await expect(byte(page, 0x1222)).toHaveText("41");
  await expect(byte(page, 0x1223)).toHaveText("42");
  await expect(byte(page, 0x1223)).toHaveClass(/hex-edited/);
  await expect(button(page, "Undo bytes at 0x1222")).toBeVisible();
  await page.keyboard.press("Backspace");
  await expect(byte(page, 0x1223)).toHaveText("0f");

  // The ASCII column takes text, the byte column takes hex.
  await page.locator('.hex-table .ascii [data-offset="4656"]').first().click();
  await page.keyboard.type("ok");
  await expect(byte(page, 0x1230)).toHaveText("6f");
  await expect(byte(page, 0x1231)).toHaveText("6b");
  await expect(button(page, "Undo bytes at 0x1230")).toBeVisible();

  await byte(page, 0x1240).click();
  await page.evaluate(() => navigator.clipboard.writeText("0xde, 0xad be ef"));
  await page.keyboard.press("Control+v");
  await expect(byte(page, 0x1243)).toHaveText("ef");
  await page.keyboard.press("Control+z");
  await expect(byte(page, 0x1243)).toHaveText("8b");

  await byte(page, 0x1250).click();
  await byte(page, 0x1253).click({ modifiers: ["Shift"] });
  await page
    .getByRole("group", { name: "Change selected bytes" })
    .getByRole("button", { name: "90" })
    .click();
  await expect(byte(page, 0x1253)).toHaveText("90");
  await page.keyboard.press("Escape");
  await expect(page.locator(".hex-table")).not.toHaveAttribute("data-editing");
  await byte(page, 0x1260).click();
  await expect(page.locator(".hex-actions")).toContainText("7 bytes changed");

  await button(page, "Original").click();
  await expect(byte(page, 0x1253)).toHaveText("8b");
  await button(page, "Patched").click();
  await expect(byte(page, 0x1253)).toHaveText("90");

  await byte(page, 0x1250).click();
  await byte(page, 0x1253).click({ modifiers: ["Shift"] });
  await byte(page, 0x1252).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Restore original bytes" }).click();
  await expect(byte(page, 0x1253)).toHaveText("8b");
});

test("types change the C of this project and reject what IDA cannot read", async ({
  page,
}) => {
  await page.keyboard.press("y");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("tab", { name: "Structures and enums" }).click();
  await dialog
    .getByLabel("C declarations")
    .fill("struct buf_t {\n  unsigned char *data;\n  unsigned long size;\n};");
  await dialog.getByRole("tab", { name: "Function" }).click();
  const type = dialog.getByLabel("Type of transform_buffer");
  await type.fill("void f(missing_t *out)");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByRole("alert")).toContainText(
    "IDA does not know this type",
  );
  await type.fill("void f(buf_t *target, const uint8_t *in, unsigned int n)");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator(".reader")).toContainText("target->data");
  await expect(page.locator(".function-type")).toContainText("Your type");

  await page.keyboard.press("Control+z");
  await expect(page.locator(".reader")).not.toContainText("target->data");
  await page.keyboard.press("Control+Shift+z");
  await expect(page.locator(".reader")).toContainText("target->data");
});

test("variable names live in the project, not in one browser", async ({
  page,
}) => {
  const local = page
    .locator('.reader [data-role="declaration"]', { hasText: /^i$/ })
    .first();
  await local.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  await page.getByLabel("New name").fill("index");
  await page.keyboard.press("Enter");
  await expect(page.locator(".reader")).toContainText("index < n");
  await page.evaluate(() => localStorage.removeItem("vera-display-names-v1"));
  await page.reload();
  await expect(page.locator(".reader")).toContainText("index < n");
});

test("the menu, colours, signatures and own keys work from the keyboard", async ({
  page,
}) => {
  const entry = page.locator(".entity-row", { hasText: "write_result" });
  await entry.scrollIntoViewIfNeeded();
  await entry.click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("menuitem", { name: "Open in C" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await entry.click({ button: "right" });
  await menu.getByRole("menuitemradio", { name: "Violet" }).click();
  await expect(entry).toHaveAttribute("data-mark", "violet");
  await page
    .getByRole("group", { name: "Filter by colour" })
    .getByRole("button", { name: "Violet" })
    .click();
  await expect(page.locator(".entity-row")).toHaveCount(1);
  await button(page, "Show all").click();

  await page.keyboard.press("s");
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator(".signature-head")).toContainText(
    "Unique in this file",
  );
  await dialog.getByRole("button", { name: "Find in file" }).click();
  await expect(page.locator(".search-summary")).toContainText("1 result");
  await page.keyboard.press("Escape");

  await page.keyboard.press("?");
  await dialog.getByRole("button", { name: /^Comment at the address/ }).click();
  await page.keyboard.press("k");
  await expect(
    dialog.getByRole("button", { name: /^Comment at the address: K/ }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.keyboard.press("k");
  await dialog.getByRole("textbox").fill("Encrypts one buffer");
  await page.keyboard.press("Control+Enter");
  await expect(page.locator(".reader-note--function")).toContainText(
    "Encrypts one buffer",
  );
  await page.getByRole("tab", { name: "Notes" }).first().click();
  await expect(page.locator(".entity-row")).toHaveCount(2);
  const report = page.waitForEvent("download");
  await button(page, "Report").click();
  const text = readFileSync(await (await report).path(), "utf8");
  expect(text).toContain("Encrypts one buffer");
});

test("a long project library keeps the open project and its files in view", async ({
  page,
  request,
}) => {
  const mark = Date.now().toString(36);
  for (let i = 0; i < 9; i++)
    expect(
      (
        await request.post("/api/projects", {
          headers: { "X-VERA-Client": "workbench" },
          data: { name: `Shelf ${mark} ${i}` },
        })
      ).ok(),
    ).toBe(true);
  await page.goto("/");
  await page
    .getByRole("button", { name: "Projects", exact: true })
    .first()
    .click();
  await page.locator(".project-row").last().click();
  await expect(page.locator(".project-row.selected")).toBeInViewport();
  await expect(page.locator(".project-detail h2").first()).toBeInViewport();
  const filter = page.getByLabel("Filter projects");
  await filter.fill(`${mark} 4`);
  await expect(page.locator(".project-row")).toHaveCount(1);
  await filter.press("Enter");
  await expect(
    page.locator(".project-detail").getByRole("heading", {
      name: `Shelf ${mark} 4`,
    }),
  ).toBeVisible();
  await filter.fill("no such project");
  await expect(page.getByText("No matching projects.")).toBeVisible();
  await filter.press("Escape");
  await expect(page.locator(".project-row.selected")).toHaveCount(1);
});

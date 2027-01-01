import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const known = (page: Page) => page.getByLabel("Known output", { exact: true });
const answer = (page: Page) => button(page, "Copy recovered value");
const cells = (page: Page) => page.locator(".index-cells button");
const source = (page: Page) => page.getByLabel("REIT source", { exact: true });

async function enter(page: Page) {
  await page.goto("/");
  await button(page, "Solver and REIT").click();
  await button(page, "REIT").click();
}
async function save(page: Page, filename: string, data: Buffer) {
  const pending = page.waitForEvent("download");
  await button(page, "Save recovered bytes").click();
  const file = await pending;
  expect(file.suggestedFilename()).toBe(filename);
  expect(await readFile(await file.path())).toEqual(data);
}
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      "vera-display-v1",
      JSON.stringify({
        state: { codeSize: 15, motion: false, flight: false },
        version: 0,
      }),
    ),
  );
});

test("the index map follows the exact comparison and transfers the verified inverse without running it", async ({
  page,
}) => {
  let runs = 0;
  page.on("request", (r) => {
    if (r.url().endsWith("/api/solver/run")) runs++;
  });
  await enter(page);
  await page.getByLabel("REIT example").selectOption("indexed");
  await expect(answer(page)).toHaveText("VERA!!");
  await expect(page.locator(".index-check")).toContainText("6 / 6");
  await expect(cells(page)).toHaveCount(6);
  const format = button(page, "Show bytes in hex");
  const firstByte = cells(page).first().locator("strong");
  await expect(firstByte).toHaveText("V");
  await format.click();
  await expect(firstByte).toHaveText("56");
  await expect(answer(page)).toHaveText("VERA!!");
  await format.click();
  await expect(firstByte).toHaveText("V");
  await cells(page).nth(2).click();
  await expect(button(page, "Locate comparison")).toContainText("row[2]");
  await expect(
    page.locator(".reit-left .monaco-editor .selected-text").first(),
  ).toBeVisible();
  // The second reference on the first line must move the map to the second byte.
  const firstLine = page
    .locator(".reit-left .monaco-editor .view-line")
    .first();
  await expect(firstLine).toContainText("palette");
  const position = await firstLine.evaluate((el) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let token: Node | null;
    let count = 0;
    while ((token = walker.nextNode())) {
      const start = token.textContent?.indexOf("palette") ?? -1;
      if (start === -1 || ++count !== 2) continue;
      const range = document.createRange();
      range.setStart(token, start);
      range.setEnd(token, start + 7);
      const rect = range.getBoundingClientRect();
      return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    }
    throw new Error("Editor did not render both operands");
  });
  await page.mouse.click(position.x, position.y);
  await expect(cells(page).nth(1)).toHaveAttribute("aria-pressed", "true");
  await cells(page).nth(1).press("End");
  await expect(cells(page).last()).toBeFocused();
  await cells(page).last().press("ArrowLeft");
  await expect(button(page, "Locate comparison")).toContainText("palette[5]");
  await save(page, "row.txt", Buffer.from("VERA!!"));
  await button(page, "Python").click();
  await expect(page.locator(".reit-code")).toContainText(
    "ORDER = (2, 0, 4, 3, 5, 1)",
  );
  await expect(page.locator(".reit-code")).not.toContainText("452156415221");
  await button(page, "Open in Solver").click();
  await expect(page.getByLabel("Standard input", { exact: true })).toHaveValue(
    "452156415221",
  );
  await expect(page.locator(".solver-input header")).toContainText("6 / 6 B");
  expect(runs).toBe(0);
  await button(page, "Run solver").click();
  await expect(page.getByLabel("Standard output", { exact: true })).toHaveText(
    "564552412121",
  );
  await expect(page.getByText("Output matched", { exact: true })).toBeVisible();
  expect(runs).toBe(1);
  await button(page, "Clear input").click();
  await expect(button(page, "Run solver")).toBeDisabled();
  await expect(page.locator(".solver-input")).toContainText(
    "6 bytes in hex for palette",
  );
  await expect(page.getByText("Output matched", { exact: true })).toHaveCount(
    0,
  );
  await page.locator(".editor-left .monaco-editor .view-line").first().click();
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("End");
  await page.keyboard.insertText(" edited");
  await page.keyboard.press("Control+Enter");
  await expect(page.locator(".solver-tab.chosen i")).toBeVisible();
  await expect(
    page.getByLabel("Standard input", { exact: true }),
  ).toBeFocused();
  await expect(button(page, "Run solver")).toBeDisabled();
  expect(runs).toBe(1);
});

test("a symbolic 18-byte inverse waits for valid hex before either run action", async ({
  page,
}) => {
  const runs: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/solver/run")) runs.push(r.postDataJSON().stdin);
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await enter(page);
  const terms = Array.from(
    { length: 18 },
    (_, i) => `a[${i}] == data[${17 - i}]`,
  );
  await source(page).fill(terms.join(" &&\n"));
  await expect(page.locator(".index-wait")).toContainText("18 bytes for data");
  await expect(page.locator(".reit-open")).toContainText("Input required");
  await button(page, "Open in Solver").click();
  const input = page.getByLabel("Standard input", { exact: true });
  const run = button(page, "Run solver");
  const editor = page.getByLabel("Solver source", { exact: true });
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("");
  await expect(input).toHaveAccessibleDescription(/18 bytes in hex for data/);
  await expect(page.locator(".solver-input header")).toContainText("0 / 18 B");
  await expect(page.locator(".solver-idle")).toContainText(
    "Waiting for reference bytes",
  );
  await expect(run).toBeDisabled();
  await editor.press("Control+Enter");
  await expect(input).toBeFocused();
  await input.fill("ff".repeat(18));
  await expect(run).toBeEnabled();
  for (const invalid of [
    " \n ",
    "00".repeat(17),
    "00".repeat(19),
    "0 0",
    "xx",
  ]) {
    await input.fill(invalid);
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(run).toBeDisabled();
    await input.press("Control+Enter");
  }
  await expect(input).toHaveAccessibleDescription(/hex pairs/);
  await expect(page.locator(".solver-job-status")).toHaveCount(0);
  expect(runs).toEqual([]);

  const data = Buffer.from(Array.from({ length: 18 }, (_, i) => i));
  const expected = Buffer.from(data).reverse().toString("hex");
  const hex = data.toString("hex").match(/../g)!.join(" \n");
  await input.fill(hex);
  await expect(page.locator(".solver-input header")).toContainText("18 / 18 B");
  await expect(run).toBeEnabled();
  await input.press("Control+Enter");
  await expect(page.getByLabel("Standard output", { exact: true })).toHaveText(
    expected,
  );
  expect(runs).toEqual([hex]);
  await expect(page.locator(".solver-check")).toHaveCount(0);

  await button(page, "Clear input").click();
  await expect(run).toBeDisabled();
  await input.fill("0x" + "ff".repeat(18));
  await expect(run).toBeDisabled();
  await button(page, "Convert input").click();
  await expect(page.getByLabel("Converted result")).toHaveValue(
    "ff".repeat(18),
  );
  await button(page, "Use as input").click();
  await expect(input).toHaveValue("ff".repeat(18));
  await expect(run).toBeEnabled();
  await button(page, "Clear input").click();
  const original = await editor.inputValue();
  await editor.fill(
    original.replace(/^#.*\n/, "") + "\n# keep the input reader\n",
  );
  await expect(run).toBeDisabled();
  await editor.press("Control+Enter");
  await expect(input).toBeFocused();
  await expect(input).toHaveAccessibleDescription(/18 bytes in hex for data/);
  await expect(page.locator(".solver-job-status")).toContainText(
    "Previous run",
  );
  expect(runs).toEqual([hex]);
  await editor.fill("print(42)");
  await expect(run).toBeEnabled();
  await editor.fill(original);
  await expect(run).toBeDisabled();

  // Files saved by earlier VERA versions have no in-memory REIT metadata.
  await page.getByLabel("Open source file", { exact: true }).setInputFiles({
    name: "saved-map.py",
    mimeType: "text/plain",
    buffer: Buffer.from(original.replace(/\n/g, "\r\n")),
  });
  await expect(page.locator(".solver-tab.chosen")).toContainText(
    "saved-map.py",
  );
  await expect(input).toHaveAccessibleDescription(/18 bytes in hex/);
  await expect(run).toBeDisabled();
  await input.fill(hex);
  await run.click();
  await expect(page.getByLabel("Standard output", { exact: true })).toHaveText(
    expected,
  );
  expect(runs).toEqual([hex, hex]);
});

test("a reference file supplies raw bytes to the 18-byte map only on request", async ({
  page,
}) => {
  const runs: string[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/solver/run")) runs.push(r.postDataJSON().stdin);
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await enter(page);
  await source(page).fill(
    Array.from(
      { length: 18 },
      (_, i) => `row[${i}] == palette[${17 - i}]`,
    ).join(" &&\n"),
  );
  await button(page, "Open in Solver").click();
  const input = page.getByLabel("Standard input", { exact: true });
  const run = button(page, "Run solver");
  const load = button(page, "Load 18-byte file");
  const data = Buffer.from([
    0xff,
    0,
    0x0a,
    0x0d,
    ...Array.from({ length: 14 }, (_, i) => i),
  ]);
  async function choose(buffer: Buffer) {
    const pending = page.waitForEvent("filechooser");
    await load.click();
    await (
      await pending
    ).setFiles({
      name: "reference.bin",
      mimeType: "application/octet-stream",
      buffer,
    });
  }
  await input.fill("41");
  for (const size of [0, 17, 19, 36]) {
    await choose(Buffer.alloc(size));
    await expect(page.locator(".solver-idle [role=alert]")).toContainText(
      `${size} B.`,
    );
    await expect(input).toHaveValue("41");
    await expect(run).toBeDisabled();
  }
  await choose(data);
  await expect(input).toHaveValue(data.toString("hex"));
  await expect(input).toBeFocused();
  await expect(run).toBeEnabled();
  expect(runs).toEqual([]);
  await run.click();
  await expect(page.getByLabel("Standard output", { exact: true })).toHaveText(
    Buffer.from(data).reverse().toString("hex"),
  );
  expect(runs).toEqual([data.toString("hex")]);
});

test("a pasted main stays symbolic until given bytes and binary export preserves NUL", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 665 });
  await enter(page);
  await expect(known(page)).toHaveValue("0xef");
  const text = [
    "int main(void) {",
    '  if (read_file("example")) return 1;',
    '  puts("if (noise[0] == word[0])");',
    "  if ((input[0] == ref[0x1]) && (input[1] == ref[0])) {",
    "    other_work();",
    "  }",
    "  return 0;",
    "}",
  ].join("\n");
  await source(page).fill(text);
  await expect(known(page)).toHaveValue("");
  await expect(page.locator(".index-wait")).toContainText(
    "Supply 2 bytes for ref",
  );
  await expect(answer(page)).toHaveCount(0);
  await cells(page).last().click();
  await expect
    .poll(() =>
      source(page).evaluate((el: HTMLTextAreaElement) =>
        el.value.slice(el.selectionStart, el.selectionEnd),
      ),
    )
    .toBe("input[1] == ref[0]");
  await button(page, "Python").click();
  await expect(page.locator(".reit-code")).not.toContainText("other_work");
  await button(page, "Open in Solver").click();
  await expect(page.getByLabel("Standard input", { exact: true })).toHaveValue(
    "",
  );
  await button(page, "REIT").click();
  await known(page).fill("ff");
  await expect(page.getByRole("alert")).toContainText("Expected 2 bytes");
  await button(page, "Clear reference bytes").click();
  await expect(page.locator(".index-wait")).toBeVisible();
  await button(page, "Convert known output").click();
  await page.getByLabel("From format").selectOption("array");
  await page.getByLabel("Input to convert").fill("[0xff, 0]");
  await button(page, "Use as output").click();
  await expect(answer(page)).toHaveText("00ff");
  await save(page, "input.bin", Buffer.from([0, 255]));
  await button(page, "Swap array direction").click();
  await expect(known(page)).toHaveValue("");
  await expect(page.locator(".index-wait")).toContainText("2 bytes for input");
  await known(page).fill("00 ff");
  await expect(answer(page)).toHaveText("ff00");
  await expect(page.locator(".index-title")).toContainText("Recovered ref");
  await source(page).fill(text.replace("&&", "||"));
  await expect(page.locator(".reit-pending")).toContainText("joined by &&");
  await expect(button(page, "Save recovered bytes")).toHaveCount(0);
  await expect(button(page, "Open in Solver")).toHaveCount(0);
  await page.getByLabel("REIT example").selectOption("indexed");
  await expect(answer(page)).toHaveText("VERA!!");
  await source(page).fill(text);
  await expect(known(page)).toHaveValue("");
  await expect(page.locator(".index-wait")).toContainText("2 bytes for ref");
});

test("each byte of a nested 18-byte permutation remains reachable in compact layouts", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await enter(page);
  const order = Array.from({ length: 18 }, (_, i) => 17 - i);
  const terms = order.map(
    (j, i) => "(a[" + i + "] == b[0x" + j.toString(16) + "])",
  );
  const text =
    "int f(void) { if (" + terms.join(" &&\n") + ") return 0; return 1; }";
  await source(page).fill(text);
  await known(page).fill(
    Buffer.from("VERA index example").reverse().toString("hex"),
  );
  await expect(answer(page)).toHaveText("VERA index example");
  await expect(cells(page)).toHaveCount(18);
  await page.setViewportSize({ width: 720, height: 475 });
  await expect(cells(page).last()).toBeInViewport({ ratio: 0.99 });
  await cells(page).first().press("ArrowDown");
  await expect(button(page, "Locate comparison")).toContainText("a[9]");
  for (const [width, height] of [
    [360, 760],
    [320, 635],
    [990, 770],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width, height });
    await expect
      .poll(() =>
        page
          .locator(".index-map")
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
      )
      .toBe(true);
    await cells(page).last().click();
    await expect(button(page, "Locate comparison")).toContainText("a[17]");
  }
});

test("the 256-byte limit preserves the full export and active cell across screen sizes", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 760 });
  await enter(page);
  const values = Array.from({ length: 256 }, (_, i) => i);
  const comparisons = values.map((i) => "a[" + i + "] == b[" + (255 - i) + "]");
  const expected = Buffer.from(values).reverse();
  await source(page).fill(comparisons.join(" &&\n"));
  await known(page).fill(Buffer.from(values).toString("hex"));
  await expect(cells(page)).toHaveCount(256);
  await expect(cells(page).last().locator("strong")).toHaveText("00");
  await expect(button(page, "Show bytes in hex")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const expand = button(page, "Show all 256 bytes");
  await expect(expand).toBeVisible();
  const height = () => answer(page).evaluate((el) => el.clientHeight);
  const compact = await height();
  await expand.click();
  await expect.poll(height).toBeGreaterThan(compact);
  await button(page, "Collapse value").click();
  await expect.poll(height).toBe(compact);
  await save(page, "a.bin", expected);
  await cells(page).first().press("End");
  await expect(cells(page).last()).toBeFocused();
  await expect(button(page, "Locate comparison")).toContainText("a[255]");
  await expect(button(page, "Locate comparison")).toBeInViewport({
    ratio: 0.95,
  });
  await expect
    .poll(() =>
      source(page).evaluate((el: HTMLTextAreaElement) =>
        el.value.slice(el.selectionStart, el.selectionEnd),
      ),
    )
    .toBe(comparisons[255]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(
    page.locator(".reit-left .monaco-editor .view-lines"),
  ).toContainText("a[255]");
  await expect(button(page, "Locate comparison")).toBeInViewport({
    ratio: 0.95,
  });
  await cells(page).last().press("Home");
  await expect(button(page, "Locate comparison")).toContainText("a[0]");
  await expect(cells(page).first()).toBeInViewport({ ratio: 0.96 });
});

test("Map bytes reads a real, unexecuted ELF, keeps addresses and requires opt-in after pasting", async ({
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
  let runs = 0;
  const sources: {
    source: string;
    origin?: { binary_id: string; function_address?: string };
  }[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith("/api/reit")) sources.push(r.postDataJSON());
    if (r.url().endsWith("/api/solver/run")) runs++;
  });
  await page.goto("/");
  await button(page, "New project").first().click();
  await page.getByLabel("Project name").fill("Byte map " + Date.now());
  await button(page, "Create project").click();
  await expect(page.getByLabel("Choose binary file")).toBeEnabled();
  await page
    .getByLabel("Choose binary file")
    .setInputFiles(resolve("tests/fixtures/bin/byte-map"));
  await expect(page.locator(".explorer-meta .status")).toContainText("ready", {
    timeout: 240000,
  });
  await page.keyboard.press("Control+k");
  const query = page.getByRole("dialog").getByRole("combobox");
  await query.fill("main");
  await query.press("Enter");
  await button(page, "Map bytes").click();
  await expect(answer(page)).toHaveText("VERA!!");
  const raw = sources.at(-1)!;
  expect(raw.origin?.function_address).toMatch(/^0x[0-9a-f]+$/);
  await expect(page.locator(".index-origin")).toContainText(
    /byte-map.*\.data.*0x[0-9a-f]+.*offset.*0x/,
  );
  await expect(page.locator(".index-address")).toContainText(/0x[0-9a-f]+/);
  await button(page, "Back to the original listing").click();
  await expect(page.getByLabel("Readable pseudocode")).toBeVisible();
  await page.getByRole("tab", { name: "RAW", exact: true }).click();
  await button(page, "Map bytes").click();
  await expect(answer(page)).toHaveText("VERA!!");
  await cells(page).nth(3).click();
  await button(page, "Open comparison in RAW").click();
  await expect(button(page, "Send RAW selection to REIT")).toBeEnabled();
  await page.keyboard.press("Control+Shift+Enter");
  await expect(button(page, "Map bytes in main")).toBeVisible();
  expect(sources.at(-1)?.source).toBe("row[3] != palette[3]");
  await button(page, "Map bytes in main").click();
  await expect(answer(page)).toHaveText("VERA!!");
  await page.setViewportSize({ width: 390, height: 844 });
  await button(page, "Clear fragment").click();
  await source(page).fill(raw.source);
  await expect(page.locator(".index-wait")).toContainText(
    "6 bytes for palette",
  );
  expect(sources.at(-1)?.origin).toBeUndefined();
  // A symbolic transfer offers the same explicit lookup from the Solver tab.
  await button(page, "Open in Solver").click();
  const manual = page.getByLabel("Standard input", { exact: true });
  await expect(manual).toHaveValue("");
  await expect(button(page, "Run solver")).toBeDisabled();
  expect(sources.at(-1)?.origin).toBeUndefined();
  await button(page, "Read palette from byte-map").click();
  await expect(manual).toHaveValue(/^[0-9a-f]{12}$/);
  const loaded = await manual.inputValue();
  await expect(page.locator(".reference-origin")).toContainText(
    /byte-map.*\.data.*0x[0-9a-f]+.*offset.*0x/,
  );
  expect(runs).toBe(0);
  await manual.fill("00");
  await expect(page.locator(".reference-origin")).toHaveCount(0);
  await expect(button(page, "Read palette from byte-map")).toHaveCount(0);
  await button(page, "REIT").click();
  await button(page, "Read palette from byte-map").click();
  await expect(answer(page)).toHaveText("VERA!!");
  expect(sources.at(-1)?.origin).toEqual({ binary_id: raw.origin?.binary_id });
  await expect(page.locator(".index-address")).toHaveCount(0);
  const reference = await known(page).inputValue();
  expect(loaded).toBe(reference);
  await button(page, "Open in Solver").click();
  await expect(page.getByLabel("Standard input", { exact: true })).toHaveValue(
    reference,
  );
  await expect(page.locator(".solver-input header")).toContainText("6 / 6 B");
  await button(page, "REIT").click();
  await known(page).fill("00".repeat(6));
  await expect(answer(page)).toHaveText("00".repeat(6));
  await expect(page.locator(".index-origin")).toHaveCount(0);
  expect(runs).toBe(0);
});

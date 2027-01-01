import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import { readFile } from "node:fs/promises";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const openQuery = async (page: Page, text: string, scope?: string) => {
  await page.keyboard.press("Control+k");
  const dialog = page.getByRole("dialog");
  if (scope)
    await dialog.getByRole("button", { name: scope, exact: true }).click();
  const input = dialog.getByRole("combobox");
  await input.fill(text);
  await input.press("Enter");
};
async function exported(page: Page, action: string, filename: string) {
  const pending = page.waitForEvent("download");
  await button(page, action).click();
  const download = await pending;
  expect(download.suggestedFilename()).toBe(filename);
  return readFile(await download.path(), "utf8");
}

test("assembly arithmetic, step inspector, exports, invalid input and cancellation", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/");
  const listing = page.getByLabel("Assembly source");
  const output = page.locator(".number-hex");
  await expect(output).toHaveText("0x7153ef9b");
  await expect(page.locator(".pad-line-value")).toHaveText([
    "0x41",
    "0x538a9f7c",
    "0x7153ef8a",
    "0x7153ef9b",
  ]);
  await page.keyboard.press("Control+f");
  const search = page.getByRole("searchbox", { name: "Find in listing" });
  await search.fill("rotated");
  await expect(page.locator(".listing-find [role=status]")).toHaveText("1 / 2");
  await search.press("Enter");
  await expect(page.locator(".pad-line-numbers .active")).toHaveText("4");
  await search.press("Shift+Enter");
  await expect(page.locator(".pad-line-numbers .active")).toHaveText("3");
  await search.fill("nothing here");
  await expect(page.locator(".listing-find [role=status]")).toHaveText(
    "No matches",
  );
  await search.fill("17");
  await expect(page.locator(".pad-line-numbers .active")).toHaveText("4");
  // Prefixes such as 0x5 select a different step. The live inspector must
  // leave focus and later keystrokes in the search box during that change.
  await search.clear();
  await search.pressSequentially("0x11", { delay: 12 });
  await expect(search).toHaveValue("0x11");
  await expect(page.locator(".pad-line-numbers .active")).toHaveText("4");
  await search.clear();
  await search.pressSequentially("0x538a9f7c", { delay: 12 });
  await expect(search).toHaveValue("0x538a9f7c");
  await expect(search).toBeFocused();
  await expect(page.locator(".pad-line-numbers .active")).toHaveText("2");
  await search.press("Escape");
  await expect(search).toHaveCount(0);
  await button(page, "Inspect mixed from line 2").click();
  await expect(output).toHaveText("0x538a9f7c");
  await button(page, "Previous calculation step").click();
  await expect(output).toHaveText("0x00000041");
  const scene = page.getByRole("slider", { name: "Inspect bits" });
  await scene.focus();
  await scene.press("End");
  await expect(scene).toHaveAttribute("aria-valuetext", "Bit 31, value 0");
  await button(page, "Show flat bits").click();
  await expect(scene).toHaveClass(/bits-flat/);
  await button(page, "Show 3D bits").click();
  await button(page, "AT&T").click();
  await expect(output).toHaveText("0x00000023");
  const example = await listing.inputValue();
  await expect(page.locator(".pad-c")).toContainText(
    "uint32_t compute(uint32_t edi)",
  );
  await button(page, "Byte").click();
  await expect(output).toHaveText("0x23");
  await expect(button(page, "Solve for input")).toBeDisabled();
  await listing.fill(example);
  await expect(page.getByLabel("Argument edi")).toHaveValue("");
  await expect(button(page, "AT&T")).toHaveAttribute("aria-pressed", "false");
  await expect(output).toHaveCount(0);
  await listing.fill("mov w0, #41\nadd w0,w0,#1\nret");
  await expect(output).toHaveText("0x0000002a");
  await listing.fill(
    "0x1250: endbr64\n0x1254: xor edi,0x53\n0x1257: lea eax,[rdi+0x11]\n0x125a: ret",
  );
  await expect(page.locator(".pad-note")).toContainText("entry marker");
  await page.getByLabel("Argument edi").fill("65");
  await button(page, "Evaluate").click();
  await expect(output).toHaveText("0x00000023");
  await expect(
    page.getByLabel("Calculation step", { exact: true }),
  ).toContainText("0x1257");
  await button(page, "Inspect mixed from line 2").click();
  await button(page, "Use value").click();
  await expect(page.getByLabel("Argument edi")).toHaveValue("65");
  await expect(output).toHaveText("0x00000012");
  await button(page, "Use result").click();
  await expect(output).toHaveText("0x00000023");
  await listing.fill("mov eax, [ebx]");
  await expect(page.locator(".pad-placeholder")).toContainText("Line 1");
  await expect(output).toHaveCount(0);
  const oversized = "mov al,1\n;" + "a".repeat(16384) + "\nadd al,1";
  await listing.fill(oversized);
  await expect(listing).toHaveValue(oversized);
  await expect(page.getByRole("alert")).toContainText("Listing too long");
  await expect(output).toHaveCount(0);
  await listing.fill("mov al,dil\nxor al,0x53\nadd al,17\nret");
  await button(page, "Solve for input").click();
  await page.getByLabel("Solver target").fill("35");
  await button(page, "Solve").click();
  await expect(page.locator(".solution-list")).toContainText("dil = 0x41");
  expect(await exported(page, "Save Python solver", "vera_solve.py")).toContain(
    "s.add(result == 0x23)",
  );
  expect(await exported(page, "Save C code", "vera_compute.c")).toContain(
    "uint8_t compute(uint8_t dil)",
  );
  await page.getByLabel("Solver target").fill("256");
  await expect(page.locator(".solution-list")).toHaveCount(0);
  await button(page, "Solve").click();
  await expect(page.getByRole("alert")).toContainText(
    "outside the 8-bit range",
  );
  await button(page, "Clear listing").click();
  await expect(page.locator(".calc-output")).toHaveCount(0);
  await button(page, "Restore previous listing").click();
  await expect(page.locator(".pad-c")).toContainText("uint8_t compute");
  // Hold one real response to exercise cancellation after dispatch.
  let release!: () => void;
  const waitForRelease = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    "**/api/assembly",
    async (route) => {
      const response = await route.fetch();
      await waitForRelease;
      await route.fulfill({ response }).catch(() => {
        /* Client has already aborted. */
      });
    },
    { times: 1 },
  );
  const pending = page.waitForRequest("**/api/assembly");
  await listing.fill("mov al,77");
  await pending;
  await button(page, "Cancel").click();
  release();
  await expect(button(page, "Translate")).toBeVisible();
  await listing.fill("mov al,42");
  await expect(output).toHaveText("0x2a");
  expect(errors).toEqual([]);
});

test("narrow screen, reduced motion and target selection", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await button(page, "ARM64").click();
  await expect(page.locator(".calc-output")).toBeVisible();
  await button(page, "Inspect sum from line 1").click();
  await button(page, "Use value").click();
  await expect(page.locator(".pad-target")).toContainText("sum =");
  await expect(page.locator(".number-hex")).toHaveText("0x00000052");
  await button(page, "Use result").click();
  await expect(page.locator(".pad-target")).toContainText("rotated =");
  await expect(page.locator(".number-hex")).toBeVisible();
  expect(
    await page
      .locator(".pad-page")
      .evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBeTruthy();
  await expect(page.locator(".calc-output")).toHaveCSS(
    "animation-name",
    "none",
  );
});

test("ELF, C99, aliases, solve, search, provenance and mobile navigation", async ({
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
  await page.getByLabel("Project name").fill("Inspector " + Date.now());
  await button(page, "Create project").click();
  await expect(page.getByLabel("Choose binary file")).toBeEnabled();
  await page
    .getByLabel("Choose binary file")
    .setInputFiles(resolve("tests/fixtures/bin/transform-O0"));
  const detailUrls: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (/\/functions\/0x[\da-f]+$/i.test(path)) detailUrls.push(path);
  });
  await page
    .getByRole("button", { name: /ƒ transform_byte / })
    .click({ timeout: 240000 });
  // A row is only selectable after IDA establishes the analysis image base.
  await expect(page.locator(".explorer-meta .status")).toContainText("ready", {
    timeout: 240_000,
  });
  const reader = page.getByLabel("Readable pseudocode");
  await expect(reader).toContainText("0x53", { timeout: 90000 });
  const indexedAddress = await page
    .locator(".entity-row.selected .entity-label small")
    .innerText();
  expect(detailUrls.length).toBeGreaterThan(0);
  expect(
    detailUrls.every((url) => url.endsWith("/functions/" + indexedAddress)),
  ).toBe(true);
  await page.getByRole("tab", { name: "RAW", exact: true }).click();
  const raw = page.locator(".monaco-editor .view-lines .raw-inspectable");
  await raw
    .filter({ hasText: /^0x53$/i })
    .first()
    .click();
  await expect(page.locator(".value-inspector .number-hex")).toHaveText("0x53");
  await raw
    .filter({ hasText: /^0x11$/i })
    .first()
    .click();
  await expect(page.locator(".value-inspector .number-hex")).toHaveText("0x11");
  await page.getByRole("tab", { name: "C99", exact: true }).click();
  const source = page.getByLabel("C99 return expression");
  await expect(source).toContainText("uint8_t compute(uint8_t arg0)");
  await source.getByRole("button", { name: /const uint8_t mixed/ }).click();
  await expect(page.locator(".value-definition")).toContainText("INT_XOR");
  expect(await exported(page, "Save C code", "vera_compute.c")).toContain(
    "return sum;",
  );
  await button(page, "Return value").click();
  await button(page, "Solve").click();
  await page.getByLabel("Solver target").fill("0x23");
  await button(page, "Solve").click();
  await expect(page.locator(".solution-list")).toContainText("x = 0x41");
  expect(await exported(page, "Save C code", "vera_expression.c")).toContain(
    "return sum;",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByLabel("Solver target")).toHaveValue("0x23");
  await expect(page.locator(".solution-list")).toContainText("x = 0x41");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await button(page, "Show values in code").click();
  await expect(page.locator(".sample-strip")).toContainText("x = 0x41");
  await expect(source.locator(".sample-label")).toHaveText([
    "0x41",
    "0x12",
    "0x23",
  ]);
  await source.getByRole("button", { name: /const uint8_t mixed/ }).click();
  await expect(page.locator(".sample-number .number-hex")).toHaveText("0x12");
  await page.getByRole("tab", { name: "READ", exact: true }).click();
  await expect(reader).toContainText("x = 0x41");
  await button(page, "Clear example values").click();
  await expect(reader).not.toContainText("x = 0x41");
  await expect(page.locator(".sample-number")).toHaveCount(0);
  await button(page, "Return value").click();
  await button(page, "Calculate").click();
  await page.getByLabel("Argument x").fill("65");
  await button(page, "Evaluate").click();
  await button(page, "Show values in code").click();
  await expect(page.locator(".sample-strip")).toContainText("0x23");
  await openQuery(page, "decoy_stdout");
  await reader.locator('[data-role="write"]').first().click();
  await expect(page.locator(".sample-strip")).toHaveCount(0);
  await expect(page.locator(".value-inspector .number-hex")).toHaveText(
    "0x00000007",
  );
  await button(page, "Rename variable").click();
  await page.getByLabel("Variable display name").fill("running_sum");
  await button(page, "Apply variable name").click();
  await expect(reader).toContainText("running_sum = 7");
  await reader
    .locator('[data-role="read"]')
    .filter({ hasText: "running_sum" })
    .first()
    .click();
  await expect(page.locator(".value-main")).toContainText("Path dependent");
  await expect(page.locator(".value-inspector")).toContainText(
    "Incoming values",
  );
  await page.keyboard.press("Control+Shift+f");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox").fill("running_sum");
  await dialog
    .getByRole("option")
    .filter({ hasText: "running_sum = 7" })
    .click();
  await expect(reader.locator(".reader-current")).toContainText(
    "running_sum = 7",
  );
  await openQuery(page, "83", "Constant");
  await dialog
    .getByRole("option")
    .filter({ hasText: "transform_byte" })
    .first()
    .click();
  await expect(page.locator(".assembly-list .selected")).toContainText(/0x53/i);
  await button(page, "Range").click();
  await page
    .locator(".assembly-list tr")
    .filter({ hasText: /ADD EAX,\s*0x11/i })
    .click();
  await expect(
    page.locator(".assembly-list tr[aria-selected=true]"),
  ).toHaveCount(2);
  await button(page, "To pad").click();
  await expect(page.getByLabel("Assembly source")).toHaveValue(
    /^0x[0-9a-f]+: XOR EAX,\s*0x53\n0x[0-9a-f]+: ADD EAX,\s*0x11$/i,
  );
  await page.getByLabel("Argument eax").fill("0x41");
  await button(page, "Evaluate").click();
  await expect(page.locator(".pad-page .number-hex")).toHaveText("0x00000023");
  await button(page, "Back to binary").click();
  await button(page, "Show C").click();
  await expect(reader).toContainText("transform_byte");
  await page.getByRole("tab", { name: "Value", exact: true }).click();
  await page.getByRole("searchbox", { name: "Filter variables" }).fill("x");
  await page.locator(".value-binding").first().click();
  await button(page, "Inspect return expression").click();
  await expect(page.locator(".value-expression")).toContainText("0x53");
  await openQuery(page, "checksum:", "Strings");
  await dialog
    .getByRole("option")
    .filter({ hasText: "decoy_stdout" })
    .first()
    .click();
  await expect(page.locator(".assembly-list .selected")).toBeVisible();
  await openQuery(page, "7f 45 4c 46", "Bytes");
  await dialog.getByRole("option").first().click();
  await expect(page.getByLabel("HEX file offset")).toHaveValue("0x0");
  await expect(page.locator(".hex-match")).toHaveText(["7f", "45", "4c", "46"]);
  await page.setViewportSize({ width: 390, height: 844 });
  await openQuery(page, "transform_buffer");
  await reader.locator('[data-role="write"]').first().click();
  await expect(page.locator(".value-inspector .number-hex")).toHaveText(
    "0x00000000",
  );
  await page.locator(".value-jumps button").first().click();
  await expect(reader.locator(".reader-current")).toContainText("i = 0");
  await page.getByRole("tab", { name: "C99", exact: true }).click();
  await expect(page.locator(".source-empty")).toContainText("Cannot export");
  expect(errors).toEqual([]);
});

test("a delayed import stays in the project which initiated it", async ({
  page,
}) => {
  await page.goto("/");
  const file = page.getByLabel("Choose binary file");
  await expect(file).toBeDisabled();
  const name = "Import " + Date.now();
  async function create(project: string) {
    await button(page, "New project").first().click();
    await page.getByLabel("Project name").fill(project);
    await button(page, "Create project").click();
    await expect(page.locator(".project-switch")).toContainText(project);
  }
  await create(name);
  await expect(file).toBeEnabled();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const request = page.waitForRequest("**/api/projects/*/binaries");
  const uploaded = page.waitForResponse("**/api/projects/*/binaries");
  await page.route(
    "**/api/projects/*/binaries",
    async (route) => {
      // Keep the browser's original multipart payload including the file.
      await gate;
      await route.continue();
    },
    { times: 1 },
  );
  try {
    await file.setInputFiles(resolve("tests/fixtures/bin/transform-O0"));
    await request;
    await expect(file).toBeDisabled();
    await create("Separate " + name);
  } finally {
    release();
  }
  expect((await uploaded).status()).toBe(200);
  await expect(file).toBeEnabled();
  await expect(page.getByLabel("Selected binary")).toHaveCount(0);
  await expect(page.locator(".project-switch")).toHaveText("Separate " + name);
  await button(page, "VERA project library").click();
  await page
    .locator(".project-row")
    .filter({ has: page.getByText(name, { exact: true }) })
    .click();
  await expect(page.locator(".binary-row")).toContainText("transform-O0");
});

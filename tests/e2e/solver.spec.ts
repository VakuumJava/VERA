import { test, expect, type Page } from "@playwright/test";

const click = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).click();
const output = (page: Page) =>
  page.getByLabel("Standard output", { exact: true });
const stdin = (page: Page) =>
  page.getByLabel("Standard input", { exact: true });
const run = async (page: Page, value: string) => {
  await click(page, "Run solver");
  await expect(output(page)).toHaveText(value);
  await expect(page.locator(".solver-job-status")).toContainText("Exit 0");
};
const start = async (page: Page) => {
  await page.goto("/");
  await click(page, "Solver and REIT");
  await expect(page.getByRole("button", { name: "Run solver" })).toBeEnabled();
};
const open = async (page: Page, name: string, source: string) => {
  await page.getByLabel("Open source file", { exact: true }).setInputFiles({
    name,
    mimeType: "text/plain",
    buffer: Buffer.from(source),
  });
  await expect(page.locator(".solver-tab.chosen")).toContainText(name);
};
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      "vera-display-v1",
      JSON.stringify({
        state: { codeSize: 15, motion: false, flight: false },
        version: 0,
      }),
    );
  });
});

test("offline solver templates run across installed languages, drafts and downloads", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(String(err)));
  await start(page);
  await expect(page.locator(".solver-environment")).toContainText("Z3");
  await expect(page.locator(".solver-environment")).toContainText(
    "PyCryptodome",
  );
  await expect(page.locator(".editor-left .monaco-editor")).toBeVisible();
  await expect(output(page)).toHaveCount(0);
  await run(page, "0xef");
  await stdin(page).fill("0x1234");
  await expect(page.locator(".solver-job-status")).toContainText(
    "Previous run",
  );
  await expect(page.locator(".solver-input .solver-integer")).toContainText(
    "4660",
  );
  await page.locator(".solver-input .solver-integer").click();
  await expect(page.locator(".solver-input .solver-integer")).toContainText(
    "13330",
  );
  const select = page.getByLabel("Solver language", { exact: true });
  for (const language of ["c", "cpp", "rust", "javascript", "java", "lua"]) {
    await select.selectOption(language);
    await expect(page.locator(".solver-environment")).not.toContainText(
      "Checking",
    );
    if (
      (await select.locator("option:checked").textContent())?.includes(
        "unavailable",
      )
    ) {
      await expect(page.locator(".solver-error")).toBeVisible();
      continue;
    }
    await run(page, "0xef");
  }
  await select.selectOption("python");
  await expect(stdin(page)).toHaveValue("0x1234");
  await click(page, "Libraries and examples");
  const helper = page.waitForEvent("download");
  await page
    .getByRole("button", { name: /vera\.py.*Save local helper/ })
    .click();
  expect((await helper).suggestedFilename()).toBe("vera.py");
  await page.getByRole("button", { name: /word_z3.py/ }).click();
  await run(page, "0x41");
  const pending = page.waitForEvent("download");
  await click(page, "Save solver file");
  expect((await pending).suggestedFilename()).toBe("word_z3.py");
  await click(page, "Open assembly pad");
  await click(page, "Solver and REIT");
  await expect(output(page)).toHaveText("0x41");
  expect(errors).toEqual([]);
});

test("solver selection feeds REIT with exact line numbers, fresh replay and Python execution", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await start(page);
  await run(page, "0xef");
  const editor = page.locator(".editor-left .monaco-editor");
  await editor.locator(".view-line").first().click();
  await page.keyboard.press("Control+Home");
  for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Home");
  for (let i = 0; i < 2; i++) await page.keyboard.press("Shift+ArrowDown");
  await page.keyboard.press("Shift+End");
  await click(page, "REIT selection");
  const target = page.getByLabel("Known output", { exact: true });
  const value = page.getByLabel("Copy recovered value");
  await expect(target).toHaveValue("0xef");
  await expect(value).toHaveText("0x41");
  await expect(page.locator(".reit-line")).toHaveText(["L8", "L7", "L6"]);
  await page.locator(".reit-trace button").first().click();
  await expect(
    page.locator(".reit-left .monaco-editor textarea.inputarea"),
  ).toBeFocused();
  await expect(page.locator(".reit-difference code")).toHaveText([
    "0xd8",
    "0xef",
  ]);
  await page.locator(".reit-left .view-line").first().click();
  await expect(page.locator(".reit-difference code")).toHaveText([
    "0x41",
    "0x1b",
  ]);
  await target.fill("0x100");
  await expect(value).toHaveCount(0);
  await expect(page.locator(".reit-pending")).toContainText("exceeds");
  await target.fill("");
  await expect(page.locator(".reit-built")).toBeVisible();
  await target.fill("0xef");
  await expect(value).toHaveText("0x41");
  await click(page, "Python");
  await expect(page.locator(".reit-code")).toContainText("def restore(x)");
  await click(page, "Open in Solver");
  await expect(stdin(page)).toHaveValue("0xef");
  await expect(output(page)).toHaveCount(0);
  await page.keyboard.press("Control+Enter");
  await expect(output(page)).toHaveText("0x41");
  await expect(page.locator(".solver-check")).toHaveText("Output matched");
  expect(errors).toEqual([]);
});

test("real compilation error, file import without auto-run, stop and retry", async ({
  page,
}) => {
  await start(page);
  await open(page, "bad.c", "int main(void) {\n this is invalid;\n}\n");
  await expect(output(page)).toHaveCount(0);
  await click(page, "Run solver");
  await expect(page.locator(".solver-job-status")).toContainText(
    "Compile error",
  );
  await page.locator(".solver-goto").click();
  await expect(page.locator(".solver-editor-status")).toContainText("Ln 2");
  await open(
    page,
    "long.py",
    'import time\nprint("working")\ntime.sleep(45)\n',
  );
  await click(page, "Run solver");
  await expect(output(page)).toHaveText("working");
  await click(page, "Stop");
  await expect(page.locator(".solver-job-status")).toContainText("Stopped");
  await open(page, "text.py", "print(input().upper())");
  await stdin(page).fill("сова");
  await run(page, "СОВА");
  await click(page, "Use stdout as input");
  await expect(stdin(page)).toHaveValue("СОВА\n");
  await click(page, "Clear console");
  await expect(output(page)).toHaveCount(0);
  await page.getByLabel("Open source file", { exact: true }).setInputFiles({
    name: "fake.py",
    mimeType: "application/octet-stream",
    buffer: Buffer.from([0, 1, 2]),
  });
  await expect(page.locator(".solver-error")).toContainText("UTF-8");
});

test("mobile keyed example validates tag and does not store keys or source", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page);
  await click(page, "REIT");
  await page.getByLabel("REIT example").selectOption("keyed");
  const key = page.getByLabel("Known key in hex").filter({ visible: true });
  const known = "000102030405060708090a0b0c0d0e0f";
  await expect(key).toHaveValue(known);
  await expect(page.locator(".reit-answer")).toContainText("VERA");
  await key.fill("01".repeat(16));
  await expect(page.locator(".reit-pending")).toContainText(
    "authentication failed",
  );
  await expect(page.getByText("Forward replay matched")).toHaveCount(0);
  await key.fill(known);
  await expect(page.locator(".reit-answer")).toContainText("VERA");
  await click(page, "Python");
  await expect(page.locator(".reit-code")).not.toContainText(known);
  await click(page, "Open in Solver");
  await run(page, "56455241");
  await expect(
    page.locator(".solver-terminal .solver-byte-strip"),
  ).toContainText("VERA");
  const storage = await page.evaluate(() =>
    JSON.stringify({ ...localStorage, ...sessionStorage }),
  );
  expect(storage).not.toContain(known);
  expect(storage).not.toContain("def restore");
  await page.setViewportSize({ width: 720, height: 475 });
  await expect(page.getByRole("button", { name: "Run solver" })).toBeInViewport(
    { ratio: 0.99 },
  );
  await expect(output(page)).toBeInViewport({ ratio: 0.99 });
  await expect(page.locator(".solver-tab.chosen")).toBeInViewport({
    ratio: 0.99,
  });
});

test("pad, generated C and Z3 files open in Solver with their real input", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.locator(".number-hex")).toHaveText("0x7153ef9b");
  await click(page, "Open assembly in REIT");
  await expect(page.getByLabel("Copy recovered value")).toHaveText(
    "0x00000041",
  );
  await click(page, "Open assembly pad");
  await click(page, "Open Python solver in Solver");
  await click(page, "Run solver");
  await expect(output(page)).toContainText("0x7153ef9b");
  await click(page, "Open assembly pad");
  await page
    .locator(".pad-generated")
    .getByRole("button", { name: "Open C code in Solver" })
    .click();
  await expect(stdin(page)).toHaveValue("0x41");
  await run(page, "0x7153ef9b");
  for (const n of ["0065", "0b1000001"]) {
    await stdin(page).fill(n);
    await run(page, "0x7153ef9b");
  }
  await stdin(page).fill("0x100000000");
  await click(page, "Run solver");
  await expect(page.getByLabel("Diagnostics")).toContainText("unsigned 32-bit");
});

test("Crypto Lab generated functions run with their own input driver", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: "New project", exact: true })
    .first()
    .click();
  await page.getByLabel("Project name").fill("Solver transfer " + Date.now());
  await click(page, "Create project");
  await click(page, "Crypto Lab");
  await click(page, "Add operation");
  await page.getByLabel("Step 1 constant").fill("83");
  await page.getByLabel("Input bytes · hexadecimal").fill("00 ff 41 7f");
  for (const language of ["python", "c", "rust"]) {
    await page.getByLabel("Generated code language").selectOption(language);
    await click(page, "Verify & derive inverse");
    await click(page, "Open inverse in Solver");
    await expect(stdin(page)).toHaveValue("53ac122c");
    await expect(page.locator(".solver-environment")).not.toContainText(
      "Checking",
    );
    if (!(await page.locator(".solver-error").count())) {
      await run(page, "00ff417f");
      await expect(page.locator(".solver-check")).toHaveText("Output matched");
    }
    await click(page, "Crypto Lab");
  }
});
test("conversion previews do not overwrite input or execute code", async ({
  page,
}) => {
  await start(page);
  await stdin(page).fill("[0x56,69,82,65]");
  await click(page, "Convert input");
  await page.getByLabel("To format").selectOption("utf8");
  await expect(page.getByLabel("Converted result")).toHaveValue("VERA");
  await expect(stdin(page)).toHaveValue("[0x56,69,82,65]");
  await page.getByLabel("Input to convert").fill("[0x100]");
  await expect(page.getByRole("alert")).toContainText("0 to 255");
  await expect(
    page.getByRole("button", { name: "Use as input", exact: true }),
  ).toBeDisabled();
  await page.getByLabel("Input to convert").fill("[0x56,69,82,65]");
  await click(page, "Swap formats");
  await page.getByLabel("To format").selectOption("hex");
  await click(page, "Use as input");
  await expect(stdin(page)).toHaveValue("56455241");
  await expect(output(page)).toHaveCount(0);
  await click(page, "Find in solver");
  await expect(page.locator(".editor-left .find-widget")).toBeVisible();
  await page.keyboard.press("Escape");
  await click(page, "New solver tab");
  await expect(page.getByRole("button", { name: "Run solver" })).toBeDisabled();
  const ed = page.locator(".editor-left .monaco-editor");
  await ed.locator(".view-line").first().click();
  await page.keyboard.insertText("print(42)");
  await page.keyboard.press("Control+Enter");
  await expect(output(page)).toHaveText("42");
  await click(page, "Close scratch.py");
  await click(page, "Keep editing");
  await click(page, "Close scratch.py");
  await click(page, "Discard");
  await expect(stdin(page)).toHaveValue("56455241");
});

test("REIT accepts ordinary byte operations and reselecting the same example", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await start(page);
  await click(page, "REIT");
  const example = page.getByLabel("REIT example");
  await example.selectOption("word");
  await expect(page.getByLabel("Copy recovered value")).toHaveText("0x41");
  await example.selectOption("word");
  await expect(page.getByLabel("Copy recovered value")).toHaveText("0x41");
  await click(page, "Bytes");
  await page.getByLabel("REIT source").fill("y = bytes(b ^ 3 for b in x)");
  await click(page, "Convert known output");
  await page.getByLabel("Input to convert").fill("[66,65]");
  await page.getByLabel("From format").selectOption("array");
  await expect(page.getByLabel("Converted result")).toHaveValue("4241");
  await click(page, "Use as output");
  await expect(page.getByLabel("Known output", { exact: true })).toHaveValue(
    "4241",
  );
  await expect(page.getByLabel("Copy recovered value")).toHaveText("4142");
  await expect(page.locator(".reit-answer")).toContainText("AB");
  await page.getByLabel("REIT source").fill("y = bytes(b ^ 3 for b in x if b)");
  await expect(page.locator(".reit-pending")).toContainText("filtering");
  await expect(page.getByLabel("Copy recovered value")).toHaveCount(0);
  expect(
    await page
      .locator(".solver-page")
      .evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
});

test("unavailable language retains its editor and export, with an explicit reason", async ({
  page,
}) => {
  await page.route("**/api/solver/runtimes*", (route) =>
    route.fulfill({
      json: {
        limits: {
          run_seconds: 8,
          compile_seconds: 15,
          output_bytes: 65536,
          input_bytes: 131072,
        },
        runtimes: [
          {
            language: "python",
            ready: false,
            reason: "Test system lacks isolation.",
            version: null,
          },
        ],
      },
    }),
  );
  await page.goto("/");
  await click(page, "Solver and REIT");
  await expect(page.locator(".solver-error")).toContainText(
    "Test system lacks isolation.",
  );
  await expect(page.getByRole("button", { name: "Run solver" })).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Save solver file" }),
  ).toBeEnabled();
  await click(page, "REIT");
  await expect(page.getByLabel("Copy recovered value")).toHaveText("0x41");
});
test("expected output is tab-local, checks all byte pairs and cannot certify stale runs", async ({
  page,
}) => {
  await page.setViewportSize({ width: 740, height: 510 });
  await start(page);
  await click(page, "Compare with expected output");
  await page.getByLabel("Comparison format").selectOption("hex");
  const text = page.getByLabel("Expected stdout");
  await text.fill("e");
  await expect(
    page.getByRole("button", { name: "Apply check" }),
  ).toBeDisabled();
  await text.fill("EE");
  await click(page, "Apply check");
  await run(page, "0xef");
  await click(page, "Byte 1 differs");
  await expect(page.getByRole("dialog")).toContainText(
    "Expected 0xee, received 0xef at offset 0",
  );
  await click(page, "Use latest output");
  await expect(text).toHaveValue("0xef\n");
  await click(page, "Apply check");
  await expect(page.locator(".solver-check")).toHaveText("Output matched");
  const head = page.locator(".solver-terminal .solver-pane-head");
  expect(
    await head.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await click(page, "New solver tab");
  await expect(page.locator(".solver-compare")).not.toHaveAttribute(
    "data-state",
    "match",
  );
  await page.getByLabel("Switch open tab").selectOption({ label: "solver.py" });
  await expect(page.locator(".solver-check")).toHaveText("Output matched");
  await stdin(page).fill("0x42");
  await expect(page.locator(".solver-check")).toHaveCount(0);
  await expect(page.locator(".solver-job-status")).toContainText(
    "Previous run",
  );
  await click(page, "Compare with expected output");
  await click(page, "Remove check");
  await expect(page.locator(".solver-compare")).not.toHaveAttribute(
    "data-state",
    "pinned",
  );
});
test("the seven starter fragments share the same known-word inverse in their own syntax", async ({
  page,
}) => {
  test.setTimeout(90000);
  await start(page);
  const select = page.getByLabel("Solver language", { exact: true });
  for (const language of [
    "python",
    "c",
    "cpp",
    "rust",
    "javascript",
    "java",
    "lua",
  ]) {
    await select.selectOption(language);
    await expect(page.locator(".solver-environment")).not.toContainText(
      "Checking",
    );
    if (await page.locator(".solver-error").count()) continue;
    await run(page, "0xef");
    const editor = page.locator(".editor-left .monaco-editor");
    const row = editor
      .locator(".view-line")
      .filter({ hasText: /x\s*(?:\^=|=\s*x\s*~)\s*0x5a/ });
    await row.first().click();
    await page.keyboard.press("Home");
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Shift+ArrowDown");
    await page.keyboard.press("Shift+End");
    if (language === "python") await page.keyboard.press("Control+Shift+Enter");
    else await click(page, "REIT selection");
    await expect(page.locator(".reit-file")).toContainText(
      language === "java" ? "Main." : "solver.",
    );
    await expect(page.getByLabel("Known output", { exact: true })).toHaveValue(
      "0xef",
    );
    await expect(page.getByLabel("Copy recovered value")).toHaveText("0x41");
    if (language === "python") {
      await page.getByLabel("Known output", { exact: true }).fill("0x01");
      await click(page, "Editor");
      await click(page, "REIT");
      await expect(
        page.getByLabel("Known output", { exact: true }),
      ).toHaveValue("0x01");
    }
    await click(page, "Editor");
  }
});
test("edited source is protected across views until undo or explicit discard", async ({
  page,
}) => {
  await start(page);
  const dirty = () =>
    page.evaluate(() => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    });
  expect(await dirty()).toBe(false);
  await stdin(page).fill("0x42");
  expect(await dirty()).toBe(false);
  const editor = page.locator(".editor-left .monaco-editor");
  const type = async () => {
    await editor.locator(".view-line").first().click();
    await page.keyboard.press("End");
    await page.keyboard.insertText("#");
  };
  await type();
  await expect(page.getByLabel("Edited", { exact: true })).toBeAttached();
  await expect.poll(dirty).toBe(true);
  await page.keyboard.press("Control+z");
  await expect.poll(dirty).toBe(false);
  await type();
  await click(page, "Open assembly pad");
  await expect.poll(dirty).toBe(true);
  await click(page, "Solver and REIT");
  await click(page, "Close solver.py");
  await expect(page.getByRole("dialog")).toContainText("Close edited tab");
  await click(page, "Keep editing");
  await expect.poll(dirty).toBe(true);
  await click(page, "Close solver.py");
  await click(page, "Discard");
  await expect.poll(dirty).toBe(false);
});
test("short traces fit the compact panel and preserve all 64 bits", async ({
  page,
}) => {
  const traceFits = async () => {
    await expect
      .poll(() =>
        page.locator(".reit-scroll").evaluate((panel) => {
          const last = panel.querySelector(".reit-trace li:last-child");
          return (
            !!last &&
            last.getBoundingClientRect().bottom <=
              panel.getBoundingClientRect().bottom + 1
          );
        }),
      )
      .toBe(true);
  };
  await page.setViewportSize({ width: 720, height: 475 });
  await page.goto("/");
  await click(page, "Solver and REIT");
  await click(page, "REIT");
  await expect(page.locator(".reit-trace li")).toHaveCount(3);
  await traceFits();
  await page.getByLabel("REIT example").selectOption("listing");
  await expect(page.locator(".reit-file")).toContainText("Example · x86");
  await click(page, "Clear fragment");
  await expect(page.locator(".reit-file")).toContainText("New fragment");
  const editor = page.locator(".reit-left .monaco-editor");
  await expect(editor.locator(".view-line")).toHaveCount(1);
  await editor.locator(".view-line").first().click();
  await page.keyboard.type("xor rax, 0x53", { delay: 30 });
  await page.keyboard.press("Enter");
  await page.keyboard.type("add rax, 0x11", { delay: 30 });
  await page.getByLabel("Known output", { exact: true }).fill("0x23");
  const values = page.locator(".reit-trace li > button > code");
  await expect(page.getByLabel("Copy recovered value")).toHaveText(
    "0x0000000000000041",
  );
  await expect(values).toHaveText(["0x0000000000000012", "0x0000000000000041"]);
  for (const { width, height } of [
    { width: 720, height: 475 },
    { width: 360, height: 760 },
    { width: 320, height: 635 },
    { width: 1260, height: 800 },
  ]) {
    await page.setViewportSize({ width, height });
    await traceFits();
    if (width <= 360) {
      const bytes = page.locator(".reit-answer .binary-string > span");
      await expect(bytes).toHaveCount(8);
      await expect
        .poll(() =>
          bytes.evaluateAll(
            (groups) => new Set(groups.map((b) => b.offsetTop)).size,
          ),
        )
        .toBe(2);
      await page.locator(".reit-open").scrollIntoViewIfNeeded();
      await expect(values.last()).toBeInViewport({ ratio: 0.99 });
      const slider = page.getByRole("slider", { name: "Inspect bits" });
      const mask = page.locator(".reit-answer figcaption code");
      const answerHeight = () =>
        page.locator(".reit-answer").evaluate((el) => el.offsetHeight);
      await slider.press("Home");
      await expect(mask).toHaveText("0x1");
      const before = await answerHeight();
      await slider.press("End");
      await expect(mask).toHaveText("0x8000000000000000");
      expect(await answerHeight()).toBe(before);
      await traceFits();
    }
    await expect
      .poll(() =>
        page
          .locator(
            '.reit-trace li > button > code, [aria-label="Copy recovered value"] code',
          )
          .evaluateAll(
            (nodes) =>
              nodes.length === 3 &&
              nodes.every(
                (el) =>
                  el.clientWidth > 0 && el.scrollWidth <= el.clientWidth + 1,
              ),
          ),
      )
      .toBe(true);
  }
});

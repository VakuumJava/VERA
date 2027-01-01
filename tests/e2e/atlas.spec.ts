import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

test.use({
  launchOptions: { args: ["--enable-unsafe-swiftshader"] },
});

test.describe.configure({ mode: "parallel" });

const fixture = resolve("tests/fixtures/bin/transform-O0");
const errors: string[] = [];

test.beforeEach(async ({ page, request }) => {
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
  errors.length = 0;
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() =>
    localStorage.setItem(
      "vera-display-v1",
      JSON.stringify({
        state: { codeSize: 15, motion: true, flight: false },
        version: 0,
      }),
    ),
  );
});
test.afterEach(() => expect(errors).toEqual([]));

const tab = (page: Page, name: string) =>
  page.getByRole("tab", { name, exact: true }).first();
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true }).first();
const title = (page: Page) => page.locator(".code-breadcrumb span").first();

async function ready(page: Page) {
  await expect(page.locator(".explorer-meta .status")).toContainText("ready", {
    timeout: 180_000,
  });
}
// The first import needs no project: VERA makes one named after the file.
async function start(page: Page, files: string | string[] = fixture) {
  await page.goto("/");
  await page
    .getByLabel("Choose binaries for a new project")
    .setInputFiles(files);
  await ready(page);
}
async function go(page: Page, name: string) {
  // After a reload the workspace mounts a moment later than the page.
  await expect(page.locator(".explorer-meta")).toBeVisible();
  await page.keyboard.press("g");
  const input = page.getByRole("dialog").getByRole("combobox");
  await input.fill(name);
  await expect(
    page.getByRole("dialog").getByRole("option").first(),
  ).toContainText(name);
  await input.press("Enter");
  await expect(page.getByRole("dialog")).toBeHidden();
}

test("keyboard navigation, renaming and comments follow the reader through every view", async ({
  page,
}) => {
  await start(page);
  await go(page, "write_result");
  await expect(title(page)).toHaveText("write_result");
  await page.keyboard.press("]");
  await expect(title(page)).toHaveText("irreversible");
  await page.keyboard.press("Escape");
  await expect(title(page)).toHaveText("write_result");

  await page.keyboard.press("n");
  await page.getByLabel("New name").fill("save_flag");
  await page.keyboard.press("Enter");
  await expect(title(page)).toHaveText("save_flag");
  await expect(page.locator(".explorer")).toContainText("save_flag");

  await go(page, "main");
  await expect(page.locator(".reader")).toContainText("save_flag(");
  await page.locator(".reader button.code-literal", { hasText: "2" }).click();
  // The same physical key in a Russian layout.
  await page.evaluate(() =>
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ж",
        code: "Semicolon",
        bubbles: true,
      }),
    ),
  );
  await page.locator(".prompt-form textarea").fill("needs one argument");
  await page.keyboard.press("Enter");
  await expect(page.locator(".reader-note")).toHaveText(
    "// needs one argument",
  );
  await page.keyboard.press("a");
  await expect(page.locator(".assembly-list .asm-note")).toHaveText(
    "; needs one argument",
  );
  await expect(page.locator(".assembly-list")).toContainText("call save_flag");
  await page.keyboard.press("5");
  const line = page.locator(".flow-line", { hasText: "needs one argument" });
  await expect(line).toBeVisible();
  // One instruction stays one line, whatever the comment says.
  const heights = await page
    .locator(".flow-line > button:first-child")
    .evaluateAll((rows) =>
      rows.map((row) => (row as HTMLElement).offsetHeight),
    );
  expect(new Set(heights).size).toBe(1);
  await expect(
    page.locator(".flow-lines").filter({ hasText: "call save_flag" }),
  ).toBeVisible();

  // Letters typed into a field never act as commands.
  const filter = page.locator(".explorer input").first();
  await filter.fill("");
  await filter.pressSequentially("n;xb");
  await expect(filter).toHaveValue("n;xb");
  await expect(page.getByRole("dialog")).toBeHidden();
  await filter.fill("");

  await page.reload();
  await go(page, "main");
  await expect(page.locator(".reader-note")).toHaveText(
    "// needs one argument",
  );
});

test("control flow and call graphs show branch direction, paths and imports", async ({
  page,
}) => {
  await start(page);
  await go(page, "write_result");
  await tab(page, "CFG").click();
  await expect(page.locator(".flow-block")).toHaveCount(8);
  await expect(page.locator(".flow-block[data-entry]")).toContainText("0x12ec");
  await expect(page.locator(".flow-block[data-exit]")).toHaveCount(2);
  const overlap = await page.locator(".flow-block").evaluateAll((blocks) => {
    const boxes = blocks.map((b) => b.getBoundingClientRect());
    return boxes.some((a, i) =>
      boxes.some(
        (b, j) =>
          i < j &&
          a.left < b.right - 1 &&
          b.left < a.right - 1 &&
          a.top < b.bottom - 1 &&
          b.top < a.bottom - 1,
      ),
    );
  });
  expect(overlap).toBe(false);

  await tab(page, "Calls").click();
  const node = (name: string) =>
    page.locator(".call-node", { hasText: name }).first();
  await expect(node("transform_buffer")).toBeVisible();
  await expect(node("fopen")).toBeVisible();
  await expect(
    page.getByLabel("Shortest call path from the program entry"),
  ).toContainText("main");
  await button(page, "Imports").click();
  await expect(page.locator(".call-node", { hasText: "fopen" })).toHaveCount(0);
  await node("transform_buffer").dblclick();
  await expect(title(page)).toHaveText("transform_buffer");
});

test("a function with dozens of calls is laid out in columns", async ({
  page,
}) => {
  // The fixtures have no such function, so the answer of the API is replaced.
  const row = (i: number) => ({
    name: `callee_${i}`,
    address: `0x${(0x9000 + i * 16).toString(16)}`,
    size: 16,
    external: false,
  });
  const callees = Array.from({ length: 40 }, (_, i) => row(i));
  await page.route("**/callgraph", async (route) => {
    const main = (await (await route.fetch()).json()).nodes.find(
      (n: { name: string }) => n.name === "main",
    );
    await route.fulfill({
      json: {
        nodes: [main, ...callees],
        edges: [
          ...callees.map((c) => ({ source: main.address, target: c.address })),
          { source: callees[0].address, target: callees[30].address },
        ],
      },
    });
  });
  await start(page);
  await go(page, "main");
  await tab(page, "Calls").click();
  const nodes = page.locator(".call-node");
  await expect(nodes).toHaveCount(41);
  const boxes = await nodes.evaluateAll((all) =>
    all.map((n) => Math.round(n.getBoundingClientRect().left)),
  );
  // One column for the function itself and three for the calls.
  expect(new Set(boxes).size).toBe(4);
  await expect(page.locator(".route")).toHaveCount(40);
  await expect(page.locator(".graph-note")).toContainText("1 more call");
  await button(page, "Fit graph").click();
  await page
    .locator(`.react-flow__node[data-id="${callees[30].address}"]`)
    .hover();
  await expect(page.locator(".route")).toHaveCount(41);
});

test("the HEX view reads the whole file, selects by keyboard and interprets the bytes", async ({
  page,
}) => {
  await start(page);
  await go(page, "main");
  await tab(page, "HEX").click();
  const offset = page.getByLabel("HEX file offset");
  await expect(offset).toHaveValue("0x1416");
  const data = readFileSync(fixture);

  await offset.fill("0x0");
  await offset.press("Enter");
  await expect(page.locator(".hex-cursor").first()).toHaveText("7f");
  await page.getByLabel(/^Bytes of transform-O0/).focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+ArrowRight");
  await expect(page.locator(".hex-match")).toHaveText(["7f", "45", "4c", "46"]);
  await expect(page.locator(".hex-actions")).toContainText("4 bytes");

  // The last row holds the real end of the file.
  await offset.fill("0x" + (data.length - 1).toString(16));
  await offset.press("Enter");
  const last = page.locator(".hex-cursor").first();
  await expect(last).toBeInViewport();
  await expect(last).toHaveText(data.at(-1)!.toString(16).padStart(2, "0"));

  await offset.fill("0x18");
  await offset.press("Enter");
  const facts = page.getByLabel("Data at the selected byte");
  await expect(facts).toContainText(String(data.readBigUInt64LE(0x18)));
  await facts.getByRole("button", { name: "Big", exact: true }).click();
  await expect(facts).toContainText(String(data.readBigUInt64BE(0x18)));
});

test("3D views draw real data, stay idle when nothing moves and keep a text equivalent", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const view = window as unknown as { frames3d: number };
    view.frames3d = 0;
    const proto = WebGL2RenderingContext.prototype,
      clear = proto.clear;
    proto.clear = function (mask) {
      view.frames3d++;
      return clear.call(this, mask);
    };
  });
  await start(page);
  await go(page, "main");
  await tab(page, "3D").click();
  const drawn = () =>
    page.evaluate(() => (window as unknown as { frames3d: number }).frames3d);
  await expect.poll(drawn).toBeGreaterThan(0);
  const panel = page.getByLabel("Call relationships");
  await expect(panel).toContainText("write_result");
  await expect(panel).toContainText("decoy_stdout");
  await panel.getByText("write_result").click();
  await expect(panel).toContainText("transform_buffer");

  await tab(page, "File relief").click();
  await expect(page.locator(".space-panel")).toContainText(".text");
  await tab(page, "Byte cloud").click();
  const size = readFileSync(fixture).length;
  await expect(page.getByLabel("Byte cloud facts")).toContainText(
    (size - 2).toLocaleString("en-US"),
  );
  // On-demand rendering: a still scene costs nothing.
  await expect
    .poll(
      async () => {
        const before = await drawn();
        await page.waitForTimeout(400);
        return (await drawn()) - before;
      },
      { timeout: 15_000 },
    )
    .toBe(0);
});

test("two revisions are compared function by function", async ({
  page,
}, info) => {
  const builds = [1, 2].map((revision) => {
    const path = info.outputPath(`patched-v${revision}`);
    execFileSync("gcc", [
      "-O1",
      "-fno-inline",
      `-DREVISION=${revision}`,
      "-o",
      path,
      resolve("tests/fixtures/patched.c"),
    ]);
    return path;
  });
  await start(page, builds);
  await button(page, "Compare binaries").click();
  const rows = page.locator(".compare-row");
  await expect(rows.filter({ hasText: "check_limit" })).toBeVisible({
    timeout: 60_000,
  });
  await rows.filter({ hasText: "check_limit" }).click();
  const diff = page.getByLabel("Code difference");
  // The debug names are absent, so the parameter is a1.
  await expect(diff).toContainText("a1 < 0");
  await page.getByRole("tab", { name: /added/ }).click();
  const added = await rows.allInnerTexts();
  await page.getByRole("tab", { name: /removed/ }).click();
  const removed = await rows.allInnerTexts();
  // Order of the two imports decides the direction, so accept either.
  expect([...added, ...removed].join(" ")).toMatch(/audit/);
  expect([...added, ...removed].join(" ")).toMatch(/legacy/);
});

test("a dropped file creates a project, and layouts survive a reload", async ({
  page,
}) => {
  await page.goto("/");
  const bytes = [...readFileSync(fixture)];
  const transfer = await page.evaluateHandle((content) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(content)], "dropped-sample"));
    return data;
  }, bytes);
  await page.dispatchEvent("body", "dragenter", { dataTransfer: transfer });
  await expect(page.locator(".drop-zone")).toContainText("Drop to import");
  await page.dispatchEvent("body", "drop", { dataTransfer: transfer });
  await expect(page.locator(".drop-zone")).toBeHidden();
  await ready(page);
  await expect(page.locator(".project-switch")).toContainText("dropped-sample");

  await expect(page.getByLabel("Where to start")).toContainText(
    "XOR in a loop",
  );
  await go(page, "main");
  const saved = page.waitForResponse(
    (r) => r.url().includes("/layout") && r.request().method() === "PUT",
  );
  await button(page, "Layout: C and assembly").click();
  await expect(page.locator(".reader")).toBeVisible();
  await expect(page.locator(".assembly-list")).toBeVisible();
  await saved;
  await page.reload();
  await go(page, "main");
  await expect(page.locator(".reader")).toBeVisible();
  await expect(page.locator(".assembly-list")).toBeVisible();
});

test("reduced motion removes marker travel, and a phone width keeps every view", async ({
  page,
}) => {
  const travel = (label: string) =>
    page.evaluate((selector) => {
      document.querySelector<HTMLElement>(selector)!.click();
      return new Promise<number>((done) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() =>
            done(
              document
                .getAnimations()
                .filter((a) =>
                  String(
                    (a.effect as KeyframeEffect).getKeyframes()[0]?.transform,
                  ).startsWith("translate("),
                )
                .filter((a) => (a.effect as KeyframeEffect).pseudoElement)
                .length,
            ),
          ),
        ),
      );
    }, label);
  await start(page);
  await expect.poll(() => travel('[data-tab-id="hex"]')).toBe(1);
  await expect
    .poll(() => page.evaluate(() => document.getAnimations().length))
    .toBe(0);
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await travel('[data-tab-id="cfg"]')).toBe(0);

  await go(page, "main");
  await page.setViewportSize({ width: 390, height: 844 });
  const view = page.getByLabel("Editor view");
  for (const name of ["cfg", "hex", "calls", "space", "decompiler"]) {
    await view.selectOption(name);
    await expect(page.locator(".mobile-content > *").first()).toBeVisible();
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(wide, name).toBeLessThanOrEqual(0);
  }
});

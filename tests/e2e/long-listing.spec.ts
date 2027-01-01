import { expect, test, type Locator } from "@playwright/test";
import { resolve } from "node:path";
import { measureListing } from "./measure-listing";

// A partial intersection is insufficient. The original regression put the
// selected instruction a fraction of a pixel inside the bottom of the pane.
async function inPane(row: Locator, pane: Locator) {
  await expect(row).toBeVisible();
  await expect
    .poll(async () => {
      const [box, viewport, header] = await Promise.all([
        row.boundingBox(),
        pane.boundingBox(),
        pane
          .locator("thead")
          .count()
          .then((n) => (n ? pane.locator("thead").boundingBox() : null)),
      ]);
      return (
        !!box &&
        !!viewport &&
        box.y >= viewport.y + (header?.height ?? 0) - 1 &&
        box.y + box.height <= viewport.y + viewport.height + 1
      );
    })
    .toBe(true);
}

test("a long compiled function keeps distant rows visible across READ, Assembly and both P-code levels", async ({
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
  page.on("pageerror", (err) => errors.push(err.message));
  await page.setViewportSize({ width: 1440, height: 936 });
  await page.goto("/");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true }).first();
  const tab = (name: string) =>
    page.getByRole("tab", { name, exact: true }).first();
  await button("New project").click();
  await page.getByLabel("Project name").fill("Long function " + Date.now());
  await button("Create project").click();
  await expect(page.getByLabel("Choose binary file")).toBeEnabled();
  await page
    .getByLabel("Choose binary file")
    .setInputFiles(resolve("tests/fixtures/bin/long-chart"));
  await expect(page.locator(".explorer-meta .status")).toContainText("ready", {
    timeout: 240000,
  });
  await page.locator(".explorer input").fill("chart");
  await page
    .locator(".entity-row")
    .getByText("chart", { exact: true })
    .click({ timeout: 15000 });
  const source = page.locator(".reader");
  await expect(source.locator(".reader-row").first()).toBeVisible({
    timeout: 60000,
  });
  if (process.env.VERA_MEASURE_LISTING === "1")
    await measureListing(page.context());
  await page.getByLabel("Next operations").click();
  await expect(page.locator(".picker-pages")).toContainText("181–360");
  await page.keyboard.press("Control+f");
  const query = page.getByRole("dialog").getByRole("combobox");
  await query.fill("out[0x2cf]");
  await expect(page.locator(".palette-results")).toContainText("out[0x2cf]");
  await query.press("Enter");
  const tail = source
    .locator(".reader-current")
    .filter({ hasText: "out[0x2cf]" });
  await inPane(tail, source);
  expect(await source.locator(".reader-row").count()).toBeLessThan(100);
  await tail.locator(".reader-number").click();
  const asm = page.locator(".assembly-list");
  await inPane(asm.locator("tr.selected"), asm);
  const total =
    Number(await asm.locator("table").getAttribute("aria-rowcount")) - 1;
  expect(total).toBeGreaterThan(1000);
  expect(await asm.locator("tr").count()).toBeLessThan(100);
  await asm.evaluate((div) => (div.scrollTop = div.scrollHeight));
  const instruction = (index: number) =>
    asm.locator(`tr[data-index="${index}"]`);
  await instruction(total - 1).click();
  await instruction(total - 8).click({ modifiers: ["Shift"] });
  await expect(asm.locator("tr[aria-selected=true]")).toHaveCount(8);

  await tab("P-code").click();
  const list = page.locator(".pcode-pane");
  const filter = page.getByRole("searchbox", { name: "Filter P-code" });
  await filter.fill("return");
  const result = list
    .locator(".operation-row")
    .filter({ hasText: "RETURN" })
    .first();
  const address = await result.locator(".operation-address").innerText();
  await result.click();
  await filter.clear();
  await inPane(list.locator(".operation-row.selected"), list);
  expect(await list.locator(".operation-row").count()).toBeLessThan(100);
  await button("Raw P-code").click();
  const selected = list.locator(".raw-instruction.selected");
  await expect(selected).toContainText(address);
  await inPane(selected, list);
  await filter.fill("no matching operation");
  await button("Clear filter").click();
  await inPane(selected, list);
  expect(await list.locator(".raw-instruction").count()).toBeLessThan(100);
  expect(errors).toEqual([]);
});

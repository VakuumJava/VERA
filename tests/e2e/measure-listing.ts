import { expect, test, type BrowserContext, type Page } from "@playwright/test";

function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return (sorted[mid] + sorted[Math.floor((sorted.length - 1) / 2)]) / 2;
}

// Measure locally inside the browser so the Playwright transport isn't part of
// each sample. Layout completion is observable here, display latency is not.
async function selections(
  page: Page,
  selector: string,
  start: number,
  count: number,
) {
  await page
    .locator(selector)
    .nth(start + 2)
    .waitFor();
  return page.evaluate(
    async ({ selector, start, count }) => {
      const frame = () =>
        new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const results: number[] = [];
      for (let i = 0; i <= count; i++) {
        const element =
          document.querySelectorAll<HTMLButtonElement>(selector)[
            start + (i % 3)
          ];
        await frame();
        const before = performance.now();
        element.click();
        await new Promise((resolve) => setTimeout(resolve, 1));
        void document.body.offsetHeight;
        if (i > 0) results.push(performance.now() - before);
        await frame();
        await frame();
      }
      return results;
    },
    { selector, start, count },
  );
}

// Reuse only the isolated test context with its own indexed long-chart.
// Timings are diagnostic. Correctness and DOM budgets remain hard assertions.
export async function measureListing(context: BrowserContext) {
  const times = {
    read: [] as number[],
    asm: [] as number[],
    pcode: [] as number[],
  };
  const mounted = [];
  for (let pass = 0; pass < 3; pass++) {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    try {
      await page.setViewportSize({ width: 1440, height: 936 });
      await page.goto("/");
      await page.locator(".reader-row").first().waitFor();
      await page.keyboard.press("Escape");
      await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.allSettled(
          document
            .getAnimations()
            .filter((a) =>
              Number.isFinite(a.effect?.getComputedTiming().endTime),
            )
            .map((a) => a.finished),
        );
      });
      const tab = (name: string) =>
        page.getByRole("tab", { name, exact: true }).first();
      times.read.push(
        ...(await selections(page, ".reader button.code-literal", 3, 12)),
      );
      const read = await page.locator(".reader-row").count();
      await tab("Assembly").click();
      times.asm.push(
        ...(await selections(page, ".assembly-list tbody tr button", 5, 9)),
      );
      await tab("Decompiler").click();
      await page.locator(".reader-row").first().waitFor();
      const elapsed = await tab("P-code").evaluate(async (button) => {
        if (!(button instanceof HTMLElement))
          throw new Error("P-code tab is missing its HTML control");
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const start = performance.now();
        button.click();
        while (!document.querySelector(".operation-row")) {
          if (performance.now() - start > 5000)
            throw new Error("No P-code rows appeared");
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        void document.body.offsetHeight;
        return performance.now() - start;
      });
      times.pcode.push(elapsed);
      const pcode = await page.locator(".operation-row").count();
      expect(read).toBeGreaterThan(0);
      expect(pcode).toBeGreaterThan(0);
      expect(Math.max(read, pcode)).toBeLessThan(100);
      mounted.push({ read, pcode });
      expect(errors).toEqual([]);
    } finally {
      await page.close();
    }
  }
  const browser = context.browser();
  const summary = {
    browser: browser?.browserType().name(),
    version: browser?.version(),
    ...Object.fromEntries(
      Object.entries(times).map(([key, values]) => [
        key,
        Number(median(values).toFixed(2)),
      ]),
    ),
  };
  console.log("Listing medians in ms", JSON.stringify(summary));
  console.log("Mounted rows by page", JSON.stringify(mounted));
  await test.info().attach("listing-layout-ms", {
    body: JSON.stringify({ ...summary, mounted, times }, null, 2),
    contentType: "application/json",
  });
}

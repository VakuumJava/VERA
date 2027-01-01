import { test, expect } from "@playwright/test";
import { resolve } from "node:path";

test("real ELF import, decompile, slice and synchronized HEX", async ({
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
  await page
    .getByRole("button", { name: "New project", exact: true })
    .first()
    .click();
  await page.getByLabel("Project name").fill(`ELF integration ${Date.now()}`);
  await page
    .getByRole("button", { name: "Create project", exact: true })
    .click();
  await expect(page.getByLabel("Choose binary file")).toBeEnabled();
  await page
    .getByLabel("Choose binary file")
    .setInputFiles(resolve("tests/fixtures/bin/transform-O0"));
  const functions = page.getByRole("button", { name: /ƒ transform_byte / });
  await expect(functions).toBeVisible({ timeout: 240_000 });
  await functions.click();
  await expect(page.locator(".explorer-meta .status")).toContainText("ready", {
    timeout: 240_000,
  });
  await expect(
    page.getByText("IDA Pro", { exact: true }).first(),
  ).toBeVisible();
  await page.getByRole("tab", { name: "P-code", exact: true }).first().click();
  const filter = page.getByRole("searchbox", { name: "Filter P-code" });
  await filter.fill("return");
  const operation = page
    .locator(".operation-row")
    .filter({ hasText: "RETURN" })
    .first();
  const address = await operation.locator(".operation-address").innerText();
  await operation.click();
  await filter.clear();
  await expect(page.locator(".operation-row.selected")).toContainText(address);
  await page.getByRole("button", { name: "Raw P-code" }).click();
  await expect(page.locator(".raw-instruction.selected")).toContainText(
    address,
  );
  await filter.fill("no-matching-pcode");
  await expect(page.getByText("No matching rows")).toBeVisible();
  await page.getByRole("button", { name: "Clear filter" }).click();
  await expect(page.locator(".raw-instruction.selected")).toBeVisible();
  await page
    .getByRole("tab", { name: "Decompiler", exact: true })
    .first()
    .click();
  await page.getByRole("tab", { name: "Evidence", exact: true }).click();
  const target = page.getByLabel("Target operation");
  const returned = await target
    .locator("option")
    .filter({ hasText: "RETURN ·" })
    .first()
    .getAttribute("value");
  await target.selectOption(returned!);
  await page.getByLabel("Analysis scope").selectOption("function");
  await page.getByRole("button", { name: "Backward", exact: true }).click();
  await expect(page.locator(".focus-pane")).toContainText("INT_XOR");
  await expect(page.locator(".focus-pane")).toContainText(
    "Function-local slice",
  );
  await page.getByRole("tab", { name: "HEX", exact: true }).first().click();
  await expect(page.locator(".hex-table tbody tr").first()).toBeVisible();
  const offset = await page.getByLabel("HEX file offset").inputValue();
  // Rows start at multiples of 16, so the selected byte is a cell inside one.
  const cell = page.locator(".hex-cursor").first();
  await expect(cell).toBeInViewport();
  const row = cell.locator("xpath=ancestor::tr");
  const start = BigInt(`0x${await row.locator("td").first().innerText()}`);
  const column = await cell.evaluate((element) => {
    const td = element.closest("td")!;
    return [...td.parentElement!.children].indexOf(td) - 1;
  });
  expect(start % 16n).toBe(0n);
  expect(start + BigInt(column)).toBe(BigInt(offset));
});

test("Crypto Lab verifies an inverse and preserves its draft across navigation", async ({
  page,
}) => {
  await page.goto("/");
  await page
    .getByRole("button", { name: "New project", exact: true })
    .first()
    .click();
  await page.getByLabel("Project name").fill(`Draft integration ${Date.now()}`);
  await page
    .getByRole("button", { name: "Create project", exact: true })
    .click();
  await expect(page.getByLabel("Project name")).toBeHidden();
  await page.getByRole("button", { name: "Crypto Lab", exact: true }).click();
  await page
    .getByRole("button", { name: "Add operation", exact: true })
    .click();
  await page.getByLabel("Step 1 constant").fill("83");
  await page.getByLabel("Input bytes · hexadecimal").fill("00 ff 41 7f");
  await page
    .getByRole("button", { name: "Verify & derive inverse", exact: true })
    .click();
  await expect(page.locator(".generated-code")).toContainText("x ^ 83");
  await page.getByRole("button", { name: "Engines", exact: true }).click();
  await page.getByRole("button", { name: "Crypto Lab", exact: true }).click();
  await expect(page.getByLabel("Input bytes · hexadecimal")).toHaveValue(
    "00 ff 41 7f",
  );
  await expect(page.getByLabel("Step 1 constant")).toHaveValue("83");
  await expect(page.locator(".generated-code")).toContainText("x ^ 83");
  await page.getByLabel("Step 1 constant").fill("84");
  await expect(page.locator(".generated-code")).toContainText(
    "Verify the pipeline",
  );
});

test("a project or file that no longer exists is forgotten", async ({
  page,
  request,
}) => {
  const project = await (
    await request.post("/api/projects", {
      headers: { "X-VERA-Client": "workbench" },
      data: { name: `Emptied ${Date.now()}` },
    })
  ).json();
  const open = async (projectId: string) => {
    await page.evaluate(
      (state) =>
        localStorage.setItem(
          "vera-workspace-v1",
          JSON.stringify({ state, version: 0 }),
        ),
      { projectId, binaryId: "f".repeat(32), functionAddress: "0x1000" },
    );
    await page.reload();
  };
  await page.goto("/");

  // The answer about the file comes first, but the missing project decides.
  await page.route("**/api/projects/000*", async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 700));
    await route.continue();
  });
  await open("0".repeat(32));
  await expect(
    page.getByText("The last project is no longer here."),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Assembly pad" }),
  ).toBeVisible();

  await open(project.id);
  await expect(
    page.getByText("The last file is no longer in this project."),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: project.name })).toBeVisible();
  await expect(page.getByText("Unable to complete this action")).toBeHidden();
});

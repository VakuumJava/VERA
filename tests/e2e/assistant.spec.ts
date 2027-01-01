import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

test("the assistant streams an answer, saves the chat and restores it", async ({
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
  page.on("pageerror", (error) => errors.push(error.message));
  let config = {
    endpoint: "http://127.0.0.1:11434/v1",
    model: "local-model",
    auto_review: false,
  };
  let chat: {
    id: string;
    binary_id: string;
    title: string;
    function_address: string;
    function_name: string;
    mode: string;
    created: number;
    updated: number;
    messages: number;
  } | null = null;
  let messages: unknown[] = [];
  let savedPayload: Record<string, unknown> | null = null;
  const answer =
    "## Summary\n\nReturns the transformed byte at `0x1000`.\n\n- **XOR** constant\n- **Add** offset\n\n```c\nreturn (x ^ 0x53) + 0x11;\n```";
  const streamEvents = [
    {
      type: "chat",
      chat_id: "chat-1",
      title: "Explain this function",
      address: "0x1000",
      name: "main",
    },
    { type: "thinking", content: "Checking the pseudocode instructions." },
    {
      type: "tool",
      status: "started",
      name: "get_function",
      parameters: {},
    },
    { type: "tool", status: "done", name: "get_function", parameters: {} },
    { type: "delta", content: "## Summary\n\n" },
    { type: "delta", content: "Returns the transformed byte at `0x1000`." },
    { type: "delta", content: "\n\n- **XOR** constant\n- **Add** offset" },
    {
      type: "delta",
      content: "\n\n```c\nreturn (x ^ 0x53) + 0x11;\n```",
    },
    {
      type: "done",
      answer,
      verification: "Model hypothesis; review cited evidence",
      tools: [
        {
          name: "get_function",
          parameters: {},
          result: { address: "0x1000" },
        },
      ],
      citations: [
        { address: "0x1000", in_context: true },
        { address: "0x2000", in_context: false },
      ],
    },
  ];
  await page.route("**/api/assistant/config", async (route) => {
    if (route.request().method() === "PUT") {
      savedPayload = route.request().postDataJSON();
      config = { ...config, ...(savedPayload as typeof config) };
      await route.fulfill({ json: config });
    } else {
      await route.fulfill({ json: config });
    }
  });
  await page.route(
    /\/api\/assistant\/chats(?:\/[^/]+)?(?:\/messages)?$/,
    async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const method = req.method();
      const path = url.pathname;
      if (method === "PUT") {
        const body = req.postDataJSON() as { title?: string };
        if (chat && body.title) chat = { ...chat, title: body.title };
        await route.fulfill({ json: chat });
        return;
      }
      if (method === "DELETE") {
        chat = null;
        messages = [];
        await route.fulfill({ json: { deleted: true } });
        return;
      }
      if (path.endsWith("/messages")) {
        await route.fulfill({ json: messages });
        return;
      }
      await route.fulfill({ json: chat ? [chat] : [] });
    },
  );
  await page.route("**/api/assistant/ask", async (route) => {
    const body = route.request().postDataJSON() as {
      binary_id: string;
      address: string;
      mode: string;
      message: string;
    };
    savedPayload = body;
    const now = Date.now() / 1000;
    chat = {
      id: "chat-1",
      binary_id: body.binary_id,
      title: "Explain this function",
      function_address: body.address,
      function_name: "main",
      mode: body.mode,
      created: now,
      updated: now,
      messages: 2,
    };
    messages = [
      {
        id: 1,
        role: "user",
        content: body.message,
        meta: { mode: body.mode, address: body.address },
        created: now,
      },
      {
        id: 2,
        role: "assistant",
        content: answer,
        meta: {
          mode: body.mode,
          address: body.address,
          model: "local-model",
          verification: "Model hypothesis; review cited evidence",
          citations: [
            { address: "0x1000", in_context: true },
            { address: "0x2000", in_context: false },
          ],
          tools: [
            {
              name: "get_function",
              parameters: {},
              result: { address: "0x1000" },
            },
          ],
        },
        created: now + 1,
      },
    ];
    await route.fulfill({
      status: 200,
      contentType: "application/x-ndjson",
      body:
        streamEvents.map((event) => JSON.stringify(event)).join("\n") + "\n",
    });
  });
  await page.route("**/api/assistant/context/**", (route) =>
    route.fulfill({ json: { name: "main", address: "0x1000" } }),
  );

  await page.goto("/");
  await button(page, "New project").first().click();
  await page.getByLabel("Project name").fill("Assistant " + Date.now());
  await button(page, "Create project").click();
  await expect(page.getByLabel("Choose binary file")).toBeEnabled();
  await page
    .getByLabel("Choose binary file")
    .setInputFiles(resolve("tests/fixtures/bin/transform-O0"));
  await expect(page.locator(".prepared-actions")).toBeVisible({
    timeout: 240_000,
  });
  await button(page, "Open main").click();
  await expect(page.getByLabel("Readable pseudocode")).toContainText("main", {
    timeout: 90_000,
  });
  await page.getByRole("button", { name: "Assistant", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Assistant", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Saved chats" }),
  ).toBeVisible();
  await expect(page.getByText("No saved chats yet")).toBeVisible();

  await button(page, "Connection").click();
  const auto = page.getByLabel(/Review every new file automatically/);
  await expect(auto).not.toBeChecked();
  await auto.check();
  await button(page, "Save connection").click();
  await expect.poll(() => savedPayload?.["auto_review"]).toBe(true);

  const composer = page.getByLabel("Question for the assistant");
  await page
    .getByRole("button", {
      name: "Explain what this function does and its inputs/outputs.",
    })
    .click();
  await expect(composer).toHaveValue(
    "Explain what this function does and its inputs/outputs.",
  );
  await page.getByLabel(/Share this function/).check();
  await page.getByRole("button", { name: /Ask analyst/ }).click();
  const assistant = page.locator(".conversation-assistant");
  await expect(assistant).toContainText("Returns the transformed byte");
  await expect(assistant.locator(".markdown-body h4")).toHaveText("Summary");
  await expect(assistant.locator(".markdown-body strong").first()).toHaveText(
    "XOR",
  );
  await expect(assistant.locator(".md-code pre code")).toContainText(
    "return (x ^ 0x53) + 0x11;",
  );
  await expect(assistant.locator("code.addr").first()).toHaveText("0x1000");
  await expect(assistant.locator(".tool-chip")).toHaveCount(1);
  await expect(assistant.locator(".tool-chip summary")).toContainText(
    "get_function",
  );
  const evidence = assistant.locator(".assistant-evidence");
  await evidence.locator("summary").click();
  await expect(evidence).toContainText(
    "Model hypothesis; review cited evidence",
  );
  await expect(evidence).toContainText("not matched to an instruction");
  await expect(page.locator(".chat-open")).toContainText(
    "Explain this function",
  );
  await expect(page.locator(".chat-about")).toContainText("2 msg");

  await page
    .getByRole("button", { name: "Rename chat Explain this function" })
    .click();
  const titleInput = page.getByRole("textbox", {
    name: "Chat title",
    exact: true,
  });
  await titleInput.fill("Transform analysis");
  await titleInput.press("Enter");
  await expect(page.locator(".chat-open")).toContainText("Transform analysis");

  await button(page, "New chat").click();
  await expect(page.locator(".conversation-assistant")).toHaveCount(0);
  await page.locator(".chat-open").click();
  await expect(page.locator(".conversation-assistant")).toContainText(
    "Returns the transformed byte",
  );
  await expect(page.locator(".conversation-assistant .md-code")).toContainText(
    "return (x ^ 0x53) + 0x11;",
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator(".assistant-panel")).toBeVisible();
  expect(
    await page
      .locator(".assistant-page")
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBeTruthy();
  await page.setViewportSize({ width: 1440, height: 1000 });

  await button(page, "Delete chat Transform analysis").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Delete chat");
  await dialog
    .getByRole("button", { name: "Delete chat", exact: true })
    .click();
  await expect(page.getByText("No saved chats yet")).toBeVisible();
  await expect(page.locator(".conversation-assistant")).toHaveCount(0);
  expect(errors).toEqual([]);
});

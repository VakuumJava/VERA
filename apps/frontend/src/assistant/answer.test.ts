import { describe, expect, it } from "vitest";
import { applyEvent, savedMessage } from "./answer";
import type { AnswerEvent, Message } from "./types";

const empty: Message = {
  id: "answer",
  role: "assistant",
  content: "",
  streaming: true,
};
const play = (...events: AnswerEvent[]) => events.reduce(applyEvent, empty);

describe("streamed answer", () => {
  it("joins the pieces of the text and of the reasoning", () => {
    const message = play(
      { type: "thinking", content: "Check " },
      { type: "thinking", content: "the loop." },
      { type: "delta", content: "Returns " },
      { type: "delta", content: "`0x10`." },
    );
    expect(message.thinking).toBe("Check the loop.");
    expect(message.content).toBe("Returns `0x10`.");
    expect(message.streaming).toBe(true);
  });

  it("finishes the running call instead of adding a second one", () => {
    const message = play(
      { type: "tool", name: "get_function", status: "started" },
      { type: "tool", name: "get_function", status: "started" },
      { type: "tool", name: "get_function", status: "done" },
    );
    expect(message.tools?.map((tool) => tool.status)).toEqual([
      "done",
      "started",
    ]);
  });

  it("replaces the streamed text with the final answer", () => {
    const message = play(
      { type: "delta", content: "Draft" },
      {
        type: "done",
        answer: "Final",
        verification: "Review the evidence",
        tools: [],
        citations: [{ address: "0x10", in_context: true }],
      },
    );
    expect(message).toMatchObject({
      content: "Final",
      streaming: false,
      meta: { citations: [{ address: "0x10", in_context: true }] },
    });
  });

  it("keeps the partial text when the service fails", () => {
    const message = play(
      { type: "delta", content: "Half" },
      { type: "error", detail: "Connection closed" },
    );
    expect(message).toMatchObject({
      content: "Half",
      error: "Connection closed",
      streaming: false,
    });
  });
});

it("shows a saved answer that was stopped as stopped", () => {
  const meta = { stopped: true, tools: [{ name: "get_xrefs" }] };
  expect(
    savedMessage({ id: 1, role: "assistant", content: "Half", meta }),
  ).toMatchObject({ stopped: true, tools: [{ name: "get_xrefs" }] });
});

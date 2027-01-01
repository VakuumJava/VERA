import type { AnswerEvent, Message, SavedMessage, ToolCall } from "./types";

export function savedMessage(row: SavedMessage): Message {
  return {
    ...row,
    stopped: row.meta?.stopped,
    tools: row.meta?.tools,
  };
}

/** Marks the first running call with this name as finished. */
function finishTool(tools: ToolCall[], done: ToolCall): ToolCall[] {
  const index = tools.findIndex(
    (tool) => tool.name === done.name && tool.status === "started",
  );
  if (index < 0) return [...tools, done];
  return tools.map((tool, i) => (i === index ? { ...tool, ...done } : tool));
}

/** The answer after one more event of the stream. */
export function applyEvent(message: Message, event: AnswerEvent): Message {
  switch (event.type) {
    case "thinking":
      return {
        ...message,
        thinking: (message.thinking ?? "") + event.content,
      };
    case "delta":
      return { ...message, content: message.content + event.content };
    case "tool": {
      const { name, status, parameters } = event;
      const call = { name, status, parameters };
      const tools = message.tools ?? [];
      return {
        ...message,
        tools: status === "done" ? finishTool(tools, call) : [...tools, call],
      };
    }
    case "done":
      return {
        ...message,
        streaming: false,
        content: event.answer,
        tools: event.tools,
        meta: {
          ...message.meta,
          verification: event.verification,
          citations: event.citations,
        },
      };
    case "error":
      return { ...message, streaming: false, error: event.detail };
    default:
      return message;
  }
}

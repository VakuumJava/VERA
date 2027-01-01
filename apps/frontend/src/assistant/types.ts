export interface Connection {
  endpoint: string;
  model: string;
  auto_review: boolean;
}

export interface Citation {
  address: string;
  in_context: boolean;
}

export interface ToolCall {
  name: string;
  parameters?: unknown;
  result?: unknown;
  status?: "started" | "done";
}

export interface MessageMeta {
  mode?: string;
  address?: string;
  model?: string;
  verification?: string;
  citations?: Citation[];
  tools?: ToolCall[];
  stopped?: boolean;
  error?: string;
  legacy?: boolean;
}

export interface SavedMessage {
  id: number;
  role: "user" | "assistant";
  content: string;
  meta?: MessageMeta | null;
}

/** A message on screen. An answer that is still being written also has `streaming`. */
export interface Message extends Omit<SavedMessage, "id"> {
  id: number | string;
  thinking?: string;
  tools?: ToolCall[];
  streaming?: boolean;
  stopped?: boolean;
  error?: string;
}

export interface Chat {
  id: string;
  binary_id: string;
  title: string;
  function_address: string | null;
  function_name: string | null;
  mode: Mode;
  created: number;
  updated: number;
  messages: number;
}

export const modes = ["MENTOR", "ANALYST", "SPEEDRUN", "SOLVER"] as const;
export type Mode = (typeof modes)[number];

export type AnswerEvent =
  | { type: "chat"; chat_id: string; title: string }
  | { type: "thinking" | "delta"; content: string }
  | {
      type: "tool";
      name: string;
      status: "started" | "done";
      parameters?: unknown;
    }
  | {
      type: "done";
      answer: string;
      verification: string;
      tools: ToolCall[];
      citations: Citation[];
    }
  | { type: "error"; detail: string };

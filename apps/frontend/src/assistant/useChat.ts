import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, streamJson } from "../lib/api";
import { reason } from "../lib/notice";
import { applyEvent, savedMessage } from "./answer";
import type { AnswerEvent, Chat, Message, Mode, SavedMessage } from "./types";

const untitled = { id: null as string | null, title: "New chat" };

/** The open conversation about one binary: its messages and the answer in progress. */
export function useChat(binaryId: string | null) {
  const client = useQueryClient();
  const [chat, setChat] = useState(untitled);
  const [messages, setMessages] = useState<Message[]>([]);
  const [busy, setBusy] = useState<"loading" | "answering" | null>(null);
  const [error, setError] = useState<unknown>(null);
  // Only the newest request may change the screen. Anything older is aborted.
  const current = useRef<AbortController | null>(null);

  const refreshList = () =>
    void client.invalidateQueries({ queryKey: ["chats", binaryId] });

  const abandon = () => {
    current.current?.abort();
    current.current = null;
    setBusy(null);
  };
  const begin = (kind: "loading" | "answering") => {
    abandon();
    const request = new AbortController();
    current.current = request;
    setBusy(kind);
    setError(null);
    const live = () => current.current === request;
    return { signal: request.signal, live };
  };
  useEffect(() => () => current.current?.abort(), []);

  const startNew = () => {
    abandon();
    setChat(untitled);
    setMessages([]);
    setError(null);
  };

  const open = async ({ id, title }: Chat) => {
    const { signal, live } = begin("loading");
    setChat({ id, title });
    setMessages([]);
    try {
      const rows = await api<SavedMessage[]>(
        `/assistant/chats/${id}/messages`,
        { signal },
      );
      if (live()) setMessages(rows.map(savedMessage));
    } catch (caught) {
      if (live()) setError(caught);
    } finally {
      if (live()) setBusy(null);
    }
  };

  const updateLast = (change: (message: Message) => Message) =>
    setMessages((all) => [...all.slice(0, -1), change(all[all.length - 1])]);

  const stop = () => {
    abandon();
    updateLast((message) => ({ ...message, streaming: false, stopped: true }));
    refreshList();
  };

  const ask = async (question: {
    address: string;
    mode: Mode;
    message: string;
    model: string;
  }) => {
    const { address, mode, message, model } = question;
    const { signal, live } = begin("answering");
    const stamp = Date.now();
    setMessages((all) => [
      ...all,
      {
        id: `question-${stamp}`,
        role: "user",
        content: message,
        meta: { mode, address },
      },
      {
        id: `answer-${stamp}`,
        role: "assistant",
        content: "",
        streaming: true,
        meta: { mode, address, model },
      },
    ]);
    const onEvent = (event: AnswerEvent) => {
      if (!live()) return;
      if (event.type === "chat") {
        setChat({ id: event.chat_id, title: event.title });
        refreshList();
      } else updateLast((last) => applyEvent(last, event));
    };
    try {
      await streamJson<AnswerEvent>(
        "/assistant/ask",
        {
          binary_id: binaryId,
          chat_id: chat.id,
          address,
          mode,
          message,
          consent: true,
        },
        onEvent,
        signal,
      );
    } catch (caught) {
      if (live())
        updateLast((last) => ({
          ...last,
          streaming: false,
          error: reason(caught),
        }));
    } finally {
      if (live()) {
        setBusy(null);
        refreshList();
      }
    }
  };

  const retitle = (id: string, title: string) => {
    if (id === chat.id) setChat({ id, title });
  };

  return { chat, messages, busy, error, startNew, open, stop, ask, retitle };
}

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Settings2 } from "lucide-react";
import { api } from "../lib/api";
import { useWorkspace } from "../lib/store";
import { ErrorState, Owl } from "../ui/Common";
import { ChatList } from "./ChatList";
import { Composer } from "./Composer";
import { ConnectionForm } from "./ConnectionForm";
import { MessageCard } from "./MessageCard";
import type { Connection, Mode } from "./types";
import { useChat } from "./useChat";

const suggestions = [
  "Explain what this function does and its inputs/outputs.",
  "Find obfuscation and suggest verified deobfuscation steps.",
  "Summarize the control flow and suspicious behavior.",
  "Suggest a clearer name for this function.",
];

export function Assistant() {
  const binaryId = useWorkspace((s) => s.binaryId);
  const address = useWorkspace((s) => s.functionAddress);
  const query = useQuery({
    queryKey: ["assistant-connection"],
    queryFn: () => api<Connection | null>("/assistant/config"),
  });
  const connection = query.data ?? null;
  const { chat, messages, busy, ...actions } = useChat(binaryId);
  const [connecting, setConnecting] = useState(false);
  const [mode, setMode] = useState<Mode>("ANALYST");
  const [text, setText] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    log.current?.scrollTo(0, log.current.scrollHeight);
  }, [messages]);

  const startNew = () => {
    actions.startNew();
    input.current?.focus();
  };
  const ask = () => {
    if (!address || !connection) return;
    setText("");
    void actions.ask({
      address,
      mode,
      message: text.trim(),
      model: connection.model,
    });
  };

  return (
    <div className="assistant-page scroll-pane">
      <div className="page-heading">
        <div>
          <h1>
            <Owl state={busy === "answering" ? "working" : "idle"} size={30} />{" "}
            Assistant
          </h1>
          <p>
            Questions about a function, answered by a model you choose and
            backed by local analysis.
          </p>
        </div>
        <button type="button" onClick={() => setConnecting(!connecting)}>
          <Settings2 size={15} /> Connection
        </button>
      </div>
      {query.isError && (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      )}
      {(connecting || (query.isSuccess && !connection)) && (
        <ConnectionForm
          saved={connection}
          onSaved={() => setConnecting(false)}
        />
      )}
      <div className="assistant-shell">
        <ChatList
          binaryId={binaryId}
          openId={chat.id}
          onOpen={(chosen) => {
            setMode(chosen.mode);
            void actions.open(chosen);
          }}
          onNew={startNew}
          onRenamed={actions.retitle}
        />
        <section className="assistant-panel" aria-label="Chat">
          <header className="assistant-panel-head">
            <div className="assistant-panel-title">
              <strong>{chat.title}</strong>
              <span className="muted">
                {chat.id ? "Saved chat" : "New chat"} ·{" "}
                {connection?.model ?? "not connected"}
              </span>
            </div>
            {address && <code className="addr">{address}</code>}
          </header>
          <div className="assistant-messages" ref={log} aria-live="polite">
            {!!actions.error && <ErrorState error={actions.error} />}
            {busy === "loading" ? (
              <p className="muted">Loading saved messages…</p>
            ) : messages.length ? (
              messages.map((message) => (
                <MessageCard key={message.id} message={message} />
              ))
            ) : (
              <div className="assistant-empty">
                <Owl size={52} />
                <h3>
                  {address
                    ? `Ask about ${address}`
                    : "Select a function in the workspace"}
                </h3>
                <p className="muted">
                  Answers cite local addresses and stay saved with this binary.
                </p>
                <div className="assistant-suggestions">
                  {suggestions.map((suggestion) => (
                    <button
                      key={suggestion}
                      type="button"
                      disabled={!address}
                      onClick={() => {
                        setText(suggestion);
                        input.current?.focus();
                      }}
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <Composer
            binaryId={binaryId}
            address={address}
            connection={connection}
            mode={mode}
            onMode={setMode}
            text={text}
            onText={setText}
            input={input}
            answering={busy === "answering"}
            onAsk={ask}
            onStop={actions.stop}
          />
        </section>
      </div>
    </div>
  );
}

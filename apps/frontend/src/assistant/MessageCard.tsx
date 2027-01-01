import { Brain, Wrench } from "lucide-react";
import { Markdown } from "../ui/Markdown";
import type { Message, MessageMeta, ToolCall } from "./types";

export function MessageCard({ message }: { message: Message }) {
  const { meta, streaming, content } = message;
  if (message.role === "user")
    return (
      <article className="conversation-user">
        <header className="conversation-head">
          <strong>You</strong>
          {meta?.mode && <Tag>{meta.mode}</Tag>}
        </header>
        <p className="conversation-text">{content}</p>
      </article>
    );
  return (
    <article
      className={`conversation-assistant ${streaming ? "is-streaming" : ""}`}
    >
      <header className="conversation-head">
        <strong>Assistant · hypothesis</strong>
        {meta?.model && <Tag>{meta.model}</Tag>}
        {streaming && <span className="conversation-streaming">Writing…</span>}
      </header>
      {message.thinking && (
        <details className="assistant-thinking" open={streaming && !content}>
          <summary>
            <Brain size={13} /> Model reasoning{" "}
            <span className="muted">
              {message.thinking.length.toLocaleString()} chars
            </span>
          </summary>
          <pre>{message.thinking}</pre>
        </details>
      )}
      {streaming && !content && (
        <p className="assistant-pending">
          <span className="stream-dots" aria-hidden="true" /> Reading the
          function…
        </p>
      )}
      {content && (
        <div className="conversation-markdown">
          <Markdown content={content} />
          {streaming && <span className="stream-caret" aria-hidden="true" />}
        </div>
      )}
      {!!message.tools?.length && <ToolCalls calls={message.tools} />}
      {message.stopped && (
        <p className="assistant-note">
          Stopped before completion. The partial answer is kept; review its
          evidence.
        </p>
      )}
      {message.error && (
        <p className="assistant-note assistant-note--error">
          The answer failed: {message.error}
        </p>
      )}
      {!streaming && meta && <Evidence meta={meta} />}
    </article>
  );
}

function Tag({ children }: { children: string }) {
  return <span className="conversation-tag mono">{children}</span>;
}

function ToolCalls({ calls }: { calls: ToolCall[] }) {
  return (
    <div className="assistant-tools" aria-label="Local tool calls">
      {calls.map((call, index) => (
        <details
          key={index}
          className={`tool-chip tool-chip--${call.status ?? "done"}`}
        >
          <summary>
            <Wrench size={12} />
            <span>{call.name}</span>
            <span className="tool-status">
              {call.status === "started" ? "running" : "done"}
            </span>
          </summary>
          {[call.parameters, call.result].map(
            (value, part) =>
              value !== undefined && (
                <pre key={part}>{JSON.stringify(value, null, 2)}</pre>
              ),
          )}
        </details>
      ))}
    </div>
  );
}

function Evidence({ meta }: { meta: MessageMeta }) {
  const { verification, citations = [], legacy } = meta;
  if (!verification && !citations.length && !legacy) return null;
  return (
    <details className="assistant-evidence">
      <summary>Evidence &amp; verification</summary>
      {verification && <p>{verification}</p>}
      {citations.length > 0 && (
        <div className="assistant-citations">
          {citations.map(({ address, in_context }) => (
            <div key={address} className={in_context ? "" : "outside"}>
              <code className="addr">{address}</code>
              <span>
                {in_context
                  ? "present in selected function"
                  : "not matched to an instruction; review"}
              </span>
            </div>
          ))}
        </div>
      )}
      {legacy && <p className="muted">Imported from earlier chat history.</p>}
    </details>
  );
}

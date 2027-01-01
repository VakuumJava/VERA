import { useEffect, useState, type RefObject } from "react";
import { useQuery } from "@tanstack/react-query";
import { Send, Square } from "lucide-react";
import { api } from "../lib/api";
import { BusyButton, ErrorState } from "../ui/Common";
import { modes, type Connection, type Mode } from "./types";

export function Composer({
  binaryId,
  address,
  connection,
  mode,
  onMode,
  text,
  onText,
  input,
  answering,
  onAsk,
  onStop,
}: {
  binaryId: string | null;
  address: string | null;
  connection: Connection | null;
  mode: Mode;
  onMode: (mode: Mode) => void;
  text: string;
  onText: (text: string) => void;
  input: RefObject<HTMLTextAreaElement | null>;
  answering: boolean;
  onAsk: () => void;
  onStop: () => void;
}) {
  const [consent, setConsent] = useState(false);
  const [preview, setPreview] = useState(false);
  // Consent covers one function and one service, never the next ones.
  useEffect(() => {
    setConsent(false);
    setPreview(false);
  }, [address, connection?.endpoint]);
  const context = useQuery({
    queryKey: ["assistant-context", binaryId, address],
    queryFn: () => api(`/assistant/context/${binaryId}/${address}`),
    enabled: preview && !!address && !!binaryId,
  });
  const ready =
    consent && !!connection && !!address && !!text.trim() && !answering;
  const submit = () => {
    if (ready) onAsk();
  };

  return (
    <form
      className="assistant-composer"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="section-heading">
        <h2 className="mono">
          {address || "Select a function in the workspace"}
        </h2>
        <select
          aria-label="Answer style"
          value={mode}
          onChange={(event) => onMode(event.target.value as Mode)}
        >
          {modes.map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
      </div>
      <textarea
        ref={input}
        aria-label="Question for the assistant"
        rows={3}
        maxLength={8000}
        value={text}
        onChange={(event) => onText(event.target.value)}
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault();
            submit();
          }
        }}
        placeholder="Ask about the selected function…"
      />
      <div className="assistant-composer-tools">
        <button
          type="button"
          disabled={!address}
          onClick={() => setPreview(!preview)}
        >
          {preview ? "Hide" : "Preview"} context
        </button>
        <label className="consent">
          <input
            type="checkbox"
            checked={consent}
            onChange={(event) => setConsent(event.target.checked)}
          />
          Share this function’s code, P-code, references and local tool results
          with {connection?.endpoint || "the configured service"}.
        </label>
      </div>
      {preview &&
        (context.isError ? (
          <ErrorState error={context.error} />
        ) : (
          <pre className="context-preview">
            {context.data
              ? JSON.stringify(context.data, null, 2)
              : "Reading local context…"}
          </pre>
        ))}
      <div className="assistant-composer-actions">
        {answering && (
          <button type="button" onClick={onStop}>
            <Square size={12} /> Stop
          </button>
        )}
        <BusyButton
          className="primary"
          type="submit"
          busy={answering}
          disabled={!ready}
        >
          <Send size={14} />{" "}
          {answering ? "Writing…" : `Ask ${mode.toLowerCase()}`}
        </BusyButton>
      </div>
    </form>
  );
}

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { BusyButton, ErrorState } from "../ui/Common";
import type { Connection } from "./types";

export function ConnectionForm({
  saved,
  onSaved,
}: {
  saved: Connection | null;
  onSaved: () => void;
}) {
  const client = useQueryClient();
  const [endpoint, setEndpoint] = useState(saved?.endpoint ?? "");
  const [model, setModel] = useState(saved?.model ?? "");
  const [key, setKey] = useState("");
  const [autoReview, setAutoReview] = useState(saved?.auto_review ?? false);
  const save = useMutation({
    mutationFn: ({ removeKey }: { removeKey: boolean }) =>
      api<Connection>("/assistant/config", {
        method: "PUT",
        body: JSON.stringify({
          endpoint,
          model,
          auto_review: autoReview,
          api_key: key || null,
          remove_key: removeKey,
        }),
      }),
    onSuccess: (connection) => {
      client.setQueryData(["assistant-connection"], connection);
      onSaved();
    },
  });
  return (
    <form
      className="lab-section connection-form"
      onSubmit={(event) => {
        event.preventDefault();
        save.mutate({ removeKey: false });
      }}
    >
      <label>
        Service address
        <input
          required
          value={endpoint}
          onChange={(event) => setEndpoint(event.target.value)}
          placeholder="http://127.0.0.1:11434/v1"
        />
      </label>
      <label>
        Model
        <input
          required
          value={model}
          onChange={(event) => setModel(event.target.value)}
          placeholder="Name as the service lists it"
        />
      </label>
      <label>
        API key
        <input
          type="password"
          autoComplete="off"
          value={key}
          onChange={(event) => setKey(event.target.value)}
          placeholder="Leave empty to keep the stored key"
        />
      </label>
      <label className="consent">
        <input
          type="checkbox"
          checked={autoReview}
          onChange={(event) => setAutoReview(event.target.checked)}
        />
        Review every new file automatically. This sends up to 12 of its
        functions to the service without asking each time.
      </label>
      <p className="muted">
        Works with any server that speaks the common chat completions protocol,
        including one on this computer. The key is kept in the credential store
        of your system, and a local server may not need one.
      </p>
      {save.isError && <ErrorState error={save.error} />}
      <div className="debug-controls">
        <BusyButton busy={save.isPending} type="submit">
          Save connection
        </BusyButton>
        <button
          type="button"
          disabled={!saved || save.isPending}
          onClick={() => save.mutate({ removeKey: true })}
        >
          Remove stored key
        </button>
      </div>
    </form>
  );
}

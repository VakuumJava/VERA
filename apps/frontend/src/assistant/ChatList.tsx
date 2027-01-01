import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Pencil, Plus, Trash2, X } from "lucide-react";
import { api } from "../lib/api";
import { BusyButton, ErrorState, Modal } from "../ui/Common";
import type { Chat } from "./types";

export function ChatList({
  binaryId,
  openId,
  onOpen,
  onNew,
  onRenamed,
}: {
  binaryId: string | null;
  openId: string | null;
  onOpen: (chat: Chat) => void;
  onNew: () => void;
  onRenamed: (id: string, title: string) => void;
}) {
  const client = useQueryClient();
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Chat | null>(null);
  const chats = useQuery({
    queryKey: ["chats", binaryId],
    queryFn: () => api<Chat[]>(`/assistant/chats/${binaryId}`),
    enabled: !!binaryId,
  });
  const refresh = () =>
    client.invalidateQueries({ queryKey: ["chats", binaryId] });
  const rename = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) =>
      api(`/assistant/chats/${id}`, {
        method: "PUT",
        body: JSON.stringify({ title }),
      }),
    onSuccess: (_, { id, title }) => {
      setRenaming(null);
      onRenamed(id, title);
      void refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) =>
      api(`/assistant/chats/${id}`, { method: "DELETE" }),
    onSuccess: (_, id) => {
      setDeleting(null);
      if (id === openId) onNew();
      void refresh();
    },
  });

  return (
    <aside className="assistant-sidebar" aria-label="Saved chats">
      <div className="assistant-sidebar-head">
        <h2>Saved chats</h2>
        <button type="button" onClick={onNew} disabled={!binaryId}>
          <Plus size={14} /> New chat
        </button>
      </div>
      {!binaryId ? (
        <Note>Open a binary to keep saved chats.</Note>
      ) : chats.isLoading ? (
        <Note>Loading chats…</Note>
      ) : chats.isError ? (
        <ErrorState error={chats.error} retry={() => void chats.refetch()} />
      ) : !chats.data?.length ? (
        <Note>No saved chats yet. Ask a question to start one.</Note>
      ) : (
        <ul className="chat-list">
          {chats.data.map((chat) => (
            <li
              key={chat.id}
              className={`chat-row ${chat.id === openId ? "active" : ""}`}
            >
              {renaming === chat.id ? (
                <TitleForm
                  title={chat.title}
                  busy={rename.isPending}
                  onSave={(title) => rename.mutate({ id: chat.id, title })}
                  onCancel={() => setRenaming(null)}
                />
              ) : (
                <>
                  <button
                    type="button"
                    className="chat-open"
                    aria-current={chat.id === openId ? "true" : undefined}
                    onClick={() => onOpen(chat)}
                  >
                    <span className="chat-title">{chat.title}</span>
                    <span className="chat-about">
                      {chat.function_name || chat.function_address || "general"}{" "}
                      · {chat.messages} msg
                    </span>
                  </button>
                  <div className="chat-actions">
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Rename chat ${chat.title}`}
                      title="Rename chat"
                      onClick={() => setRenaming(chat.id)}
                    >
                      <Pencil size={13} />
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`Delete chat ${chat.title}`}
                      title="Delete chat"
                      onClick={() => setDeleting(chat)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {rename.isError && <ErrorState error={rename.error} />}
      <Modal
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete chat"
        description="This removes the saved conversation and its messages from this binary."
      >
        <p>Delete “{deleting?.title}”? This cannot be undone.</p>
        {remove.isError && <ErrorState error={remove.error} />}
        <div className="debug-controls">
          <button type="button" onClick={() => setDeleting(null)}>
            Cancel
          </button>
          <BusyButton
            type="button"
            className="danger"
            busy={remove.isPending}
            onClick={() => deleting && remove.mutate(deleting.id)}
          >
            <Trash2 size={13} /> Delete chat
          </BusyButton>
        </div>
      </Modal>
    </aside>
  );
}

function Note({ children }: { children: string }) {
  return <p className="muted assistant-sidebar-empty">{children}</p>;
}

function TitleForm({
  title,
  busy,
  onSave,
  onCancel,
}: {
  title: string;
  busy: boolean;
  onSave: (title: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(title);
  const next = value.trim();
  return (
    <form
      className="chat-rename"
      onSubmit={(event) => {
        event.preventDefault();
        if (next) onSave(next);
      }}
    >
      <input
        aria-label="Chat title"
        autoFocus
        maxLength={120}
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      <button
        type="submit"
        className="icon-button"
        aria-label="Save chat title"
        disabled={busy || !next}
      >
        <Check size={13} />
      </button>
      <button
        type="button"
        className="icon-button"
        aria-label="Cancel rename"
        onClick={onCancel}
      >
        <X size={13} />
      </button>
    </form>
  );
}

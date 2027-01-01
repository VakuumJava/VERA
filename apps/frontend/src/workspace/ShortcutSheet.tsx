import { useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import {
  actionIds,
  actions,
  keyFor,
  keyName,
  useKeymap,
  type Action,
} from "../lib/keymap";
import { fixedShortcuts, keyOf } from "../lib/shortcuts";

const groups = ["Move around", "Read code", "Write"] as const;

export function ShortcutSheet() {
  const { custom, assign, reset } = useKeymap();
  const [waiting, wait] = useState<Action | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const own = Object.keys(custom).length;
  const listening = useRef(waiting);
  listening.current = waiting;
  // The next key belongs to this sheet, before any other handler sees it.
  useEffect(() => {
    if (!waiting) return;
    const press = (event: KeyboardEvent) => {
      if (/^(?:Shift|Control|Alt|Meta|AltGraph)$/.test(event.key)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") {
        wait(null);
        return;
      }
      const reason =
        event.ctrlKey || event.metaKey || event.altKey
          ? "Choose one key without Ctrl, Alt or Cmd"
          : assign(listening.current!, keyOf(event));
      setProblem(reason);
      if (!reason) wait(null);
    };
    window.addEventListener("keydown", press, true);
    return () => window.removeEventListener("keydown", press, true);
  }, [waiting, assign]);
  return (
    <>
      <p className="shortcut-hint" role="status">
        {problem ??
          (waiting
            ? `Press a key for “${actions[waiting].label}”. Esc keeps the old one.`
            : "Select a key to change it. Two commands with one key trade places.")}
      </p>
      <div className="shortcut-sheet">
        {groups.map((group) => (
          <section key={group}>
            <h3>{group}</h3>
            <dl>
              {actionIds
                .filter((id) => actions[id].group === group)
                .map((id) => (
                  <div key={id}>
                    <dt>{actions[id].label}</dt>
                    <dd>
                      <button
                        className="key-button"
                        data-waiting={waiting === id || undefined}
                        data-custom={!!custom[id] || undefined}
                        aria-label={`${actions[id].label}: ${keyName(keyFor(custom, id))}. Change key`}
                        onClick={() => {
                          setProblem(null);
                          wait(waiting === id ? null : id);
                        }}
                      >
                        {waiting === id ? "…" : keyName(keyFor(custom, id))}
                      </button>
                    </dd>
                  </div>
                ))}
            </dl>
          </section>
        ))}
        {fixedShortcuts.map((group) => (
          <section key={group.title}>
            <h3>{group.title}</h3>
            <dl>
              {group.keys.map(([keys, label]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>
                    {keys.split(/\s{2,}/).map((key) => (
                      <kbd key={key}>{key}</kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
      {own > 0 && (
        <div className="modal-actions">
          <button onClick={() => reset()}>
            <RotateCcw size={14} /> Default keys
          </button>
        </div>
      )}
    </>
  );
}

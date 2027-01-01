import { useEffect } from "react";
import { api } from "../lib/api";
import { useNames } from "../code/reader";
import { useWorkspace } from "../lib/store";
import { notifyError } from "../lib/notice";
import { useUndo } from "./undo";

async function store(key: string, name: string) {
  const [binaryId, ...rest] = JSON.parse(key) as string[];
  const before = useNames.getState().names[key] ?? "";
  // The listing changes at once. A failed save puts the old name back.
  useNames.getState().put(key, name);
  try {
    await api(`/binaries/${binaryId}/names`, {
      method: "PUT",
      body: JSON.stringify({ key: JSON.stringify(rest), name }),
    });
  } catch (error) {
    useNames.getState().put(key, before);
    throw error;
  }
}

export async function renameVariable(
  key: string,
  name: string,
  original: string,
) {
  const before = useNames.getState().names[key] ?? "";
  if (before === name) return;
  try {
    await store(key, name);
    useUndo.getState().push({
      label: name ? `rename ${original} to ${name}` : `original ${original}`,
      undo: () => store(key, before),
      redo: () => store(key, name),
    });
  } catch (error) {
    notifyError(error);
  }
}

// Names come with the project. Names an older VERA kept only in this browser
// are handed over once.
export function useVariableNames() {
  const id = useWorkspace((s) => s.binaryId);
  useEffect(() => {
    if (!id) return;
    let active = true;
    const load = async () => {
      let saved = await api<Record<string, string>>(`/binaries/${id}/names`);
      const { names, stored } = useNames.getState();
      if (!stored[id])
        for (const [key, name] of Object.entries(names)) {
          const [owner, ...rest] = JSON.parse(key) as string[];
          const short = JSON.stringify(rest);
          if (owner === id && !saved[short])
            saved = await api(`/binaries/${id}/names`, {
              method: "PUT",
              body: JSON.stringify({ key: short, name }),
            });
        }
      if (active) useNames.getState().adopt(id, saved);
    };
    // Without the service the local copy stays on screen.
    load().catch(() => undefined);
    return () => {
      active = false;
    };
  }, [id]);
}

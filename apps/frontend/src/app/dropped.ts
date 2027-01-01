import { invoke, isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";

export const fileName = (path: string) =>
  path.split(/[\\/]/).filter(Boolean).pop() ?? "dropped";
// A dragged web link arrives in the same list as files do.
const local = (path: string) => /^(\/|[A-Za-z]:\\)/.test(path);

// The Linux shell reports dropped files itself, because its web view does not.
// Elsewhere this stays silent and the page receives ordinary drop events.
export function onNativeDrop(on: {
  over: (over: boolean) => void;
  drop: (files: () => Promise<File[]>) => void;
}) {
  if (!isTauri()) return () => {};
  let stop: (() => void) | undefined,
    active = true;
  void getCurrentWindow()
    .onDragDropEvent(({ payload }) => {
      if (payload.type === "enter") on.over(payload.paths.some(local));
      else if (payload.type === "leave") on.over(false);
      else if (payload.type === "drop") {
        on.over(false);
        const paths = payload.paths.filter(local);
        if (paths.length) on.drop(() => readDropped(paths));
      }
    })
    .then((unlisten) => {
      if (active) stop = unlisten;
      else unlisten();
    });
  return () => {
    active = false;
    stop?.();
  };
}

export async function readDropped(paths: string[]) {
  const files: File[] = [];
  for (const path of paths) {
    const name = fileName(path);
    try {
      files.push(
        new File([await invoke<ArrayBuffer>("read_dropped", { path })], name),
      );
    } catch (error) {
      throw new Error(`${name}: ${String(error)}`);
    }
  }
  return files;
}

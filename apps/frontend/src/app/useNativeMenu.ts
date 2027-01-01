import { useEffect, useRef } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

type Command = "import" | "project" | "search";

/** Runs the commands of the desktop window's own menu. */
export function useNativeMenu(commands: Record<Command, () => void>) {
  const latest = useRef(commands);
  latest.current = commands;
  useEffect(() => {
    if (!isTauri()) return;
    const listening = listen<Command>("vera-menu", ({ payload }) =>
      latest.current[payload]?.(),
    );
    return () => void listening.then((stop) => stop());
  }, []);
}

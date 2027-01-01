import { useEffect, useRef, useState } from "react";
import { FileDown } from "lucide-react";
import { onNativeDrop } from "./dropped";

const carriesFiles = (event: DragEvent) =>
  !!event.dataTransfer?.types.includes("Files");

export function DropZone({
  busy,
  project,
  onFiles,
  onError,
}: {
  busy: boolean;
  project?: string;
  onFiles: (files: File[]) => void;
  onError: (message: string) => void;
}) {
  const [over, setOver] = useState(false);
  const latest = useRef({ busy, onFiles, onError });
  latest.current = { busy, onFiles, onError };
  useEffect(
    () =>
      onNativeDrop({
        over: setOver,
        drop: (files) => {
          if (latest.current.busy) return;
          files().then(
            (list) => latest.current.onFiles(list),
            (error: Error) => latest.current.onError(error.message),
          );
        },
      }),
    [],
  );
  useEffect(() => {
    let depth = 0;
    const enter = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      depth++;
      setOver(true);
    };
    const move = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = latest.current.busy ? "none" : "copy";
    };
    const leave = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setOver(false);
    };
    const drop = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      // Without this the browser would leave VERA and open the file itself.
      e.preventDefault();
      depth = 0;
      setOver(false);
      if (!latest.current.busy)
        latest.current.onFiles(Array.from(e.dataTransfer!.files));
    };
    window.addEventListener("dragenter", enter);
    window.addEventListener("dragover", move);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragenter", enter);
      window.removeEventListener("dragover", move);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, []);
  if (!over) return null;
  return (
    <div className="drop-zone" aria-hidden="true">
      <div>
        <FileDown size={30} />
        <strong>
          {busy ? "An import is still running" : "Drop to import"}
        </strong>
        <span>
          {busy
            ? "Try again when it finishes."
            : project
              ? `Into ${project}`
              : "A project is created for it"}
        </span>
      </div>
    </div>
  );
}

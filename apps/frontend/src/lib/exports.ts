import { api, download, responseFor } from "./api";
import { client } from "./client";
import { useWorkspace } from "./store";
import type { BinaryInfo } from "./types";
import { notifyError } from "./notice";

const stem = (name: string) => name.replace(/[^\w.+-]+/g, "_") || "binary";

export async function exportNotes(
  binary: Pick<BinaryInfo, "id" | "name">,
  format: "markdown" | "ida",
) {
  try {
    const text = await (
      await responseFor(`/binaries/${binary.id}/report?format=${format}`)
    ).text();
    if (format === "ida")
      download(`${stem(binary.name)}-vera.py`, text, "text/x-python");
    else download(`${stem(binary.name)}-notes.md`, text, "text/markdown");
  } catch (error) {
    notifyError(error);
  }
}

export async function savePatched(binary: Pick<BinaryInfo, "id" | "name">) {
  try {
    const response = await responseFor(`/binaries/${binary.id}/patched`);
    const name = decodeURIComponent(
      response.headers.get("content-disposition")?.split("''")[1] ??
        `${stem(binary.name)}.patched`,
    );
    download(
      name,
      new Uint8Array(await response.arrayBuffer()),
      "application/octet-stream",
    );
  } catch (error) {
    notifyError(error);
  }
}

// The copy becomes its own file of the project, so its C, graphs and values
// come from the changed bytes. Compare then shows what the change did.
export async function analyzePatched(binary: Pick<BinaryInfo, "id">) {
  try {
    const { binary: copy } = await api<{ binary: BinaryInfo }>(
      `/binaries/${binary.id}/patched/import`,
      { method: "POST" },
    );
    await Promise.all(
      ["project", "projects", "jobs"].map((key) =>
        client.invalidateQueries({ queryKey: [key] }),
      ),
    );
    if (useWorkspace.getState().binaryId === binary.id)
      useWorkspace.getState().set({ view: "compare", compareWith: copy.id });
  } catch (error) {
    notifyError(error);
  }
}

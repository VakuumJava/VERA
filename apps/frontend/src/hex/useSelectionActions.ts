import { useState } from "react";
import { patch, revert, toHex, usePatches, type Edit } from "../edits/patches";
import { copyText } from "../lib/clipboard";
import { notifyError } from "../lib/notice";
import { useWorkspace } from "../lib/store";
import type { Address, FunctionInfo } from "../lib/types";
import { exportBytes, offsetLabel, type ExportFormat } from "./hexdata";

const CLIPBOARD = 1 << 20;

/** Everything the footer, the menu and the keys can do with bytes `low` to `high`. */
export function useSelectionActions({
  low,
  high,
  address,
  owner,
  read,
  flush,
}: {
  low: number;
  high: number;
  address: Address | null;
  owner?: FunctionInfo;
  /** The selected bytes with every change on screen applied. */
  read: () => Promise<Uint8Array>;
  /** Saves typed bytes first, so the steps to undo stay in order. */
  flush: () => Promise<void>;
}) {
  const set = useWorkspace((s) => s.set);
  const [busy, setBusy] = useState(false);
  const length = high - low + 1;
  const touched = (usePatches().data ?? []).filter(
    (run) =>
      Number(run.offset) <= high && Number(run.offset) + run.length > low,
  );

  async function use(action: (data: Uint8Array) => void) {
    setBusy(true);
    try {
      if (length > CLIPBOARD)
        throw new Error("Select up to 1 MiB for the clipboard.");
      action(await read());
    } catch (error) {
      notifyError(error);
    } finally {
      setBusy(false);
    }
  }
  async function write(edits: Edit[], label: string) {
    await flush();
    await patch(edits, label).catch(notifyError);
  }

  return {
    busy,
    write,
    restorable: touched.length > 0,
    copy: (format: ExportFormat, label: string) =>
      void use((data) => void copyText(exportBytes(data, format), label)),
    toCrypto: () =>
      void use((data) => set({ cryptoInput: toHex(data), view: "crypto" })),
    find: () =>
      void use((data) =>
        set({
          palette: true,
          searchPreset: { scope: "bytes", text: exportBytes(data, "hex") },
        }),
      ),
    signature: () => {
      if (!address) return;
      set({
        prompt: {
          kind: "signature",
          address,
          length: length > 1 ? length : undefined,
          name: owner?.name,
        },
      });
    },
    fill: (value: number) =>
      void write(
        [{ offset: low, bytes: new Uint8Array(length).fill(value) }],
        `fill at ${offsetLabel(low)}`,
      ),
    /** Only the selected part of a longer change goes back. */
    restore: () => {
      const parts = touched.map((run) => {
        const start = Number(run.offset);
        const from = Math.max(start, low),
          to = Math.min(start + run.length, high + 1);
        return {
          offset: offsetLabel(from) as Address,
          original: run.original.slice((from - start) * 2, (to - start) * 2),
        };
      });
      if (parts.length)
        void flush()
          .then(() => revert(parts))
          .catch(notifyError);
    },
  };
}
export type SelectionActions = ReturnType<typeof useSelectionActions>;

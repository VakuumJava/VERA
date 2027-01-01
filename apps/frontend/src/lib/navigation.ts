import { useWorkspace } from "./store";
import type { Address, BinaryInfo } from "./types";

export interface PendingFunction {
  binaryId: string;
  label: string;
  address: Address;
  base: Address | null;
}

export const indexing = (binary?: BinaryInfo) =>
  binary?.status === "importing" ||
  binary?.status === "analyzing" ||
  !!binary?.needs_preparation;

export const hasListings = (binary?: BinaryInfo) =>
  !indexing(binary) && (binary?.status === "ready" || !!binary?.preparation);

// LIEF lists symbols before a PIE's analysis base is known. Preserve the RVA,
// never match by symbol name, and never round a 64-bit address through Number.
export function rebaseAddress(
  address: Address,
  base: Address | null,
  target: Address,
): Address | null {
  if (!base || target === base) return address;
  const rva = BigInt(address) - BigInt(base);
  const value = rva + BigInt(target);
  if (rva < 0n || value >= 1n << 64n) return null;
  return `0x${value.toString(16)}`;
}

export function openFunction(
  binary: BinaryInfo | undefined,
  address: Address,
  label: string,
  base: Address | null = null,
) {
  const state = useWorkspace.getState();
  if (!binary || binary.id !== state.binaryId) return;
  if (indexing(binary)) {
    state.set({
      pendingFunction: { binaryId: binary.id, address, label, base },
      view: "workspace",
      mobilePane: "code",
      paneRequest: { pane: "decompiler" },
      functionAddress: null,
      address: null,
      selectedOp: null,
      inspection: null,
      slice: null,
    });
    return;
  }
  const meta = binary.metadata;
  const resolved = meta && rebaseAddress(address, base, meta.imagebase);
  if (!resolved) {
    state.set({
      pendingFunction: null,
      notice: "No mapped address for this symbol.",
    });
  } else if (hasListings(binary)) {
    state.navigate(resolved);
  } else {
    // Metadata can remain usable after a cancelled or unavailable decompiler.
    const section = meta.sections.find(
      (s) =>
        s.mapped &&
        BigInt(resolved) >= BigInt(s.address) &&
        BigInt(resolved) < BigInt(s.address) + BigInt(s.file_size),
    );
    state.set({
      pendingFunction: null,
      notice: section
        ? "Function analysis unavailable. Showing the file bytes."
        : "No indexed function or file bytes at this address.",
    });
    if (section) {
      state.set({ address: resolved, selectedOp: null, inspection: null });
      state.showPane("hex");
    }
  }
}

export function finishPendingFunction(binary?: BinaryInfo) {
  const pending = useWorkspace.getState().pendingFunction;
  if (!pending || !binary || pending.binaryId !== binary.id || indexing(binary))
    return;
  openFunction(binary, pending.address, pending.label, pending.base);
}

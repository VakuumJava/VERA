// HEX answers two single-key commands itself: E edits bytes and S signs the
// selection. The pane is loaded on demand, so it leaves its handler here.
export const hexKeys: {
  run: ((action: "patch" | "signature") => void) | null;
} = { run: null };

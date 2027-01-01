import {
  ArrowUpRight,
  AtSign,
  Copy,
  Fingerprint,
  FlaskConical,
  PaintBucket,
  PencilLine,
  Search,
  Undo2,
} from "lucide-react";
import { copyText } from "../lib/clipboard";
import { keyLabel } from "../lib/keymap";
import type { MenuEntry, MenuItem } from "../lib/menu";
import type { FunctionInfo } from "../lib/types";
import { offsetLabel } from "./hexdata";
import type { SelectionActions } from "./useSelectionActions";

/** What a right click on the selected bytes offers. */
export function hexMenu({
  offset,
  length,
  mapped,
  owner,
  editing,
  actions,
  startEditing,
  openOwner,
}: {
  offset: number;
  length: number;
  mapped: boolean;
  owner?: FunctionInfo;
  editing: boolean;
  actions: SelectionActions;
  startEditing: () => void;
  openOwner: () => void;
}): MenuEntry[] {
  const large = length > 65536;
  const edit: MenuItem = {
    label: "Edit bytes",
    icon: PencilLine,
    keys: keyLabel("patch"),
    run: startEditing,
  };
  const open = (fn: FunctionInfo): MenuItem => ({
    label: `Open ${fn.name}`,
    icon: ArrowUpRight,
    run: openOwner,
  });
  return [
    {
      label: "Copy hex",
      icon: Copy,
      keys: "Ctrl C",
      run: () => actions.copy("hex", "Hex bytes"),
    },
    {
      label: "Copy C array",
      icon: Copy,
      run: () => actions.copy("c", "C array"),
    },
    {
      label: "Copy text",
      icon: Copy,
      run: () => actions.copy("text", "ASCII text"),
    },
    "line",
    {
      label: "Byte signature…",
      icon: Fingerprint,
      keys: keyLabel("signature"),
      disabled: !mapped || length > 256,
      run: actions.signature,
    },
    {
      label: "Find these bytes",
      icon: Search,
      disabled: length > 64,
      run: actions.find,
    },
    {
      label: "Send to Crypto Lab",
      icon: FlaskConical,
      disabled: large,
      run: actions.toCrypto,
    },
    "line",
    ...(editing ? [] : [edit]),
    {
      label: "Fill with 00",
      icon: PaintBucket,
      disabled: large,
      run: () => actions.fill(0),
    },
    {
      label: "Fill with 90 (NOP on x86)",
      icon: PaintBucket,
      disabled: large,
      run: () => actions.fill(0x90),
    },
    {
      label: "Restore original bytes",
      icon: Undo2,
      disabled: !actions.restorable,
      run: actions.restore,
    },
    "line",
    ...(owner ? [open(owner)] : []),
    {
      label: "Copy offset",
      icon: AtSign,
      run: () => void copyText(offsetLabel(offset), "Offset"),
    },
  ];
}

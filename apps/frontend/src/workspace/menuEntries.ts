import {
  ArrowUpRight,
  AtSign,
  Binary,
  Bookmark,
  Braces,
  Copy,
  FileCode2,
  Fingerprint,
  Link2,
  MessageSquare,
  Network,
  PencilLine,
  Replace,
  Shapes,
  Workflow,
} from "lucide-react";
import type {
  Address,
  BinaryInfo,
  CodeToken,
  FunctionDetail,
  FunctionInfo,
  MarkColor,
} from "../lib/types";
import type { MenuEntry } from "../lib/menu";
import { annotate, useNotes } from "../edits/annotations";
import { copyText } from "../lib/clipboard";
import { inspectToken, useNames } from "../code/reader";
import { keyLabel } from "../lib/keymap";
import { notify } from "../lib/notice";
import { openFunction } from "../lib/navigation";
import {
  referenceTarget,
  renameTarget,
  tokenFunction,
  typeTarget,
} from "../code/selection";
import { useWorkspace } from "../lib/store";

export const fail = (error: Error) => notify(error.message);

export const setColor = (address: Address, color: MarkColor | null) =>
  void annotate(address, { color }).catch(fail);

export interface Context {
  binary?: BinaryInfo;
  fn?: FunctionDetail;
  functions?: FunctionInfo[];
  notes: ReturnType<typeof useNotes>;
}

export function find(references: Address) {
  useWorkspace.getState().set({
    palette: true,
    searchPreset: { scope: "references", text: references },
  });
}

export function functionEntries(
  { binary, notes }: Context,
  fn: FunctionInfo,
): MenuEntry[] {
  const state = useWorkspace.getState();
  const note = notes.get(fn.address);
  const show = (pane: "decompiler" | "cfg" | "calls" | "hex") => {
    openFunction(binary, fn.address, fn.name);
    if (pane !== "decompiler") useWorkspace.getState().showPane(pane);
  };
  const body: MenuEntry[] = fn.external
    ? []
    : [
        { label: "Open in C", icon: Braces, run: () => show("decompiler") },
        {
          label: "Open control flow",
          icon: Workflow,
          run: () => show("cfg"),
        },
        {
          label: "Callers and callees",
          icon: Network,
          run: () => show("calls"),
        },
      ];
  return [
    ...body,
    {
      label: "References",
      icon: Link2,
      keys: keyLabel("references"),
      run: () => find(fn.address),
    },
    "line",
    ...(fn.external
      ? []
      : [
          {
            label: "Rename…",
            icon: PencilLine,
            keys: keyLabel("rename"),
            run: () =>
              state.set({
                prompt: { kind: "rename", address: fn.address, name: fn.name },
              }),
          },
        ]),
    {
      label: "Function type…",
      icon: Shapes,
      keys: keyLabel("type"),
      run: () =>
        state.set({
          prompt: { kind: "type", address: fn.address, name: fn.name },
        }),
    },
    {
      label: note?.comment ? "Edit comment…" : "Comment…",
      icon: MessageSquare,
      keys: keyLabel("comment"),
      run: () =>
        state.set({ prompt: { kind: "comment", address: fn.address } }),
    },
    {
      label: note?.bookmark ? "Remove bookmark" : "Bookmark",
      icon: Bookmark,
      keys: keyLabel("bookmark"),
      run: () =>
        void annotate(fn.address, { bookmark: !note?.bookmark }).catch(fail),
    },
    {
      mark: fn.address,
      color: note?.color ?? null,
      choose: (color) => setColor(fn.address, color),
    },
    "line",
    ...(fn.external
      ? []
      : [
          {
            label: "Byte signature…",
            icon: Fingerprint,
            keys: keyLabel("signature"),
            run: () =>
              state.set({
                prompt: {
                  kind: "signature",
                  address: fn.address,
                  name: fn.name,
                },
              }),
          },
          { label: "Show bytes", icon: Binary, run: () => show("hex") },
        ]),
    {
      label: "Copy name",
      icon: Copy,
      run: () => void copyText(fn.name, "Name"),
    },
    {
      label: "Copy address",
      icon: AtSign,
      run: () => void copyText(fn.address, "Address"),
    },
  ];
}

export function codeEntries(
  context: Context,
  address: Address,
  token?: CodeToken,
  text?: string,
): MenuEntry[] {
  const { fn, functions, binary, notes } = context;
  if (!fn) return [];
  const state = useWorkspace.getState();
  // The menu acts on what is under the pointer, so that becomes the selection.
  const op = token?.operation_id
    ? token.operation_id
    : (fn.operations.find((o) => o.address === address)?.id ?? null);
  state.set({
    address,
    selectedOp: op,
    inspection: token?.symbol_id
      ? { token, valueId: token.value_id ?? undefined }
      : null,
  });
  const selection = {
    binaryId: state.binaryId ?? "",
    address,
    selectedOp: op,
    inspection: token?.symbol_id ? { token } : null,
  };
  const callee = token ? tokenFunction(fn, token) : undefined;
  const variable = token?.kind === "variable" && !!token.symbol_id;
  const code = fn.instructions.some((i) => i.address === address);
  const items: MenuEntry[] = [];
  if (callee && !callee.external)
    items.push({
      label: `Open ${functions?.find((f) => f.address === callee.address)?.name ?? callee.name}`,
      icon: ArrowUpRight,
      run: () => openFunction(binary, callee.address, callee.name),
    });
  if (variable)
    items.push({
      label: "Inspect value",
      icon: ArrowUpRight,
      run: () => inspectToken(fn, token!),
    });
  if (variable || callee)
    items.push(
      {
        label: "Rename…",
        icon: PencilLine,
        keys: keyLabel("rename"),
        disabled: callee?.external,
        run: () =>
          state.set({
            prompt: renameTarget(
              fn,
              selection,
              useNames.getState().names,
              functions,
            ),
          }),
      },
      {
        label:
          variable && "variable" in typeTarget(fn, selection)
            ? "Type…"
            : "Function type…",
        icon: Shapes,
        keys: keyLabel("type"),
        run: () => state.set({ prompt: typeTarget(fn, selection, functions) }),
      },
      "line",
    );
  items.push({
    label: "References",
    icon: Link2,
    keys: keyLabel("references"),
    run: () => find(referenceTarget(fn, selection)),
  });
  if (code)
    items.push(
      {
        label: "Show in C",
        icon: Braces,
        run: () => {
          state.set({ mode: "READ" });
          state.showPane("decompiler");
        },
      },
      {
        label: "Show assembly",
        icon: FileCode2,
        run: () => state.showPane("assembly"),
      },
      {
        label: "Show in control flow",
        icon: Workflow,
        run: () => state.showPane("cfg"),
      },
      {
        label: "Show bytes",
        icon: Binary,
        run: () => state.showPane("hex"),
      },
      "line",
      {
        label: notes.get(address)?.comment ? "Edit comment…" : "Comment…",
        icon: MessageSquare,
        keys: keyLabel("comment"),
        run: () => state.set({ prompt: { kind: "comment", address } }),
      },
      {
        label: "Change instruction…",
        icon: Replace,
        keys: keyLabel("patch"),
        run: () => state.set({ prompt: { kind: "patch", address } }),
      },
      {
        label: "Byte signature…",
        icon: Fingerprint,
        keys: keyLabel("signature"),
        run: () =>
          state.set({ prompt: { kind: "signature", address, name: fn.name } }),
      },
      "line",
      {
        label: "Copy address",
        icon: AtSign,
        run: () => void copyText(address, "Address"),
      },
    );
  if (text)
    items.push({
      label: "Copy line",
      icon: Copy,
      run: () => void copyText(text.trim(), "Line"),
    });
  return items;
}

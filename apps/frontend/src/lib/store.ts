import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { samplePreview } from "../values/values";
import type { SolverTransfer, SourceRange, AssemblyRange } from "./solver";
import type { Address, Slice, Pipeline, Inspection } from "./types";
import type { PendingFunction } from "./navigation";

export type Pane =
  | "overview"
  | "decompiler"
  | "assembly"
  | "pcode"
  | "cfg"
  | "hex"
  | "calls"
  | "data"
  | "space"
  | "inspector";
export type SpaceMode = "calls" | "relief" | "cloud";
export type Arrangement = "read" | "split" | "graph" | "bytes";
// One small editor at a time, opened by a key or a button.
export type Prompt =
  | { kind: "rename"; address: Address; name: string }
  | {
      kind: "variable";
      key: string;
      name: string;
      original: string;
      taken: string[];
    }
  | { kind: "comment"; address: Address }
  | { kind: "type"; address: Address; name: string; variable?: string }
  | { kind: "patch"; address: Address; name?: string }
  | { kind: "signature"; address: Address; length?: number; name?: string }
  | { kind: "shortcuts" };
export type SearchScope =
  | "all"
  | "code"
  | "pseudocode"
  | "strings"
  | "instruction"
  | "constant"
  | "references"
  | "bytes";
interface PanePosition {
  offset?: Address;
  line?: number;
  length?: number;
  rawSelection?: SourceRange;
  assemblySelection?: AssemblyRange;
}
export type View =
  | "workspace"
  | "pad"
  | "solver"
  | "projects"
  | "compare"
  | "crypto"
  | "engines"
  | "debugger"
  | "analysis"
  | "assistant";
interface CodePosition {
  callSite: Address | null;
  address: Address | null;
  selectedOp: string | null;
  inspection: Inspection | null;
  mode: "RAW" | "READ";
  line?: number;
}
interface WorkspaceState {
  projectId: string | null;
  binaryId: string | null;
  functionAddress: Address | null;
  pendingFunction: PendingFunction | null;
  address: Address | null;
  view: View;
  mode: "READ" | "RAW" | "C99" | "CLEAN" | "FOCUS";
  selectedOp: string | null;
  inspection: Inspection | null;
  preview: ReturnType<typeof samplePreview> | null;
  inspectorTab: "value" | "evidence" | "xref" | "notes";
  paneRequest: ({ pane: Pane } & PanePosition) | null;
  padRequest: string | null;
  solverRequest: SolverTransfer | null;
  searchPreset: { scope: SearchScope; text: string } | null;
  showPane: (pane: Pane, position?: PanePosition) => void;
  inspect: (
    inspection: Inspection,
    address?: Address | null,
    op?: string | null,
  ) => void;
  slice: Slice | null;
  sliceScope: "function" | "callees";
  sliceDepth: number;
  palette: boolean;
  notice: string | null;
  callSite: Address | null;
  history: Address[];
  positions: CodePosition[];
  historyIndex: number;
  cryptoInput: string;
  cryptoPipeline: Pipeline | null;
  space: { mode: SpaceMode; focus?: string | null };
  arrange: Arrangement | null;
  prompt: Prompt | null;
  compareWith: string | null;
  mobilePane: "code" | "explorer" | "inspector" | "logs";
  set: (value: Partial<WorkspaceState>) => void;
  selectBinary: (id: string) => void;
  navigate: (address: Address, position?: Partial<CodePosition>) => void;
  back: () => void;
  forward: () => void;
}
// History keeps small source locations, never copies a function or solver trace.
function capture(s: WorkspaceState): CodePosition {
  return {
    address: s.address,
    selectedOp: s.selectedOp,
    callSite: s.callSite,
    inspection: s.inspection
      ? { ...s.inspection, calculator: undefined }
      : null,
    mode: s.mode === "RAW" ? "RAW" : "READ",
    line: s.paneRequest?.line,
  };
}
function savePosition(s: WorkspaceState) {
  const positions = s.positions.slice();
  if (s.historyIndex >= 0 && s.history[s.historyIndex] === s.functionAddress)
    positions[s.historyIndex] = capture(s);
  return positions;
}
function atPosition(
  address: Address,
  point: CodePosition,
): Partial<WorkspaceState> {
  const { line, ...selection } = point;
  return {
    ...selection,
    functionAddress: address,
    pendingFunction: null,
    preview: null,
    inspectorTab: point.inspection ? "value" : "evidence",
    paneRequest: { pane: "decompiler", line },
    slice: null,
    view: "workspace",
    mobilePane: "code",
  };
}
function travel(s: WorkspaceState, i: number) {
  return {
    ...atPosition(s.history[i], s.positions[i]),
    positions: savePosition(s),
    historyIndex: i,
  };
}

export const useWorkspace = create<WorkspaceState>()(
  persist(
    (set, get) => ({
      projectId: null,
      binaryId: null,
      functionAddress: null,
      pendingFunction: null,
      address: null,
      view: "workspace",
      mode: "READ",
      inspection: null,
      preview: null,
      inspectorTab: "evidence",
      paneRequest: null,
      padRequest: null,
      solverRequest: null,
      searchPreset: null,
      showPane: (pane, position) =>
        set({
          pendingFunction: null,
          view: "workspace",
          mobilePane: pane === "inspector" ? "inspector" : "code",
          paneRequest: { pane, ...position },
        }),
      inspect: (inspection, address, op) =>
        set({
          pendingFunction: null,
          inspection,
          inspectorTab: "value",
          selectedOp: op ?? null,
          address: address ?? null,
          mobilePane: "inspector",
          paneRequest: { pane: "inspector" },
        }),
      selectedOp: null,
      slice: null,
      sliceScope: "callees",
      sliceDepth: 3,
      palette: false,
      notice: null,
      history: [],
      positions: [],
      callSite: null,
      historyIndex: -1,
      cryptoInput: "",
      cryptoPipeline: null,
      space: { mode: "calls" },
      arrange: null,
      prompt: null,
      compareWith: null,
      mobilePane: "code",
      set: (value) => {
        if (
          get().pendingFunction &&
          value.pendingFunction === undefined &&
          (value.address !== undefined ||
            value.functionAddress !== undefined ||
            value.binaryId !== undefined ||
            value.projectId !== undefined ||
            (value.view !== undefined && value.view !== "workspace"))
        )
          value = { ...value, pendingFunction: null };
        if (
          (value.functionAddress !== undefined &&
            value.functionAddress !== get().functionAddress) ||
          (value.binaryId !== undefined && value.binaryId !== get().binaryId)
        )
          value = { callSite: null, ...value, preview: null };
        if (value.palette === false) value = { ...value, searchPreset: null };
        if (
          (get().paneRequest?.line || get().paneRequest?.assemblySelection) &&
          (value.address !== undefined || value.selectedOp !== undefined) &&
          value.paneRequest === undefined
        ) {
          value = { ...value, paneRequest: null };
        }
        if (
          value.selectedOp !== undefined &&
          value.inspection === undefined &&
          value.selectedOp !== get().selectedOp
        ) {
          value = {
            inspection: null,
            ...(get().inspectorTab === "value"
              ? { inspectorTab: "evidence" as const }
              : {}),
            ...value,
          };
        }
        const changed =
          value.projectId !== undefined && value.projectId !== get().projectId;
        set(
          changed
            ? {
                binaryId: null,
                functionAddress: null,
                address: null,
                selectedOp: null,
                inspection: null,
                preview: null,
                inspectorTab: "evidence",
                paneRequest: null,
                mode: "READ",
                mobilePane: "code",
                slice: null,
                history: [],
                positions: [],
                callSite: null,
                historyIndex: -1,
                cryptoInput: "",
                cryptoPipeline: null,
                ...value,
              }
            : value,
        );
      },
      selectBinary: (id) =>
        set({
          binaryId: id,
          pendingFunction: null,
          functionAddress: null,
          address: null,
          selectedOp: null,
          inspection: null,
          preview: null,
          inspectorTab: "evidence",
          paneRequest: null,
          mode: "READ",
          mobilePane: "code",
          slice: null,
          history: [],
          positions: [],
          callSite: null,
          historyIndex: -1,
          prompt: null,
          space: { mode: get().space.mode },
          view: "workspace",
        }),
      navigate: (address, position) => {
        const s = get();
        const history = s.history.slice(0, s.historyIndex + 1);
        const positions = savePosition(s).slice(0, history.length);
        // A function restored from disk has no in-memory navigation history.
        if (
          !history.length &&
          s.functionAddress &&
          s.functionAddress !== address
        ) {
          history.push(s.functionAddress);
          positions.push(capture(s));
        }
        if (history.at(-1) !== address || position) history.push(address);
        const point: CodePosition = {
          callSite: null,
          address,
          selectedOp: null,
          inspection: null,
          mode: s.mode === "RAW" ? "RAW" : "READ",
          ...position,
        };
        positions[history.length - 1] = point;
        if (history.length > 150) {
          history.shift();
          positions.shift();
        }
        set({
          ...atPosition(address, point),
          history,
          positions,
          historyIndex: history.length - 1,
          preview: address === s.functionAddress ? s.preview : null,
        });
      },
      back: () => {
        const s = get();
        if (s.historyIndex > 0) set(travel(s, s.historyIndex - 1));
      },
      forward: () => {
        const s = get();
        if (s.historyIndex < s.history.length - 1)
          set(travel(s, s.historyIndex + 1));
      },
    }),
    {
      name: "vera-workspace-v1",
      partialize: (s) => ({
        projectId: s.projectId,
        binaryId: s.binaryId,
        functionAddress: s.functionAddress,
        address: s.address,
        sliceScope: s.sliceScope,
        sliceDepth: s.sliceDepth,
      }),
    },
  ),
);

import { useState } from "react";
import {
  ArrowUp,
  CornerDownRight,
  Pause,
  Play,
  Plus,
  Square,
  StepForward,
} from "lucide-react";
import { BusyButton } from "../ui/Common";
import { notify } from "../lib/notice";
import type { Action, DebugSession } from "./session";

/** The program arguments, or null when the text is not a list of strings. */
function parseArguments(text: string): string[] | null {
  try {
    const value: unknown = JSON.parse(text);
    const strings =
      Array.isArray(value) && value.every((item) => typeof item === "string");
    return strings ? value : null;
  } catch {
    return null;
  }
}

/** Running, stepping, attaching and breakpoints. */
export function Controls({
  session,
  consent,
}: {
  session: DebugSession;
  consent: boolean;
}) {
  const [args, setArgs] = useState("[]"),
    [pid, setPid] = useState(""),
    [location, setLocation] = useState("main"),
    [condition, setCondition] = useState(""),
    [hardware, setHardware] = useState(false);
  const { act, addBreakpoint, close } = session;
  const state = session.snapshot.data?.state ?? "";
  const running = state === "running";
  const paused = state === "stopped" && !act.isPending;
  const send = (action: Action) => act.mutate({ action, consent });
  const launch = () => {
    const list = parseArguments(args);
    if (list) act.mutate({ action: "launch", consent, arguments: list });
    else notify("Arguments must be a JSON array of strings");
  };

  return (
    <>
      <div className="debug-controls">
        <label>
          Arguments (JSON)
          <input
            aria-label="Program arguments"
            value={args}
            onChange={(e) => setArgs(e.target.value)}
          />
        </label>
        <BusyButton
          busy={act.isPending}
          disabled={!consent || !["loaded", "exited"].includes(state)}
          onClick={launch}
        >
          <Play size={14} /> Run
        </BusyButton>
        <button disabled={!paused} onClick={() => send("continue")}>
          <Play size={14} /> Continue
        </button>
        <button
          disabled={!running || act.isPending}
          onClick={() => send("pause")}
        >
          <Pause size={14} /> Pause
        </button>
        <button
          disabled={!paused}
          title="Step instruction"
          onClick={() => send("step_instruction")}
        >
          <StepForward size={14} /> Step
        </button>
        <button
          disabled={!paused}
          title="Step over instruction"
          onClick={() => send("next_instruction")}
        >
          <CornerDownRight size={14} /> Over
        </button>
        <button disabled={!paused} onClick={() => send("step_out")}>
          <ArrowUp size={14} /> Out
        </button>
        <BusyButton busy={close.isPending} onClick={() => close.mutate()}>
          <Square size={14} /> Close
        </BusyButton>
      </div>
      <div className="debug-controls">
        <label>
          Attach PID
          <input
            aria-label="Attach PID"
            type="number"
            min="2"
            value={pid}
            onChange={(e) => setPid(e.target.value)}
          />
        </label>
        <button
          disabled={!consent || !pid || state !== "loaded"}
          onClick={() =>
            act.mutate({ action: "attach", consent, pid: Number(pid) })
          }
        >
          Attach
        </button>
        <label>
          Breakpoint
          <input
            aria-label="Breakpoint location"
            value={location}
            onChange={(e) => setLocation(e.target.value)}
          />
        </label>
        <input
          aria-label="Breakpoint condition"
          placeholder="Condition (optional)"
          value={condition}
          onChange={(e) => setCondition(e.target.value)}
        />
        <label className="check-label">
          <input
            type="checkbox"
            checked={hardware}
            onChange={(e) => setHardware(e.target.checked)}
          />{" "}
          Hardware
        </label>
        <BusyButton
          busy={addBreakpoint.isPending}
          disabled={running}
          onClick={() =>
            addBreakpoint.mutate({ location, condition, hardware })
          }
        >
          <Plus size={14} /> Breakpoint
        </BusyButton>
      </div>
    </>
  );
}

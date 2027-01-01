import { useState, type ReactNode } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { BusyButton, ErrorState } from "../ui/Common";
import type { DebugSession, Snapshot } from "./session";

interface ViewProps {
  session: DebugSession;
  current?: Snapshot;
}

const Table = ({ head, rows }: { head: string[]; rows?: ReactNode[] }) => (
  <table>
    <thead>
      <tr>
        {head.map((title) => (
          <th key={title}>{title}</th>
        ))}
      </tr>
    </thead>
    <tbody>{rows}</tbody>
  </table>
);

const Registers = ({ current }: ViewProps) => (
  <Table
    head={["Register", "Value", "Change"]}
    rows={current?.registers.map((register) => (
      <tr
        key={register.name}
        className={register.changed ? "register-changed" : ""}
      >
        <td className="mono">{register.name}</td>
        <td className="mono">{register.value}</td>
        <td>{register.changed ? "Changed" : ""}</td>
      </tr>
    ))}
  />
);

const Stack = ({ current }: ViewProps) => (
  <Table
    head={["Frame", "Address", "Function"]}
    rows={current?.stack.map((item, i) => {
      const frame = item.frame ?? item;
      return (
        <tr key={i}>
          <td>{frame.level}</td>
          <td className="mono">{frame.addr}</td>
          <td>{frame.func}</td>
        </tr>
      );
    })}
  />
);

const Threads = ({ current }: ViewProps) => (
  <Table
    head={["Thread", "State", "Function"]}
    rows={current?.threads.map((thread) => (
      <tr key={thread.id}>
        <td>{thread.id}</td>
        <td>{thread.state}</td>
        <td>{thread.frame?.func}</td>
      </tr>
    ))}
  />
);

const Breakpoints = ({ session, current }: ViewProps) => (
  <Table
    head={["ID", "Address", "Function / condition", "Action"]}
    rows={current?.breakpoints.map((item, i) => {
      const { number, addr, func, cond } = item.bkpt ?? item;
      return (
        <tr key={i}>
          <td>{number}</td>
          <td className="mono">{addr}</td>
          <td>
            {func} {cond}
          </td>
          <td>
            <button
              aria-label={`Remove breakpoint ${number}`}
              onClick={() => void session.removeBreakpoint(number)}
            >
              <Trash2 size={14} />
            </button>
          </td>
        </tr>
      );
    })}
  />
);

/** GDB answers with one long hex string per block. Shown 16 bytes a line. */
const dump = (blocks: { begin: string; contents: string }[]) =>
  blocks
    .map(({ begin, contents }) =>
      [begin, ...(contents.match(/.{1,32}/g) ?? [])].join("\n"),
    )
    .join("\n");

function Memory({ session, current }: ViewProps) {
  const [address, setAddress] = useState("0x0");
  const read = useMutation({
    mutationFn: () =>
      api<{ memory: { begin: string; contents: string }[] }>(
        `/debug/sessions/${session.id}/memory?address=${encodeURIComponent(address)}&length=256`,
      ),
  });
  return (
    <>
      <form
        className="debug-controls"
        onSubmit={(e) => {
          e.preventDefault();
          read.mutate();
        }}
      >
        <input
          aria-label="Runtime memory address"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
        <BusyButton
          type="submit"
          busy={read.isPending}
          disabled={current?.state !== "stopped"}
        >
          Read 256 bytes
        </BusyButton>
      </form>
      {read.isError && <ErrorState error={read.error} />}
      <pre>
        {read.data
          ? dump(read.data.memory)
          : "Pause the program and choose a runtime virtual address."}
      </pre>
      <h3>Memory map</h3>
      <pre>{current?.memory_map.join("\n")}</pre>
    </>
  );
}

const Modules = ({ current }: ViewProps) => (
  <pre>{JSON.stringify(current?.modules, null, 2)}</pre>
);

const Output = ({ current }: ViewProps) => (
  <pre>{current?.output.join("") || "Debugger output will appear here."}</pre>
);

function Trace({ session, current }: ViewProps) {
  const [steps, setSteps] = useState(100);
  return (
    <>
      <div className="debug-controls">
        <label>
          Instruction budget
          <input
            aria-label="Trace step limit"
            type="number"
            min="1"
            max="1000"
            value={steps}
            onChange={(e) => setSteps(Number(e.target.value))}
          />
        </label>
        <BusyButton
          busy={session.trace.isPending || current?.tracing}
          disabled={current?.state !== "stopped"}
          onClick={() => session.trace.mutate(steps)}
        >
          Trace instructions
        </BusyButton>
        <span>{current?.trace_count || 0} steps recorded</span>
      </div>
      <TraceEvents sessionId={session.id} />
    </>
  );
}

function TraceEvents({ sessionId }: { sessionId: string }) {
  const [after, setAfter] = useState(0);
  const events = useQuery({
    queryKey: ["debug-events", sessionId, after],
    queryFn: () =>
      api<{ sequence: number; kind: string; payload: unknown }[]>(
        `/debug/sessions/${sessionId}/events?after=${after}&limit=100`,
      ),
    refetchInterval: 1500,
  }).data;
  return (
    <>
      <pre>
        {events
          ?.map((e) => `${e.sequence} ${e.kind} ${JSON.stringify(e.payload)}`)
          .join("\n")}
      </pre>
      <button disabled={!after} onClick={() => setAfter(0)}>
        First page
      </button>
      <button
        disabled={!events?.length}
        onClick={() => setAfter(events?.at(-1)?.sequence ?? 0)}
      >
        Next page
      </button>
    </>
  );
}

export const views = [
  { name: "Registers", View: Registers },
  { name: "Stack", View: Stack },
  { name: "Threads", View: Threads },
  { name: "Breakpoints", View: Breakpoints },
  { name: "Memory", View: Memory },
  { name: "Modules", View: Modules },
  { name: "Console", View: Output },
  { name: "Trace", View: Trace },
];

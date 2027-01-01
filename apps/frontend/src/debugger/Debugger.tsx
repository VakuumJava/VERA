import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Bug, Plus } from "lucide-react";
import { api } from "../lib/api";
import { useWorkspace } from "../lib/store";
import { BusyButton, Empty, ErrorState, Status } from "../ui/Common";
import { Controls } from "./Controls";
import { useSession, useSessions, type Session } from "./session";
import { views } from "./views";

/** Runs a program under GDB. Nothing starts before the reader agrees to it. */
export function Debugger() {
  const client = useQueryClient();
  const binaryId = useWorkspace((s) => s.binaryId);
  const [chosen, setChosen] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const sessions = useSessions().data ?? [];
  useEffect(() => {
    if (!chosen && sessions.length) setChosen(sessions[0].id);
  }, [sessions, chosen]);
  const load = useMutation({
    mutationFn: () =>
      api<Session>("/debug/sessions", {
        method: "POST",
        body: JSON.stringify({
          binary_id: binaryId,
          environment: "local",
          consent,
        }),
      }),
    onSuccess: (session) => {
      setChosen(session.id);
      void client.invalidateQueries({ queryKey: ["debug-sessions"] });
    },
  });
  const state = sessions.find((s) => s.id === chosen)?.state;

  return (
    <div className="debugger-page panel-fill">
      <div className="page-heading">
        <div>
          <span className="eyebrow">DYNAMIC ANALYSIS</span>
          <h1>
            <Bug size={23} /> Debugger
          </h1>
          <p>
            GDB/MI · explicit local execution · independent of static analysis
          </p>
        </div>
        <Status value={state || "disconnected"} />
      </div>
      <div className="debug-setup">
        <label>
          Environment
          <select aria-label="Debug environment">
            <option>Local host / current WSL distribution</option>
          </select>
        </label>
        <label className="check-label">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
          />{" "}
          I authorize running or attaching to the selected program in this
          environment.
        </label>
        <BusyButton
          busy={load.isPending}
          disabled={!consent || !binaryId}
          onClick={() => load.mutate()}
        >
          <Plus size={14} /> Load selected binary
        </BusyButton>
        {sessions.length > 0 && (
          <select
            aria-label="Debug session"
            value={chosen ?? ""}
            onChange={(e) => setChosen(e.target.value)}
          >
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.id.slice(0, 8)} · {s.state} · PID {s.pid || "—"}
              </option>
            ))}
          </select>
        )}
      </div>
      {load.isError && <ErrorState error={load.error} />}
      {chosen ? (
        <OpenSession
          key={chosen}
          id={chosen}
          consent={consent}
          closed={() => setChosen(null)}
        />
      ) : (
        <Empty title="No debug session">
          Load a binary, set a breakpoint, then choose Run. Importing or loading
          a binary never launches it.
        </Empty>
      )}
    </div>
  );
}

function OpenSession({
  id,
  consent,
  closed,
}: {
  id: string;
  consent: boolean;
  closed: () => void;
}) {
  const session = useSession(id, closed);
  const current = session.snapshot.data;
  const frame = current?.frame;
  const [tab, setTab] = useState(views[0].name);
  const { View } = views.find((view) => view.name === tab)!;
  const errors = [
    session.act.error,
    session.addBreakpoint.error,
    session.snapshot.error,
    session.close.error,
    session.trace.error,
  ].filter((error) => error !== null);

  return (
    <>
      <Controls session={session} consent={consent} />
      {errors.map((error, i) => (
        <ErrorState key={i} error={error} />
      ))}
      <div className="debug-stop">
        <strong>{frame?.func || "No stopped frame"}</strong>
        <code>{frame?.addr || "—"}</code>
        <span>PID {current?.pid || "—"}</span>
        {frame?.fullname && (
          <span>
            {frame.fullname}:{frame.line}
          </span>
        )}
      </div>
      <div
        className="inspector-tabs"
        role="tablist"
        aria-label="Debugger views"
      >
        {views.map(({ name }) => (
          <button
            role="tab"
            key={name}
            aria-selected={tab === name}
            onClick={() => setTab(name)}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="debug-content scroll-pane">
        <View session={session} current={current} />
      </div>
    </>
  );
}

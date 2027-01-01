import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { notifyError } from "../lib/notice";

interface Frame {
  addr?: string;
  func?: string;
  level?: string;
  fullname?: string;
  line?: string;
}
export interface Session {
  id: string;
  binary_id: string;
  state: string;
  frame: Frame | null;
  pid: string | null;
  tracing: boolean;
  trace_count: number;
}
interface Breakpoint {
  number?: string;
  addr?: string;
  func?: string;
  cond?: string;
}
/** GDB wraps some list items in a named tuple and leaves others bare. */
export interface Snapshot extends Session {
  registers: { name: string; value: string; changed: boolean }[];
  stack: (Frame & { frame?: Frame })[];
  threads: { id: string; state: string; frame?: Frame }[];
  breakpoints: (Breakpoint & { bkpt?: Breakpoint })[];
  output: string[];
  modules: unknown[];
  memory_map: string[];
}
export type Action =
  | "launch"
  | "attach"
  | "continue"
  | "pause"
  | "step_instruction"
  | "next_instruction"
  | "step_out";

const post = (path: string, body?: object) =>
  api(`/debug/sessions/${path}`, {
    method: "POST",
    body: JSON.stringify(body),
  });

export const useSessions = () =>
  useQuery({
    queryKey: ["debug-sessions"],
    queryFn: () => api<Session[]>("/debug/sessions"),
    refetchInterval: 1500,
  });

/** One GDB session: its latest state and everything that changes it. */
export function useSession(id: string, closed: () => void) {
  const client = useQueryClient();
  const snapshot = useQuery({
    queryKey: ["debug-snapshot", id],
    queryFn: () => api<Snapshot>(`/debug/sessions/${id}`),
    refetchInterval: 1200,
    retry: false,
  });
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ["debug-snapshot"] });
    void client.invalidateQueries({ queryKey: ["debug-sessions"] });
  };
  return {
    id,
    snapshot,
    act: useMutation({
      mutationFn: (request: {
        action: Action;
        consent: boolean;
        arguments?: string[];
        pid?: number;
      }) => post(`${id}/action`, { arguments: [], pid: null, ...request }),
      onSuccess: refresh,
    }),
    addBreakpoint: useMutation({
      mutationFn: (breakpoint: {
        location: string;
        condition: string;
        hardware: boolean;
      }) => post(`${id}/breakpoints`, breakpoint),
      onSuccess: refresh,
    }),
    removeBreakpoint: (number?: string) =>
      post(`${id}/breakpoints/${number}/remove`).then(refresh, notifyError),
    trace: useMutation({
      mutationFn: (steps: number) => post(`${id}/trace`, { steps }),
      onSuccess: refresh,
    }),
    close: useMutation({
      mutationFn: () => post(`${id}/close`),
      onSuccess: () => {
        client.setQueryData<Session[]>(["debug-sessions"], (existing) =>
          existing?.filter((session) => session.id !== id),
        );
        void client.cancelQueries({ queryKey: ["debug-snapshot", id] });
        client.removeQueries({ queryKey: ["debug-snapshot", id] });
        closed();
        refresh();
      },
    }),
  };
}
export type DebugSession = ReturnType<typeof useSession>;

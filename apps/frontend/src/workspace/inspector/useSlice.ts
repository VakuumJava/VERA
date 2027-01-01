import { useEffect, useRef } from "react";
import { useMutation } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { notify } from "../../lib/notice";
import { useWorkspace } from "../../lib/store";
import type { Slice } from "../../lib/types";

/** What a slice was asked for. An answer to anything else is dropped. */
const subject = () => {
  const { binaryId, functionAddress, selectedOp } = useWorkspace.getState();
  return { binaryId, functionAddress, selectedOp };
};

/** Follows the selected operation to what it uses, or to what uses it. */
export function useSlice() {
  const open = useWorkspace((s) => s.functionAddress);
  const request = useRef<AbortController | null>(null);
  // Another tab of the inspector may be open when the answer comes. Another
  // function may not.
  useEffect(
    () => () => {
      if (useWorkspace.getState().functionAddress !== open)
        request.current?.abort();
    },
    [open],
  );
  const slicing = useMutation({
    mutationFn: async (direction: "backward" | "forward") => {
      request.current?.abort();
      request.current = new AbortController();
      const asked = subject();
      const { sliceScope, sliceDepth } = useWorkspace.getState();
      const slice = await api<Slice>(
        `/binaries/${asked.binaryId}/functions/${asked.functionAddress}/slice`,
        {
          method: "POST",
          signal: request.current.signal,
          body: JSON.stringify({
            operation_id: asked.selectedOp,
            direction,
            scope: sliceScope,
            max_depth: sliceDepth,
          }),
        },
      );
      return { slice, asked };
    },
    onSuccess: ({ slice, asked }) => {
      if (JSON.stringify(asked) !== JSON.stringify(subject())) return;
      useWorkspace.setState({ slice, mode: "FOCUS", mobilePane: "code" });
      notify(
        `${slice.included} of ${slice.total} operations in the ${slice.direction} slice`,
      );
    },
  });
  const cancel = () => {
    request.current?.abort();
    notify("Slice cancelled");
  };
  return { ...slicing, cancel };
}

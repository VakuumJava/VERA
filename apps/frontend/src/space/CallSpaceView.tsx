import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { useWorkspace } from "../lib/store";
import { Empty, ErrorState, Loading } from "../ui/Common";
import { useCallModel, type CallModel } from "./callModel";
import { CallPanel } from "./CallPanel";
import { CallScene } from "./CallScene";
import { NoStage } from "./NoStage";
import { placeLabels } from "./placeLabels";
import { useClick, useStage } from "./useStage";

/** The program as layers: each one is one more call away from the entry. */
export function CallSpaceView() {
  const { graph, model, showApart } = useCallModel();
  if (graph.isPending) return <Loading>Reading calls…</Loading>;
  if (graph.isError)
    return <ErrorState error={graph.error} retry={() => graph.refetch()} />;
  if (!model?.space.nodes.length)
    return (
      <Empty title="No functions to place">
        IDA did not return a call graph for this file.
      </Empty>
    );
  return <Scene model={model} showApart={showApart} />;
}

const setFocus = (focus: string) =>
  useWorkspace.setState({ space: { mode: "calls", focus } });

/** The function to look at: one picked here, or the one open in the code. */
function useFocus({ space }: CallModel) {
  const picked = useWorkspace((s) => s.space.focus);
  const open = useWorkspace((s) => s.functionAddress);
  const previous = useRef(open);
  useEffect(() => {
    // Opening another function moves the camera there.
    if (previous.current === open) return;
    previous.current = open;
    useWorkspace.setState({ space: { mode: "calls" } });
  }, [open]);
  const wanted = picked ?? open;
  return wanted && space.index.has(wanted) ? wanted : null;
}

function Scene({
  model,
  showApart,
}: {
  model: CallModel;
  showApart: (show: boolean) => void;
}) {
  const { space, root } = model;
  const { host, stage, failed, retry } = useStage();
  const navigate = useWorkspace((s) => s.navigate);
  const focus = useFocus(model);
  const [hover, setHover] = useState<number | null>(null);
  const near = useMemo(
    () =>
      new Set<string>(
        focus ? [focus, ...model.callers(focus), ...model.callees(focus)] : [],
      ),
    [focus, model],
  );
  const nodeOf = (id?: string | null) =>
    space.nodes[space.index.get(id!) ?? -1];
  const shown = nodeOf(focus);

  const scene = useRef<CallScene | null>(null);
  useEffect(() => {
    if (!stage) return;
    const next = new CallScene(stage, model);
    scene.current = next;
    if (!focus) next.overview(0);
    return () => {
      scene.current = null;
      next.close();
    };
  }, [stage, model]);
  useEffect(
    () => scene.current?.paint({ focus, near, hover }),
    [stage, model, focus, near, hover],
  );
  useEffect(
    () => scene.current?.approach(shown, near.size),
    [stage, model, focus],
  );

  const labels = useRef<HTMLDivElement>(null);
  const named = useMemo(() => {
    const busiest = model.busiest.slice(0, 7).map((n) => n.id);
    const ids = focus ? near : new Set([...(root ? [root] : []), ...busiest]);
    const list = [...ids].slice(0, 16);
    const over = hover === null ? undefined : space.nodes[hover]?.id;
    return over && !list.includes(over) ? [...list, over] : list;
  }, [focus, near, root, model, hover]);
  useEffect(() => {
    if (!stage) return;
    stage.onFrame = () => {
      scene.current?.turnHalo();
      placeLabels(stage, labels.current?.children ?? [], nodeOf);
    };
    stage.draw();
    return () => {
      stage.onFrame = null;
    };
  }, [stage, named, space]);

  const under = (event: MouseEvent) => {
    const balls = scene.current?.balls;
    const hit = balls && stage?.pick(event, balls);
    return hit?.instanceId ?? null;
  };
  const click = useClick((event) => {
    const index = under(event);
    if (index !== null) setFocus(space.nodes[index].id);
  });
  return (
    <div className="space-body">
      <div
        className="space-stage"
        ref={host}
        {...click}
        onPointerMove={(e) => {
          if (e.pointerType === "mouse" && !e.buttons) setHover(under(e));
        }}
        onPointerLeave={() => setHover(null)}
        onDoubleClick={(e) => {
          const node = space.nodes[under(e) ?? -1];
          if (node && !node.fn.external) navigate(node.id);
        }}
        data-hot={hover !== null || undefined}
        role="img"
        aria-label={`Call graph in space. ${space.nodes.length} functions in ${space.layers} layers by call depth. The panel lists the same callers and callees.`}
      >
        {failed && <NoStage retry={retry} />}
        <div className="space-labels" ref={labels} aria-hidden="true">
          {named.map((id) => (
            <span
              key={id}
              data-id={id}
              data-focus={id === focus || undefined}
              data-entry={id === root || undefined}
            >
              {nodeOf(id)?.fn.name}
            </span>
          ))}
        </div>
      </div>
      <CallPanel
        model={model}
        shown={shown}
        setFocus={setFocus}
        setHover={setHover}
        showAll={() => {
          setFocus("");
          scene.current?.overview();
        }}
        showApart={showApart}
      />
    </div>
  );
}

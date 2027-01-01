import { useEffect, useRef } from "react";
import { ArrowRight } from "lucide-react";
import type { Translation } from "../lib/types";

/** The translated block. Selecting a line shows where its value came from. */
export function GeneratedC({
  translation,
  step,
  outputId,
  valueAt,
  select,
  setTarget,
}: {
  translation: Translation;
  step: string | null;
  outputId: string;
  valueAt: (id: string) => string | null | undefined;
  select: (id: string) => void;
  setTarget: (id: string | null) => void;
}) {
  const listing = useRef<HTMLDivElement>(null);
  const active = translation.listing.find((row) => row.value_id === step);
  const activeText = step ? translation.values[step]?.expression : undefined;
  const activeValue = step && valueAt(step);
  useEffect(() => {
    const area = listing.current;
    const line = area?.querySelector<HTMLElement>("button.active");
    if (!area || !line) return;
    const rect = line.getBoundingClientRect(),
      box = area.getBoundingClientRect();
    if (rect.top < box.top || rect.bottom > box.bottom)
      area.scrollTop += rect.top - box.top - (box.height - rect.height) / 2;
  }, [step]);
  return (
    <>
      <div
        className="pad-c scroll-pane"
        ref={listing}
        aria-label="Translated C"
      >
        <div>
          <span className="code-type">{translation.header.split(" ")[0]}</span>{" "}
          {translation.header.slice(translation.header.indexOf(" ") + 1)}
        </div>
        {translation.listing.map((row) => (
          <button
            type="button"
            key={row.value_id}
            className={step === row.value_id ? "active" : ""}
            aria-label={`Inspect ${row.name} from line ${row.line}`}
            onClick={() => select(row.value_id)}
            title={[
              `Line ${row.line}`,
              row.address,
              row.register,
              valueAt(row.value_id),
            ]
              .filter(Boolean)
              .join(" · ")}
          >
            <span>
              <span className="code-keyword">const </span>
              <span className="code-type">uint{translation.width}_t </span>
              <b>{row.name}</b> ={" "}
              {row.expression
                .split(/(0x[\da-f]+U(?:LL)?|\b\d+\b)/gi)
                .map((t, i) =>
                  i % 2 ? (
                    <span key={i} className="code-literal">
                      {t}
                    </span>
                  ) : (
                    t
                  ),
                )}
              ;
            </span>
            {valueAt(row.value_id) && (
              <small className="pad-line-value" title="Value at this step">
                {valueAt(row.value_id)}
              </small>
            )}
          </button>
        ))}
        <button
          className="pad-return"
          onClick={() => {
            select(translation.output.id);
            setTarget(null);
          }}
        >
          <span>
            <span className="code-keyword">return</span>{" "}
            {translation.output.text};
          </span>
        </button>
        <div>{"}"}</div>
      </div>
      <div className="pad-binding" aria-live="polite">
        {active ? (
          <>
            <code>
              {active.register} <ArrowRight size={12} /> {active.name}
            </code>
            {activeValue && <code className="pad-preview">{activeValue}</code>}
            <span title={activeText ?? undefined}>{activeText}</span>
            {active.value_id !== outputId && (
              <button
                className="text-link"
                onClick={() => setTarget(active.value_id)}
              >
                Use value
              </button>
            )}
          </>
        ) : (
          <span>
            {translation.returned ? "Return register" : "Last assignment"} ·
            Select a line to inspect it
          </span>
        )}
      </div>
    </>
  );
}

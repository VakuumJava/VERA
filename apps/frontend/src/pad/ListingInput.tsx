import { type RefObject, useLayoutEffect, useRef } from "react";
import { AssemblyLine } from "./AssemblyLine";

/** A plain text field with line numbers and colours drawn under it. */
export function ListingInput({
  area,
  source,
  tooLong,
  invalid,
  current,
  visible,
  change,
  choose,
}: {
  area: RefObject<HTMLTextAreaElement | null>;
  source: string;
  tooLong: boolean;
  invalid: boolean;
  current: number | null;
  visible: boolean;
  change: (source: string) => void;
  choose: (line: number) => void;
}) {
  const numbers = useRef<HTMLDivElement>(null);
  const syntax = useRef<HTMLDivElement>(null);
  const lines = source.split("\n", 257);
  const highlighted = !!source && !tooLong && lines.length <= 256;
  const align = () => {
    const { scrollTop = 0, scrollLeft = 0 } = area.current ?? {};
    if (numbers.current) numbers.current.scrollTop = scrollTop;
    if (syntax.current) {
      syntax.current.scrollTop = scrollTop;
      syntax.current.scrollLeft = scrollLeft;
    }
  };
  useLayoutEffect(align, [source, visible]);
  return (
    <div className={"pad-input" + (highlighted ? " highlighted" : "")}>
      <div className="pad-line-numbers" ref={numbers} aria-hidden="true">
        {lines.slice(0, 256).map((_, i) => (
          <span className={current === i + 1 ? "active" : ""} key={i}>
            {i + 1}
          </span>
        ))}
      </div>
      {highlighted && (
        <div className="pad-syntax" ref={syntax} aria-hidden="true">
          {lines.map((line, i) => (
            <div key={i} className={current === i + 1 ? "active" : ""}>
              <AssemblyLine text={line} />
            </div>
          ))}
        </div>
      )}
      <textarea
        value={source}
        ref={area}
        wrap="off"
        spellCheck={false}
        autoCorrect="off"
        autoComplete="off"
        autoCapitalize="off"
        aria-invalid={tooLong || invalid}
        placeholder="Paste Intel, AT&T or AArch64…"
        aria-label="Assembly source"
        onChange={(e) => change(e.target.value)}
        onScroll={align}
        onSelect={(e) => {
          const { value, selectionStart } = e.currentTarget;
          choose(value.slice(0, selectionStart).split("\n").length);
        }}
      />
    </div>
  );
}

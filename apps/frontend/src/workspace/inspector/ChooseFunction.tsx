import { ArrowUpRight, Braces, Search } from "lucide-react";
import { indexing, openFunction } from "../../lib/navigation";
import { useBinary, useFunctions } from "../../lib/queries";
import { useWorkspace } from "../../lib/store";
import { OwlScene } from "../../ui/OwlScene";

const entryNames = /^(?:_?main|_start|entry|WinMain|wmain)$/i;

/** Shown until a function is open: the likely entry points and the search. */
export function ChooseFunction() {
  const binary = useBinary().data;
  const functions = useFunctions().data ?? [];
  const entries = functions.filter(
    (f) => !f.external && entryNames.test(f.name),
  );
  return (
    <div className="choose-function scroll-pane">
      <OwlScene />
      <h3>Inspect a function</h3>
      <p>
        {indexing(binary)
          ? "Pick a function while indexing finishes. It will open when ready."
          : "Open a function, then click a variable to see its value and source."}
      </p>
      {entries.slice(0, 5).map((f) => (
        <button
          className="quick-function"
          key={f.address}
          onClick={() => {
            // Addresses from file symbols use the image base of the file.
            const base =
              f.source === "LIEF" ? binary?.metadata?.original_imagebase : null;
            openFunction(binary, f.address, f.name, base);
          }}
        >
          <Braces size={15} />
          <code>{f.name}</code>
          <ArrowUpRight size={14} />
        </button>
      ))}
      <button
        className="search-all"
        onClick={() => useWorkspace.setState({ palette: true })}
      >
        <Search size={15} />
        Find a function<kbd>Ctrl K</kbd>
      </button>
    </div>
  );
}

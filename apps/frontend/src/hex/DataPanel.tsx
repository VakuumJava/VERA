import { useState } from "react";
import { CornerDownRight } from "lucide-react";
import { copyText } from "../lib/clipboard";
import type { Address, BinaryMetadata } from "../lib/types";
import { readings, textAt } from "./hexdata";

/** Reads the bytes after the cursor as numbers, a pointer and a string. */
export function DataPanel({
  bytes,
  meta,
  follow,
}: {
  bytes: Uint8Array;
  meta: BinaryMetadata | null | undefined;
  follow: (address: Address) => void;
}) {
  const [little, setLittle] = useState(meta?.endianness !== "big");
  const values = readings(
    bytes,
    little,
    meta?.bits ?? 64,
    meta?.sections ?? [],
  );
  const text = textAt(bytes);
  return (
    <aside className="hex-data" aria-label="Data at the selected byte">
      <header>
        <h3>Data</h3>
        <div className="segmented" role="group" aria-label="Byte order">
          <button aria-pressed={little} onClick={() => setLittle(true)}>
            Little
          </button>
          <button aria-pressed={!little} onClick={() => setLittle(false)}>
            Big
          </button>
        </div>
      </header>
      <dl>
        {values.map((row) => (
          <div key={row.type}>
            <dt>{row.type}</dt>
            <dd>
              <button
                title={`Copy ${row.type}`}
                onClick={() =>
                  void copyText(row.value.split(" · ")[0], row.type)
                }
              >
                {row.value}
              </button>
              {row.target && (
                <button
                  className="hex-follow"
                  aria-label={`Follow pointer to ${row.target}`}
                  title="Follow this pointer"
                  onClick={() => follow(row.target!)}
                >
                  <CornerDownRight size={13} />
                </button>
              )}
            </dd>
          </div>
        ))}
      </dl>
      {text && (
        <p className="hex-string">
          <span>
            {text.terminated ? "C string" : "Printable run"}
            {text.clipped ? " · clipped" : ""}
          </span>
          <code>{text.value}</code>
        </p>
      )}
    </aside>
  );
}

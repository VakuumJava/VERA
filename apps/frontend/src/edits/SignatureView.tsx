import { useState } from "react";
import { Copy, Search } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import type { Address } from "../lib/types";
import { Asm } from "../code/Asm";
import { ErrorState, Loading } from "../ui/Common";
import { api } from "../lib/api";
import { copyText } from "../lib/clipboard";
import { useWorkspace } from "../lib/store";
import {
  type Signature,
  type SignatureFormat,
  formatSignature,
} from "./signature";
import { count } from "./PatchForm";

export const formats: { id: SignatureFormat; label: string }[] = [
  { id: "ida", label: "IDA" },
  { id: "yara", label: "YARA" },
  { id: "mask", label: "Code and mask" },
];

/** A byte pattern that finds this code again in another build. */
export function SignatureView({
  address,
  length,
  name,
}: {
  address: Address;
  length?: number;
  name?: string;
}) {
  const id = useWorkspace((s) => s.binaryId);
  const [format, setFormat] = useState<SignatureFormat>("ida");
  const query = useQuery({
    queryKey: ["signature", id, address, length],
    queryFn: ({ signal }) =>
      api<Signature>(`/binaries/${id}/pattern`, {
        method: "POST",
        signal,
        body: JSON.stringify({ address, length }),
      }),
    retry: false,
    staleTime: Infinity,
  });
  if (query.isPending)
    return (
      <div className="edit-form">
        <Loading>Searching the file for matches…</Loading>
      </div>
    );
  if (query.isError)
    return (
      <div className="edit-form">
        <ErrorState error={query.error} />
      </div>
    );
  const signature = query.data;
  const text = formatSignature(signature, format, name);
  const open = signature.mask.replaceAll("x", "").length;
  return (
    <div className="edit-form">
      <div className="signature-head">
        <strong data-unique={signature.matches === 1 || undefined}>
          {signature.matches === 1
            ? "Unique in this file"
            : `${signature.matches.toLocaleString()}${signature.capped ? " or more" : ""} matches in this file`}
        </strong>
        <span>
          {count(signature.length)}
          {open > 0 && ` · ${open} open`} · {signature.section}
        </span>
      </div>
      <ol className="signature-rows">
        {signature.items.map((item) => (
          <li key={item.address}>
            <code>
              {item.bytes.split(" ").map((byte, i) => (
                <span key={i} data-open={item.mask[i] === "?" || undefined}>
                  {byte}
                </span>
              ))}
            </code>
            {item.text && (
              <span className="mono">
                <Asm text={item.text} />
              </span>
            )}
          </li>
        ))}
      </ol>
      <div className="segmented" role="group" aria-label="Signature format">
        {formats.map((item) => (
          <button
            key={item.id}
            aria-pressed={format === item.id}
            onClick={() => setFormat(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <pre className="signature-text" tabIndex={0} aria-label="Signature text">
        {text}
      </pre>
      {signature.edited && (
        <p className="field-help">
          Made from the original bytes. Your patch changes some of them.
        </p>
      )}
      <div className="modal-actions">
        <button
          type="button"
          onClick={() =>
            useWorkspace.getState().set({
              prompt: null,
              palette: true,
              searchPreset: {
                scope: "bytes",
                text: formatSignature(signature, "ida"),
              },
            })
          }
        >
          <Search size={14} /> Find in file
        </button>
        <button
          type="button"
          className="primary"
          autoFocus
          onClick={() => void copyText(text, "Signature")}
        >
          <Copy size={14} /> Copy
        </button>
      </div>
    </div>
  );
}

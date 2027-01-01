import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";

/** A key stays hidden until the reader asks to see it. */
export function KeyField({
  value,
  onChange,
  placeholder = "Hex key · sent on line 2",
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const [reveal, show] = useState(false);
  return (
    <div className="solver-key-field">
      <label>
        <span>Key</span>
        <input
          aria-label="Known key in hex"
          type={reveal ? "text" : "password"}
          placeholder={placeholder}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          value={value}
          maxLength={512}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
      <button
        className="icon-button"
        title={reveal ? "Hide key" : "Reveal key"}
        aria-label={reveal ? "Hide key" : "Reveal key"}
        type="button"
        onClick={() => show(!reveal)}
      >
        {reveal ? <EyeOff size={15} /> : <Eye size={15} />}
      </button>
    </div>
  );
}

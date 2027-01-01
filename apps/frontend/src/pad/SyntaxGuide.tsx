import { X } from "lucide-react";

/** The instructions that the pad can turn into C. */
export function SyntaxGuide({ close }: { close: () => void }) {
  return (
    <div className="pad-guide">
      <button
        type="button"
        aria-label="Close syntax guide"
        className="icon-button"
        onClick={close}
      >
        <X size={14} />
      </button>
      <p>
        Use one destination width and up to 128 instructions. Registers read
        before assignment are inputs. With <code>ret</code> the output is the
        written return register. Otherwise the last assignment is the output.
      </p>
      <p>
        <strong>Intel and AT&amp;T</strong> · 8, 16, 32 or 64 bits
      </p>
      <code>
        mov movsx movsxd movzx lea add sub imul inc dec neg not xor or and shl
        sal shr sar rol ror
      </code>
      <p>
        AT&amp;T accepts size suffixes and puts the destination last, e.g.{" "}
        <code>addl $0x11, %eax</code>. For <code>lea</code> use a base, index,
        scale (1, 2, 4 or 8) and offset. A 32-bit result uses the low 32 bits of
        the address registers. No memory is read.
      </p>
      <p>
        <strong>AArch64</strong> · 32 or 64 bits
      </p>
      <code>mov sxtw uxtw add sub mul neg mvn eor orr and lsl lsr asr ror</code>
      <p>
        Extensions may read narrower input registers. Overlapping register reads
        and variable shifts are unsupported. Use constant counts below the
        width. Flags, memory, calls and branches require binary analysis.
      </p>
    </div>
  );
}

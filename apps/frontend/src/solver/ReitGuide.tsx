import { Modal } from "../ui/Common";

/** What REIT can invert, with one example of each kind. */
export function ReitGuide({ close }: { close: () => void }) {
  return (
    <Modal
      open
      title="REIT reference"
      description="Select a chain of assignments or an indexed comparison between byte arrays."
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <div className="reit-guide">
        <h3>Array checks in C</h3>
        <p>
          Paste a complete condition or a function with one such condition. REIT
          maps each index once on both sides. Decimal and hexadecimal indices
          can be mixed. Only the equalities joined by &amp;&amp; are checked.
        </p>
        <pre>{"if (x[0] == data[1] && x[1] == data[0])"}</pre>
        <p>
          Supply the bytes of the right array in hex, or read its named ELF
          object from the current project. From RAW, VERA checks the selected
          tokens against file-backed operands. File bytes can change at runtime.
          Click a cell to select its comparison. Swap changes the direction.
        </p>
        <h3>Unsigned words</h3>
        <p>
          Choose 8, 16, 32 or 64 bits. Each operation wraps to that width. Use
          decimal, 0x or 0b literals, named constants or matching unsigned C
          declarations.
        </p>
        <pre>
          {"x ^= 0x5a; x = rol(x, 3); x += 7;\ny = (x * 5) & 255; y = ~y;"}
        </pre>
        <p>
          Supports +, −, XOR, NOT, negation, odd multipliers, full-width masks
          and moduli, rol, ror and bswap. Ordinary shifts lose bits.
          Complementary shifts on the same word can form a rotation.
        </p>
        <p>
          When you send a selection from Solver, the tab supplies its language.
          Rust supports wrapping arithmetic and rotate methods. In Lua
          selections, use <code>~</code> for XOR. Plain fragments use{" "}
          <code>^</code>.
        </p>
        <h3>Byte sequences</h3>
        <p>
          Use <code>xor_bytes</code>, <code>add8</code>, <code>sub8</code>,{" "}
          <code>rol8</code>, <code>ror8</code>, <code>x[::-1]</code>,{" "}
          <code>b64encode</code> or <code>hexlify</code>. Enter the resulting
          bytes in hex.
        </p>
        <pre>
          {"x = xor_bytes(x, 0x5a)\nx = aes_gcm_encrypt(x, key)\nx = x[::-1]"}
        </pre>
        <p>
          Python byte expressions can use one unfiltered comprehension. Mask
          arithmetic results to a byte.
        </p>
        <pre>{"data = bytes(((b ^ 83) + 7) % 256 for b in data)"}</pre>
        <p>
          Use the name <code>key</code> with a known hex key. AES-GCM expects 12
          nonce bytes, ciphertext and a 16-byte tag, without AAD. AES keys have
          16, 24 or 32 bytes. The bundled example uses the public test bytes 00
          through 0f.
        </p>
        <h3>Assembly</h3>
        <p>
          One arithmetic register chain from the assembly pad. Intel, AT&amp;T
          and AArch64 are supported. Width comes from registers. Leave out
          initialization, memory, branches and calls.
        </p>
        <h3>What is verified</h3>
        <p>
          REIT processes this fragment as a fixed-width formula. It can replay a
          known output through the inverse and back. That check only covers the
          supplied example.
        </p>
      </div>
    </Modal>
  );
}

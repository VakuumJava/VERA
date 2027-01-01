# Byte transformation recovery

Open a buffer function, choose **Analysis Lab → Scan byte stores**, then inspect the recovered expression and instruction addresses. **Open byte pipeline in Crypto Lab** transfers the ordered operations; Crypto Lab can verify sample bytes and export the inverse in Python, C or Rust. Generated code is never executed by the application.

The scanner follows a STORE value backwards through translated Hex-Rays microcode SSA to a single byte LOAD. It can expand one direct helper with one recovered byte parameter, a single basic block, one byte return, and no memory effects or calls. It uses actual parameter slots and call targets, not names or regular expressions over C. Multiple stores receive independent results and explicit rejection reasons.

Supported value operations are constant XOR, ADD, SUB (including constant minus variable), bitwise NOT and two's complement, COPY/CAST, integer sign/zero extension, and truncation to the low byte. Wider intermediates retain their actual bitvector widths. Unknown keys, memory-dependent helpers, multiple variable inputs, phi/INDIRECT value chains, lossy operations and unsupported instructions are rejected. This is a deliberately bounded subset; rotations, tables and permutations remain available in the manual inverter but are not automatically recovered here.

## What the verification means

| Result | Contract |
|---|---|
| Observed mapping | The IDA worker contains a load-to-store value chain. It does not establish that this store executes. |
| Expression equivalence: proven | Z3 finds no byte input for which the recovered expression and proposed pipeline differ. Widths, signed extension, overflow and low-byte truncation are modeled. |
| Inverse: proven | The inverter independently verifies each inverse and a round trip over all 256 byte values. |
| Store in a CFG cycle | Graph reachability places the store's block in a cycle. This is not a reconstructed loop bound or iteration count. |
| Parameter ancestry | Pointer def-use traversal encounters these recovered parameters. It does not identify a proven buffer base, length, or matching input/output index. |

The symbolic input is **the byte observed by the LOAD**, not necessarily the initial contents of an input buffer. Aliases, other writes and external calls can change that byte. The application does not prove equal read/write indices, iteration independence, reachability, termination, loop bounds or whole-buffer equivalence. In optimized code, Hex-Rays can emit INDIRECT microcode operands; these stay unresolved. A user must review these conditions before treating a byte pipeline as an inverse of an entire buffer algorithm.

The expression proof trusts Hex-Rays lifting, recovered parameter bindings and the translated microcode operations. It is not an independent machine-code equivalence proof. The operation names follow P-code: LOAD and STORE operands, CALL and RETURN with their arguments, integer extension and SUBPIECE truncation.

## API and budgets

Authenticated `POST /api/binaries/{binary_id}/functions/{address}/recover-buffer` returns `candidates`, `rejected`, store counts, truncation and helper-load failures. Each candidate includes the formula, typed operations, original function/instruction/operation identifiers, source and destination pointers, observed controlling predicates, separate mapping/inverse verification, generated Python inverse and assumptions.

The API reuses persistent IDA sessions and function caches. At most eight bodies are loaded at depth one. Work runs in a cancellable compute child; disconnect cancels and awaits the analysis task. Existing child CPU/memory/time limits apply, with a total request deadline of 120 seconds. Per function: 5,000 operations, 500 CFG blocks, 32 examined stores; per value chain: 256 visits and 64 pipeline steps. Incomplete scans report their limits.

## What the tests cover

Real GCC `-O0` and `-O2` fixtures cover `transform_buffer` calling `transform_byte`, an inline XOR/ADD/constant-minus-byte loop with overflow, a lossy AND loop and a variable-key loop. Tests compare all 256 recovered outputs with the fixture's specification and run the generated inverse in the controlled test process. Unit cases cover signed/widened arithmetic, rejected high-byte truncation, unknown leaves, side-effecting helpers, cyclic SSA, immutable original IR and store budgets. API tests verify cancellation cleanup.

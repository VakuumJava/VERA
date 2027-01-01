# Slicing across calls

In the Inspector, open **Evidence**, choose an operation (calls include the name of the function), set **Analysis scope → Include called functions**, then run **Backward** or **Forward**. The existing **Current function only** mode remains available. Scope and call depth survive switching panels and restarting the workspace.

FOCUS groups the result by call site. Small function bodies open immediately; larger groups can be expanded with the keyboard or pointer. Each group preserves its function entry, original instruction addresses and caller location. Selecting an instruction in another function opens its original pseudocode. Synthetic parameter bindings are labeled `binding`, never presented as machine instructions. Data Flow uses the same result: argument/return edges are blue, possible memory dependencies are dashed amber. Graph rendering is capped at 500 data nodes and 1,500 edges; the complete bounded slice remains in FOCUS.

## Analysis contract

The engine uses translated Hex-Rays microcode operations and recovered lvar slots; it does not parse C text. Direct call targets are resolved through IDA's function manager and call references. Function details are lazily loaded through the existing persistent IDA worker and content cache.

Each call site has its own SSA namespace. Argument producers connect to formal parameter nodes, and callee returns/effects connect back to the caller. Two calls to the same function therefore do not merge their scalar inputs. An expanded callee's unused scalar argument does not automatically influence its return. Only a closed, acyclic, scalar-only body with classified inputs is omitted from the possible-memory relation; this is not a general purity or termination proof.

Stores, memory reads and unclassified calls retain conservative alias edges, including incoming effects from ancestor callers. External, indirect, recursive, missing-body, prototype-mismatch and budget-limited calls are explicit boundaries. Their argument and possible memory dependencies remain. There is no trusted libc model based solely on an imported symbol's name.

This is an order-insensitive **may-depend analysis**, not equivalence verification or permission to remove code. It can include an operation after the selected sink, such as `fclose`, because unresolved memory effects are deliberately over-approximated. It does not expand callers of the selected root function or prove disjoint buffers, whole-program relevance, exception behavior, termination or asynchronous effects.

Defaults: 3 call levels and 12 unique bodies. Maximums: 4 levels, 16 unique bodies, 32 call-site contexts, 20,000 nodes, 100,000 dependency edges, 5,000 operations / 500 blocks per function. The HTTP task has a 120-second deadline; graph computation runs in a cancellable child with the existing 40-second wall / 35-second CPU budget. **Cancel analysis**, navigation, or a disconnected client cancels and awaits the pending task. Unexpanded budget boundaries remain visible; oversized graphs fail explicitly.

## Verified example

For the repository's compiled `transform.c`, selecting `CALL fwrite` in `write_result` discovers:

`write_result → transform_buffer → transform_byte → XOR 0x53 → ADD 0x11`

The observed `-O0` run selected 53 of 62 nodes across three contexts. Both `-O0` and `-O2` integration tests recover the helper's XOR and parameter/return links with actual IDA Pro / Hex-Rays. `decoy_stdout` is outside this root's callee expansion; that does **not** prove it has no caller-side or global influence. External I/O remains unresolved.

Tests also cover separate call sites, an unused argument, recursion, unresolved callees, prototype disagreement, ancestor memory effects, loading budgets and cancellation cleanup.

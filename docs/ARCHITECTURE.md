# Architecture

VERA is three programs in one repository.

```text
apps/desktop        The window (Tauri, Rust). Starts the service and stops it with the window.
   │  loads
apps/frontend       The interface (React, TypeScript).
   │  HTTP and one WebSocket on 127.0.0.1
services/analysis   The analysis service (Python, FastAPI, SQLite).
   │  starts child processes
   ├─ IDA worker    one per open file, at most two at a time
   ├─ calculator    a warm process for small Z3 and REIT requests
   ├─ analysis jobs slices, emulation, symbolic paths, comparison
   ├─ GDB           only after the user allows it
   └─ sandbox       programs written in Solver
```

Four ideas hold it together:

1. **The imported file never changes.** It is stored under its SHA-256. Names, types and patches are kept next to it, per project.
2. **The service only coordinates.** Anything slow or risky happens in a child process with limits, and closing the page cancels it.
3. **Every fact keeps its address.** A value, a slice or a recovered expression can always be followed back to an instruction.
4. **Unknown is a valid answer.** When the analysis cannot decide, it returns the reason, and the interface shows it.

## Where things are

### `services/analysis/vera`

| Path | What it does |
|---|---|
| `app.py`, `runtime.py` | Creates the application and its long-lived parts |
| `api/` | HTTP routes, one file per area. They check the request and call the rest |
| `store/` | SQLite, imported files, cached listings, portable projects |
| `importing.py`, `jobs.py`, `events.py` | From upload to finished listings, with progress for every window |
| `listings.py` | A function as the reader sees it: IDA's result plus the project's names and types |
| `engines/` | Child processes: IDA, the calculator, headers and signatures, engine discovery |
| `engines/ida/` | The only code that imports IDA. It runs in its own process |
| `analysis/` | Values, slices, recovery, deobfuscation, triage, comparison, emulation |
| `reit/` | Inverse of a selected fragment and the byte map of a comparison |
| `editing/` | Patches, assembling, byte signatures, the report |
| `solver/`, `kit/` | The sandbox for user programs and the small helper libraries it offers |
| `debugger/` | GDB over its machine interface |
| `assistant/` | The optional chat about one function |

### `apps/frontend/src`

| Path | What it does |
|---|---|
| `app/` | Title bar, navigation, command palette, import, shortcuts, the opening flight |
| `workspace/` | The dockable workspace, Explorer, Inspector, context menu |
| `code/`, `hex/`, `graph/`, `space/` | Code and assembly, bytes, 2D graphs, 3D views |
| `values/`, `edits/`, `compare/` | The value inspector, patches and types, comparison |
| `solver/`, `pad/`, `crypto/`, `analysis/`, `debugger/` | One folder per tool |
| `projects/`, `engines/`, `assistant/` | The remaining pages |
| `lib/` | API client, queries, stores, addresses, shortcuts |
| `ui/`, `styles/` | Shared elements and hand-written CSS |

### The rest

`apps/desktop/src` has three files: the window, the service it owns and files dropped on Linux. `scripts` builds and packages. `packaging` holds the Windows and NixOS recipes. `tests` holds the backend tests, `tests/integration` the ones that need real engines, `tests/e2e` the browser scenarios.

## From a file to code

1. The upload is written once, under its hash. The name never becomes a path.
2. LIEF reads headers, sections, imports and strings in a limited process.
3. An IDA worker opens a private database for that hash, waits for the automatic analysis and decompiles every internal function.
4. Each function is saved as soon as it is ready: C, assembly, operations, blocks and references. Cancelling keeps what is done, and **Retry** continues from there.
5. A final report records failures and file sizes. The next import of the same bytes needs no IDA at all.

A function that gives no result for 180 seconds is reported and skipped, up to six per pass.

## Operations and values

IDA's microcode is translated into a small vocabulary in the style of P-code, with one version for each assignment. Values, slices, recovery and deobfuscation all read these operations. None of them parses C text.

The worker also ties every word of the C listing to the operation and instruction it shows, which is what makes a click on a variable meaningful. Coordinates are UTF-16 columns, because that is what the editor uses.

`analysis/value_flow.py` folds what is certain. A merge, a memory read or a call stops the folding and becomes the stated reason. A caller's argument is linked only when the call is direct and its signature matches.

`analysis/scalar_solver.py` answers "which input gives this result". Every solution from Z3 is checked again with plain integer arithmetic before it is shown.

The exact contracts are in [slicing](SMART_SLICING.md), [byte recovery](BUFFER_RECOVERY.md) and [Crypto Lab](CRYPTO_WORKFLOW.md).

## Changes made by the reader

Notes and colours are rows, while patches, types and names are one document per file and kind. None of them touch the shared listing.

- A **patch** is a run of offset, old bytes and new bytes. A patched copy is assembled on request.
- A **type** is applied to the IDA database for one request and removed afterwards. If the original state cannot be restored, the worker is thrown away.
- An **instruction** typed by hand is assembled by Keystone and decoded again by Capstone before anyone sees it.
- **Undo** lives in the interface. A step stores both directions and goes through the same routes as the change itself.

## Solver and REIT

**Run** sends the text of one program to the service. It is compiled and run in a Bubblewrap sandbox without network, with a read-only working directory, a system call filter and limits on time, memory and output. If the sandbox is not available, there is no fallback: the button explains why.

REIT never runs the selected fragment. It parses a closed subset of the language, inverts each step, writes a Python program from fixed templates and replays the user's example through the original steps.

## The interface

- **State.** TanStack Query holds everything that came from the service. A small Zustand store holds what the user selected.
- **Long lists** draw only the visible rows. Finding and copying still use the whole function.
- **Graphs** are laid out by ELK in a web worker, and the previous picture stays until the next one is ready.
- **3D** is a separate chunk. A frame is drawn only when something changes, and each scene has a panel with the same facts as text.
- **Motion** respects the switch in the display settings and the system preference for less of it.

## Safety

- The service listens on 127.0.0.1 and requires a random token created for each session. Known origins only.
- The desktop window gets the token through one Rust command. In development the Vite proxy adds it, so it never reaches the page.
- Closing the window stops the service. On Linux the kernel also ends it if the window crashes.
- A path never comes from the interface. The service finds files by project and hash.

What this does not protect from is written in [SECURITY.md](../SECURITY.md).

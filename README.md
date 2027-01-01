<p align="center">
  <img src="apps/frontend/public/logo.webp" alt="VERA" width="520">
</p>

<p align="center">
  A local reverse engineering workbench that shows where every value comes from.
</p>

<p align="center">
  <a href="LICENSE">MIT license</a> ·
  <a href="README.ru.md">Русский</a> ·
  Made by Vakuum ·
  Support - @vakuum_code
</p>

![The workspace: functions on the left, code in the middle, the selected value on the right](docs/screenshots/workspace.webp)

VERA opens ELF and PE files, decompiles them with your own copy of IDA Pro and puts the result next to tools that answer the usual questions: what is in this variable, who passed it, what does this loop do to the buffer, and what input gives that output.

Everything runs on your computer. An imported file is never executed by the analysis.

## What it does

| | |
|---|---|
| **Read** | Decompiled C with linked variables, original pseudocode, assembly and P-code. Rename, comment, colour and set types without touching the original database. |
| **Trace a value** | Click a variable to see its definition, operands and uses. For a parameter, step through the calls that pass it. |
| **Solve** | Calculate a function's result, or find an input that gives the result you want. Export the formula as C99 or a Python and Z3 script. |
| **Invert** | REIT turns a chain of byte operations into its inverse and checks it on your example. Crypto Lab proves the inverse of a pipeline step by step. |
| **Patch** | Edit bytes, pick a ready-made change or type an instruction. Save a patched copy or compare it with the original, function by function. |
| **See the structure** | Control flow, call graph, data dependencies, an entropy relief of the file and a call map in 3D. |
| **Script** | Write and run Python, C, C++, Rust, JavaScript, Java or Lua in a sandbox next to the listing. |
| **Debug** | Start or attach with GDB, only after you allow it. |

<table>
  <tr>
    <td><img src="docs/screenshots/control-flow.webp" alt="Control flow graph with a loop and two branches"></td>
    <td><img src="docs/screenshots/call-sites.webp" alt="The value passed by one call, with the caller below"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/patch-assembly.webp" alt="A changed instruction next to the original"></td>
    <td><img src="docs/screenshots/reit.webp" alt="Inverse steps for a selected fragment"></td>
  </tr>
</table>

## What you need

- **Linux x86-64.** This is the system VERA is developed and tested on.
- **Windows 11 x64** works too, with two limits: Solver opens and saves code but cannot run it, and decompilation with IDA has not been tested there yet. There is also a recipe for [NixOS](packaging/nixos/README.md), which has not been run since the move to IDA Pro.
- **IDA Pro 9.5 with Hex-Rays and idalib** for decompiled code, assembly and graphs. VERA does not include IDA. Point `IDA_INSTALL_DIR` at your licensed copy.
- Optional: GDB for the debugger, [Detect It Easy](https://github.com/horsicq/DIE-engine) for packer signatures, Bubblewrap and the compilers you want to use in Solver.

Without IDA you still get headers, strings, the byte view and byte search, the assembly pad, REIT, Crypto Lab and Solver.

## Download

The [latest release](https://github.com/VakuumJava/VERA/releases/latest) has builds for Linux and Windows.

Windows 11 x64: unpack `VERA-Windows-x64.zip` and run `VERA.exe`. There is no installer. The build is not signed, so SmartScreen may ask you to confirm the first start.

Debian and Ubuntu, x86-64:

```sh
sudo apt install ./VERA_0.1.0_amd64.deb
IDA_INSTALL_DIR=/path/to/ida-pro-9.5 vera-desktop
```

## Build and run

You need Node.js 22.12 or newer, [uv](https://docs.astral.sh/uv/), Rust and the [Tauri system packages](https://v2.tauri.app/start/prerequisites/).

```sh
git clone https://github.com/VakuumJava/VERA.git
cd VERA
npm ci
uv sync --python 3.13
npm run desktop:build
```

The program appears at `apps/desktop/target/release/vera-desktop`, and an installable package at `apps/desktop/target/release/bundle/deb`.

To try the interface without building the desktop app:

```sh
npm run dev        # http://127.0.0.1:5173
npm run fixtures   # sample programs in tests/fixtures/bin
```

Import `tests/fixtures/bin/transform-O0`, open `transform_byte` and click `x`.

## Good to know

- Projects are stored in `~/VERA`, or in the folder named by `VERA_DATA_DIR`.
- Patches, names and types belong to a project. The imported file and IDA's own database stay as they were.
- VERA separates what it proved from what it guesses. A result that needs more than the analysis can see says so instead of showing a number.
- The optional assistant is off until you connect it to a server of your choice. It sends the one function you ask about, and only after you agree.
- The sandbox in Solver limits your own scripts. It is not a place to run malware.

The current limits are listed in [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md).

## Documentation

- [Architecture](docs/ARCHITECTURE.md): how the parts fit together and where to find them
- [Engines](docs/ENGINES.md): tested versions, limits and Solver toolchains
- [Slicing](docs/SMART_SLICING.md), [byte recovery](docs/BUFFER_RECOVERY.md), [Crypto Lab](docs/CRYPTO_WORKFLOW.md): what exactly is checked
- [Workspace guide](docs/WORKBENCH_RU.md) and [Solver guide](docs/SOLVER_RU.md), in Russian

## Contributing

Bug reports and pull requests are welcome. [CONTRIBUTING.md](CONTRIBUTING.md) explains how to run the checks. Please report security problems [privately](SECURITY.md).

## License

VERA is released under the [MIT license](LICENSE). It uses libraries with their own terms, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Three of them, Keystone, Unicorn and PyVEX, contain GPLv2 code: keep that in mind if you distribute built packages.

Made by Vakuum. Support - @vakuum_code

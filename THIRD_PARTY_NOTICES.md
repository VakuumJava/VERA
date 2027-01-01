# Third-party notices

VERA's own code is released under the [MIT license](LICENSE). The software below belongs to its authors and keeps its own terms.

A full list of npm, Python and Cargo packages is in [docs/dependency-licenses.json](docs/dependency-licenses.json), with the license texts found in them in [docs/dependency-license-texts.txt](docs/dependency-license-texts.txt). Both files come from `uv run python scripts/license_inventory.py`. They are an inventory, not legal advice.

## If you distribute built packages

The source code in this repository contains none of the libraries below. A built package does. **Keystone, Unicorn and the VEX library inside PyVEX are licensed under GPLv2**, so a package that includes them has to meet the terms of that license, including access to the corresponding source code. Their sources are attached to every [release](https://github.com/VakuumJava/VERA/releases) next to the package. ELK.js is under EPL-2.0 and asks for its source to stay available too.

## Included in built packages

| Component | License |
|---|---|
| [Keystone](https://github.com/keystone-engine/keystone) | GPLv2, or a commercial license from its authors |
| [Unicorn](https://github.com/unicorn-engine/unicorn) | GPLv2, with parts derived from QEMU |
| [Capstone](https://github.com/capstone-engine/capstone) | BSD |
| [LIEF](https://github.com/lief-project/LIEF) | Apache-2.0 |
| [Z3](https://github.com/Z3Prover/z3) | MIT |
| [PyVEX](https://github.com/angr/pyvex) | BSD-2-Clause, with the VEX library from Valgrind under GPLv2 |
| [angr](https://github.com/angr/angr), Claripy, CLE | BSD-2-Clause, with components listed in the register |
| [PyCryptodome](https://github.com/Legrandin/pycryptodome) | BSD-2-Clause, Unlicense and MIT parts |
| [FastAPI](https://github.com/fastapi/fastapi), Uvicorn, Pydantic, HTTPX | MIT and BSD |
| [PyInstaller](https://github.com/pyinstaller/pyinstaller) bootloader | GPL with an exception for packaged programs |
| [Tauri](https://github.com/tauri-apps/tauri) | MIT or Apache-2.0 |
| [React](https://github.com/facebook/react), Zustand, TanStack Query and Virtual, Radix UI, React Flow | MIT |
| [Monaco Editor](https://github.com/microsoft/monaco-editor), [three.js](https://github.com/mrdoob/three.js) | MIT |
| [ELK.js](https://github.com/kieler/elkjs) | EPL-2.0 |
| [Lucide](https://github.com/lucide-icons/lucide), [FlexLayout](https://github.com/caplin/FlexLayout) | ISC |
| [Inter](https://github.com/rsms/inter), [JetBrains Mono](https://github.com/JetBrains/JetBrainsMono) | SIL Open Font License 1.1, texts next to the font files |
| CPython and the WebView2 loader, in the Windows package only | PSF License, Microsoft license in the package |

## Used when installed by you

| Component | License |
|---|---|
| IDA Pro and Hex-Rays | Proprietary. Not included in VERA. You need your own license |
| [GDB](https://sourceware.org/gdb/) | GPLv3 |
| [Detect It Easy](https://github.com/horsicq/DIE-engine) | MIT |
| [Bubblewrap](https://github.com/containers/bubblewrap), libseccomp and the compilers for Solver | See your distribution |

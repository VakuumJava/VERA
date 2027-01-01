<p align="center">
  <img src="docs/media/banner.webp" alt="VERA. See where every value comes from." width="100%">
</p>

<p align="center">
  <a href="https://github.com/VakuumJava/VERA/releases/latest"><img src="https://img.shields.io/github/v/release/VakuumJava/VERA?style=flat-square&labelColor=171c25&color=ec2649&label=release" alt="release"></a>
  <a href="https://github.com/VakuumJava/VERA/actions/workflows/checks.yml"><img src="https://img.shields.io/github/actions/workflow/status/VakuumJava/VERA/checks.yml?branch=main&style=flat-square&labelColor=171c25&label=checks" alt="checks"></a>
  <img src="https://img.shields.io/badge/runs%20on-Linux%20%7C%20Windows%2011-303946?style=flat-square&labelColor=171c25" alt="Linux, Windows 11">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-303946?style=flat-square&labelColor=171c25" alt="MIT"></a>
</p>

<p align="center">
  <a href="#download"><b>Download</b></a> ·
  <a href="#try-it-in-a-minute">Try it in a minute</a> ·
  <a href="#no-ida-start-here">No IDA?</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="README.ru.md">Русский</a>
</p>

VERA opens ELF and PE files, decompiles them with your own copy of IDA Pro and answers the questions you ask while reading: what is in this variable, who passed it, what does this loop do to the buffer, and **which input gives that output**.

Everything runs on your computer. The analysis never executes the file you import.

![VERA finds the input a check expects, solves a return value and turns the call map of gzip](docs/media/demo.webp)

## Click a variable, see the number

The Inspector shows where a value is defined, what it is made of and where it goes. For a parameter it also finds the calls that pass it. Step through them, and the number appears right in the code.

![The parameter a1 of scale is 61 in the second call. The caller is open below the function.](docs/media/values.webp)

## Know the output, get the input

Select the lines that change a byte or a word. REIT builds the inverse, runs your example through the original again and tells you whether it matched. The result is a short Python script you can keep.

```c
x ^= 0x5a;
x = rol(x, 3);
x = (x + 0x17) & 0xff;   // gave 0xef, so x was 0x41
```

![REIT turns 0xef back into 0x41 and lists the steps it undid](docs/media/reit.webp)

## Change one jump, see what it did to the program

Edit bytes, pick a ready change such as "always jump", or type the instruction yourself. Save a patched copy and compare it with the original, function by function. The file you imported stays as it was.

![After the patch the loop has lost its condition, and the function no longer returns](docs/media/compare.webp)

## Look at the whole file

Control flow with the taken and not taken sides, a call graph, data dependencies and three views in 3D. This is gzip: every column is a piece of the file, its height is entropy, and the mint ones are mostly text.

![Entropy relief of gzip](docs/media/relief.webp)

## And the rest of the desk

| | |
|---|---|
| **Read** | Linked C, original pseudocode, assembly and P-code side by side. Names, comments, colours and types never touch the IDA database. |
| **Clean up** | Find conditions that are always true or always false, drop the blocks they hide and simplify mixed arithmetic. Every such step is proved first. |
| **Crypto Lab** | Build a chain of byte operations and get its inverse, with every step checked. |
| **Assembly pad** | Paste Intel, AT&T or ARM64 arithmetic and get readable C with the value after every line. |
| **Solver** | Write and run Python, C, C++, Rust, JavaScript, Java or Lua next to the listing, inside a sandbox. |
| **Debug** | Start or attach with GDB, only after you allow it. |

When VERA cannot know something, it says so. It does not show a guess as a fact.

## No IDA? Start here

You can do a lot before you own a licence:

- headers, strings, the byte view and byte search for any ELF or PE file
- the assembly pad, with no file at all
- REIT, Crypto Lab and Solver for the code you paste

Decompiled code, listings of a whole program and graphs need IDA Pro 9.5 with Hex-Rays and idalib.

## Download

| System | File | How to start |
|---|---|---|
| **Windows 11 x64** | [VERA-Windows-x64.zip](https://github.com/VakuumJava/VERA/releases/latest/download/VERA-Windows-x64.zip) | Unpack and run `VERA.exe`. No installer. |
| **Debian, Ubuntu x86-64** | [VERA_0.1.1_amd64.deb](https://github.com/VakuumJava/VERA/releases/download/v0.1.1/VERA_0.1.1_amd64.deb) | `sudo apt install ./VERA_0.1.1_amd64.deb`, then `vera-desktop` |

If VERA does not find IDA by itself, set `IDA_INSTALL_DIR` to its folder before the start.

The Windows build is not signed, so SmartScreen may ask you to confirm the first start. [SHA256SUMS](https://github.com/VakuumJava/VERA/releases/latest/download/SHA256SUMS) lets you check what you downloaded.

## Try it in a minute

The assembly pad and REIT need nothing but VERA. Open **Solver**, switch to **REIT** and type `0xef` as the known output: you get the example from above.

With IDA, take the sample programs from the repository:

```sh
npm run fixtures   # builds them in tests/fixtures/bin, needs GCC
```

1. Import `byte-map`, press **Open main**, then **Map bytes**. VERA shows the argument the program accepts.
2. Import `transform-O0`, open `transform_byte`, press **Return value** and **Solve**. Ask which `x` gives `0x23`.

## Build it yourself

You need Node.js 22.12 or newer, [uv](https://docs.astral.sh/uv/), Rust and the [Tauri system packages](https://v2.tauri.app/start/prerequisites/).

```sh
git clone https://github.com/VakuumJava/VERA.git
cd VERA
npm ci
uv sync --python 3.13
npm run dev             # the interface at http://127.0.0.1:5173
npm run desktop:build   # the desktop program and a .deb
```

The program appears at `apps/desktop/target/release/vera-desktop`, the package in `bundle/deb` next to it. The Windows build has [its own page](packaging/windows/BUILD.md).

## Good to know

- **Linux x86-64** is where VERA is developed and tested. **Windows 11** works with two limits: Solver opens and saves code but cannot run it, and decompilation with IDA has not been tested there yet. The [NixOS](packaging/nixos/README.md) recipe has not been run since the move to IDA Pro.
- Optional helpers: GDB for the debugger, [Detect It Easy](https://github.com/horsicq/DIE-engine) for packer signatures, Bubblewrap and the compilers you want to use in Solver.
- Projects are stored in `~/VERA`, or in the folder named by `VERA_DATA_DIR`.
- The assistant is off until you connect it to a server of your choice. It sends the one function you ask about, and only after you agree.
- The sandbox in Solver limits your own scripts. It is not a place to run malware.

All current limits are listed in [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md).

## Documentation

- [Architecture](docs/ARCHITECTURE.md): how the parts fit together and where to find them
- [Engines](docs/ENGINES.md): tested versions, limits and Solver toolchains
- [Slicing](docs/SMART_SLICING.md), [byte recovery](docs/BUFFER_RECOVERY.md), [Crypto Lab](docs/CRYPTO_WORKFLOW.md): what exactly is checked
- [Workspace guide](docs/WORKBENCH_RU.md) and [Solver guide](docs/SOLVER_RU.md), in Russian

## Contributing

Found something wrong, or miss something in your daily work? [Open an issue](https://github.com/VakuumJava/VERA/issues/new/choose). Pull requests are welcome too, and [CONTRIBUTING.md](CONTRIBUTING.md) explains how to run the checks. Please report security problems [privately](SECURITY.md).

If VERA is useful to you, a star helps other people find it.

## License

VERA is released under the [MIT license](LICENSE). It uses libraries with their own terms, listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Three of them, Keystone, Unicorn and PyVEX, contain GPLv2 code: keep that in mind if you distribute built packages.

Made by Vakuum. Support - @vakuum_code

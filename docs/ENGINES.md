# Engines

What VERA uses, which versions were tested and where the limits are. Exact versions of the libraries are pinned in `uv.lock`, `package-lock.json` and `apps/desktop/Cargo.lock`.

The **Engines** page in VERA shows what was found on your machine.

## Analysis

| Engine | Tested version | Used for | Notes |
|---|---|---|---|
| IDA Pro with Hex-Rays and idalib | 9.5 | C, assembly, graphs, references, types | You install it. Newer 9.x versions are accepted but not tested |
| LIEF | 0.16.6 | Headers, sections, imports, strings | ELF and PE are tested. Mach-O code exists but was never tested on a real file |
| Detect It Easy | 4.0.0 | Compiler and packer signatures | Optional, you install it. Conflicting signatures are all shown |
| Z3 | 4.13.0 | Proofs and solving | |
| Capstone, Keystone | 5.0.6, 0.9.2 | Decoding and assembling patches | x86, x86-64 and AArch64 |
| Unicorn | 2.1.4 | Running one function in an emulator | x86 and x86-64, system calls are refused |
| angr | 9.2.211 | Paths to a chosen return value | One integer argument |
| GDB | 12.1 | Debugger | Optional, you install it |

VERA looks for IDA in `IDA_INSTALL_DIR`, then `IDADIR`, then in the usual folders. Start IDA once and accept its license before the first import.

## Solver languages

Solver uses the compilers of your system. A language can be run only after a small test program succeeds in the sandbox.

| Language | Tested with |
|---|---|
| Python 3 | System Python 3.10.12, with Z3 and PyCryptodome supplied by VERA |
| C17, C++20 | GCC 11.4.0 |
| Rust 2021 | rustc 1.99.1, without Cargo |
| JavaScript | Node.js 24.22.0 |
| Java | OpenJDK 21. Version 17 or newer is required |
| Lua | 5.4 |

This needs Linux x86-64, Bubblewrap, libseccomp and user namespaces. It was tested on Ubuntu 22.04. On other systems the editor, REIT and export work, but **Run** is unavailable.

## Limits

| Work | Limit |
|---|---|
| Import | 128 MiB per file |
| IDA | 2 files at a time, 240 s to start, 180 s for one function in the first pass |
| Slices and recovery | 40 s, 5,000 operations and 500 blocks per function |
| Deobfuscation | 4 s, 6,000 operations and 1,000 branches per function |
| Input solving | 3 s, 8 solutions, 128 operations, 8 inputs |
| Emulation | 100,000 instructions, 1 s |
| Symbolic paths | 128 states, 10,000 steps, 30 s |
| Solver programs | 15 s to build, 8 s to run, 512 MiB (Node.js 1 GiB, Java 1.5 GiB), 64 KiB of output |
| Patches | 256 KiB and 4,096 places per file |
| Debugger | 2 sessions, 1,000 trace steps per request |

The limits keep the application responsive. They are not a security boundary for hostile programs.

## References

[idalib](https://docs.hex-rays.com/core/idalib) ·
[IDAPython](https://docs.hex-rays.com/developer/idapython) ·
[LIEF](https://lief.re/doc/latest/api/python/index.html) ·
[Detect It Easy](https://github.com/horsicq/DIE-engine) ·
[Unicorn](https://www.unicorn-engine.org/docs/) ·
[angr](https://docs.angr.io/) ·
[GDB/MI](https://sourceware.org/gdb/current/onlinedocs/gdb.html/GDB_002fMI.html) ·
[Bubblewrap](https://github.com/containers/bubblewrap)

# What works and what does not

Updated 2027-01-01. "Tested" means there is an automated test or a recorded check on a real program. Everything else is listed as a limit.

## Files and projects

| Feature | State | Limits |
|---|---|---|
| ELF and PE import | Tested | 128 MiB per file. Mach-O code was never tested on a real file, fat Mach-O is not supported |
| Listing every function with IDA Pro 9.5 | Tested | Needs your IDA. A function without a result in 180 seconds is skipped, up to six per file |
| Cancel, retry, reuse of finished work | Tested | |
| Portable projects | Tested | Contain the files, notes, types and patches. Debugging sessions and chats are not included |
| Packer signatures (Detect It Easy) | Tested | Evidence, not proof |

## Reading code

| Feature | State | Limits |
|---|---|---|
| C, original pseudocode, assembly, P-code | Tested | |
| Values, definitions and uses of a variable | Tested | Memory, calls and merges are reported as unknown |
| Arguments from direct calls | Tested | Calls through a pointer are not resolved |
| Own names, notes, colours and types | Tested | Kept in the project. Search over all pseudocode, **Where to start** and **Compare** use the original C. Global variables cannot be typed |
| Search in names, code, strings, constants and bytes | Tested | |
| Report in Markdown and as an IDA script | Tested | VERA does not write into your IDA database by itself |

## Analysis

| Feature | State | Limits |
|---|---|---|
| Slices across calls | Tested | Follows called functions, not callers. Memory effects are deliberately overestimated |
| Finding an input for a result | Tested | Pure integer expressions, up to 8 solutions |
| Deobfuscation | Tested in part | Proves constant conditions, dead blocks and mixed arithmetic. Dispatchers are a guess. No string decryption, no VM recovery |
| Recovering a byte transformation | Tested | One byte at a time. Does not prove the whole loop |
| Emulation and symbolic paths | Tested | x86 and x86-64, one integer argument, no system calls |
| Where to start | Tested | Counts facts and gives reasons. Not a verdict |
| Comparing two files | Tested | A match by similarity can be wrong |

## Tools

| Feature | State | Limits |
|---|---|---|
| Patches and typed instructions | Tested | x86, x86-64, AArch64. Does not update PE checksums or signatures, does not see load-time relocations |
| Byte signatures | Tested | Unique in the open file only |
| HEX | Tested | |
| Assembly pad | Tested | Arithmetic on registers. No memory, flags or jumps |
| REIT and the byte map | Tested | A selected fragment, not a whole program. Never guesses a key |
| Crypto Lab | Tested | Reversible 8-bit steps, one draft per project |
| Solver, seven languages | Tested on Linux | **Run** needs Bubblewrap. For your own scripts only |
| Debugger (GDB) | Tested | Local programs. No x64dbg or LLDB |
| Assistant | Tested against a local stand-in | Off by default. Not tested with a real model since the last rewrite |

## Views

| Feature | State | Limits |
|---|---|---|
| Control flow, call and data graphs | Tested | The call graph stops at 160 functions and says so. 507 blocks take about 2 seconds |
| 3D views | Tested with software rendering | Not checked with a hardware GPU |
| Narrow windows, keyboard, reduced motion | Tested | |

## Platforms

| Platform | State |
|---|---|
| Linux x86-64 | Main platform. The window was checked with WebKitGTK on Ubuntu 22.04 under WSL2 |
| Windows 11 x64 | The portable archive was checked on a real Windows 11: window, import, bytes, search, patches, assembler, REIT and clean shutdown. Decompilation with IDA and the debugger are not tested there. Solver cannot run code |
| NixOS x86-64 | An earlier version ran. Not built or tested since the move to IDA Pro |
| macOS, Windows on ARM | Never tested |

## Last full check, 2027-01-01

| Check | Result |
|---|---|
| Backend tests | 474 passed, 26 of them with real IDA, GDB, Unicorn and angr |
| Interface tests | 122 passed |
| Browser scenarios in Chromium | 51 passed |
| Desktop tests in Rust | 4 passed |
| Backend tests on Windows with the packaged Python | 425 passed, 23 skipped: they need the Solver sandbox, Nix, IDA, GCC or Rust |
| Windows archive | Built, 84 MB. Service check passed on two samples from a folder with a space and Cyrillic letters |
| Linux package | Built, 119 MB |
| Service inside the package | Import, listing, values, solver, patches and shutdown passed on two samples |
| Desktop window | Opened on a virtual display, both from the package build and with `npm start` from a clean copy |

## Speed

One run on a shared development machine, so treat the numbers as an order of magnitude.

| Work | Time |
|---|---|
| Listing one function | 35 ms for `xz`, 140 ms for `grep` on average |
| Importing `grep` (392 functions) | 34 s |
| Importing `bash` (2,675 functions) | about 3.5 minutes |
| Laying out a graph of 507 blocks | 1.6 s, was 4.9 s |
| Deobfuscation of 255 functions of `grep`, `gzip` and a sample | 20 s of processor time, was 93 s |

## Fixed on the way

- Windows: a file could not be imported if the path to the VERA data had Cyrillic letters, for example in the user name.
- The desktop window could not be closed if Solver had been opened and the page was then reloaded with F5.
- Start with a missing last project: another project could open instead of the assembly pad.
- PE files: HEX and patches opened by address used a wrong image base.
- Long functions: definitions stopped after 16 passes, so late values had no source.
- A write through a pointer counted as a write to the parameter itself.
- A partial write to a variable counted as a full one.
- Variables kept in registers were labelled as stack variables.
- Three comparison operations were translated to the wrong condition.
- A simplified sum of three or more values was shown without its last terms, for example `a + b` for `a + b + c`.

## Next

- Slices that also go up to the callers, and more precise memory
- Types for global variables
- C for deobfuscated functions
- String decryption
- Decompilation with IDA Pro checked on Windows
- Builds for NixOS and macOS with IDA Pro

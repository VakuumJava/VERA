# Windows x64 portable build

One command on Linux or WSL builds the whole archive. Windows is only needed to test it.

```sh
npm ci
uv sync --python 3.13
uv run python scripts/build_windows.py
```

You need Node.js, uv, Rust with rustup, GCC and the MinGW-w64 toolchain (`gcc-mingw-w64-x86-64` on Debian and Ubuntu). The result is `dist/windows/VERA-Windows-x64.zip` with its `.sha256` next to it. The archive includes a [short guide in Russian](README.txt).

## What goes into the archive

- `VERA.exe`, cross-compiled from `apps/desktop`.
- [CPython 3.13.17](https://www.python.org/downloads/release/python-31317/) and the Windows wheels from `uv.lock`. Three pure Python packages have no wheels, so uv builds them from the locked source.
- The [WebView2 SDK loader](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3124.44). The [WebView2 Runtime](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution) itself comes from the user's Windows.
- Four small sample files with their source.

[package_windows.py](../../scripts/package_windows.py) checks the SHA-256 of both downloads and takes only the files listed by each wheel. The bundled Python looks for modules only inside the archive.

IDA Pro is proprietary and is not included. VERA uses a copy in `resources/engines/ida` or the one that `IDA_INSTALL_DIR` or `IDADIR` points to.

If you publish the archive, publish the sources of Keystone, Unicorn and PyVEX with it. [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md) explains why.

## Test it on Windows

Unpack the archive into a folder with a space and Cyrillic letters in its path, because some libraries cannot open such paths. Set `$app` to the unpacked `VERA-Windows` folder and run this in PowerShell from the source folder. Any Python 3.12 or newer with the `websockets` package will do.

```powershell
python scripts/smoke_packaged.py --runtime "$app\resources\python\python.exe" --fixture "$app\examples\transform-O0"
python scripts/smoke_packaged.py --runtime "$app\resources\python\python.exe" --fixture "$app\examples\byte-map"
```

The check uses a temporary profile and only its own samples. Without IDA it covers import, strings, bytes, search, patches, the assembler and REIT, and says that decompilation was skipped. Set `IDA_INSTALL_DIR` to check decompilation too.

Then open `VERA.exe`, create a project, import `examples\transform-O0` and look through the views. Solver must say that running code needs Linux.

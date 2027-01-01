# Windows x64 portable build

The result is one archive, `dist/windows/VERA-Windows-x64.zip`, with its `.sha256` next to it. It includes a [short guide in Russian](README.txt).

This recipe was last run before VERA moved to IDA Pro. The analysis code has changed since then, so check the package before you share it.

## Build inputs

The tested build combines a Tauri shell cross-compiled in Ubuntu under WSL2, native Windows Python packages and four synthetic ELF examples. Use node, npm, uv, rustup, GCC and the x86-64 MinGW toolchain in WSL. On Windows use uv and a fresh build directory. The two checkouts must have the same `pyproject.toml` and `uv.lock`.

In a Windows PowerShell in the source root, prepare an isolated production installation. Use a fresh staging path to avoid mixing dependencies from earlier builds.

```powershell
$stage = Join-Path $env:TEMP ("VERA-" + [guid]::NewGuid())
New-Item -ItemType Directory $stage
$env:UV_PROJECT_ENVIRONMENT = Join-Path $stage "runtime"
uv sync --locked --no-dev --no-install-project --python 3.13
if ($LASTEXITCODE -ne 0) { throw "Windows dependencies failed" }
tar.exe -cf "$stage\packages.tar" -C "$stage\runtime\Lib\site-packages" .
Remove-Item Env:UV_PROJECT_ENVIRONMENT
Write-Output $stage
```

In WSL, set `WINDOWS_STAGE` to the directory printed above, in WSL path form. For instance, use `wslpath -u` with the quoted Windows path. Run the following commands from the repository root.

```bash
set -eu
build=$(mktemp -d)
mkdir -p "$build"/{apps/desktop/resources,apps/frontend,packages}
tar -xf "$WINDOWS_STAGE/packages.tar" -C "$build/packages"
npm ci
npm run build
cp -R apps/frontend/dist "$build/apps/frontend/"
cp -R apps/desktop/{Cargo.toml,Cargo.lock,src,build.rs,icons,capabilities,tauri.conf.json,tauri.windows.conf.json} "$build/apps/desktop/"
printf 'runtime\n' > "$build/apps/desktop/resources/backend"
rustup target add x86_64-pc-windows-gnu
export CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER=x86_64-w64-mingw32-gcc
export CARGO_TARGET_X86_64_PC_WINDOWS_GNU_RUSTFLAGS="--remap-path-prefix=$HOME/.cargo=crate-index --remap-path-prefix=$build/=src/"
cargo build --release --locked --features custom-protocol \
  --target x86_64-pc-windows-gnu --target-dir "$build/target" \
  --manifest-path "$build/apps/desktop/Cargo.toml"
python3 scripts/build_fixtures.py --examples "$build/examples"
uv run python scripts/package_windows.py \
  --desktop "$build/target/x86_64-pc-windows-gnu/release/vera-desktop.exe" \
  --packages "$build/packages" --examples "$build/examples"
(cd dist/windows && sha256sum -c VERA-Windows-x64.zip.sha256)
```

The packager reads the installed wheels' RECORD files and verifies SHA-256 for cached downloads. It adds [CPython 3.13.17](https://www.python.org/downloads/release/python-31317/) and the [WebView2 SDK loader](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3124.44). The embedded Python configuration limits module search to the bundled standard library, service and packages. IDA Pro 9.5 with idalib is proprietary and is not redistributed: the desktop uses a user-supplied `resources/engines/ida` folder or the `IDA_INSTALL_DIR`/`IDADIR` environment variable. The package uses the user's [WebView2 Runtime](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution).

## Verify the extracted package

Extract to a new directory on Windows. Include a space and a Cyrillic folder name in the test path. In a Windows PowerShell at the source root, set `$app` to the extracted `VERA-Windows` folder and run the check below. The verification harness uses its own temporary profile, a loopback connection and the synthetic example. It starts the interpreter in the archive with the same arguments as the desktop. Without IDA the harness verifies REIT and the Solver runtimes, then reports that decompilation was skipped. With `IDA_INSTALL_DIR` pointing at a licensed IDA Pro 9.5 installation it also checks both synthetic examples.

```powershell
uv run --locked --python 3.13 python scripts/smoke_packaged.py --runtime "$app\resources\python\python.exe" --fixture "$app\examples\transform-O0"
uv run --locked --python 3.13 python scripts/smoke_packaged.py --runtime "$app\resources\python\python.exe" --fixture "$app\examples\byte-map"
```

Open `VERA.exe`, navigate to **Solver and REIT**, and try the included inverse. Check that the isolated Linux runner is reported as unavailable. Follow the README to import `examples\byte-map` for static analysis. The Windows build has no installer or code signature.

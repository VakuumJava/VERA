import os
import shutil
import subprocess
import tempfile
from pathlib import Path
import pytest

os.environ["VERA_DATA_DIR"] = tempfile.mkdtemp(prefix="vera-test-")
os.environ["VERA_TOKEN"] = "test-session-token-not-for-production"


def compile_sample(path, *arguments, **options):
    """Compile a sample, or take it from fixtures/bin on a system without GCC."""
    ready = Path(__file__).parent / "fixtures/bin" / path.name
    if shutil.which("gcc"):
        subprocess.run(["gcc", *arguments, "-o", str(path)], check=True, **options)
    elif ready.is_file():
        shutil.copyfile(ready, path)
    else:
        pytest.skip(f"GCC unavailable and {ready.name} was not built elsewhere")


@pytest.fixture
def sample():
    return compile_sample


@pytest.fixture(scope="session")
def fixtures(tmp_path_factory):
    root = tmp_path_factory.mktemp("binaries")
    source = Path(__file__).parent / "fixtures/transform.c"
    result = {}
    for optimization in (0, 2):
        path = root / f"transform-O{optimization}"
        compile_sample(path, f"-O{optimization}", "-g", "-fno-inline", str(source))
        result[f"O{optimization}"] = path
    path = root / "transform.exe"
    if compiler := shutil.which("x86_64-w64-mingw32-gcc"):
        subprocess.run([compiler, "-O1", "-o", str(path), str(source)], check=True)
        result["PE"] = path
    elif (ready := source.parent / "bin" / path.name).is_file():
        result["PE"] = ready
    return result


@pytest.fixture(scope="session")
def obfuscated(tmp_path_factory):
    source = Path(__file__).parent / "fixtures/obfuscated.c"
    path = tmp_path_factory.mktemp("obfuscated") / "obfuscated-O0"
    compile_sample(path, "-O0", "-g", "-fno-inline", str(source))
    return path


@pytest.fixture(scope="session")
def go_sample(tmp_path_factory):
    compiler = shutil.which("go")
    if not compiler:
        pytest.skip("Go toolchain unavailable")
    source = Path(__file__).parent / "fixtures/go_sample"
    work = tmp_path_factory.mktemp("go-sample")
    for name in ("go.mod", "main.go"):
        shutil.copyfile(source / name, work / name)
    path = work / "go-sample"
    subprocess.run([compiler, "build", "-ldflags", "-s -w", "-o", str(path), "."], cwd=work, check=True)
    return path

import os
import shutil
import subprocess
import tempfile
from pathlib import Path
import pytest

os.environ["VERA_DATA_DIR"] = tempfile.mkdtemp(prefix="vera-test-")
os.environ["VERA_TOKEN"] = "test-session-token-not-for-production"


@pytest.fixture(scope="session")
def fixtures(tmp_path_factory):
    root = tmp_path_factory.mktemp("binaries")
    source = Path(__file__).parent / "fixtures/transform.c"
    result = {}
    for optimization in (0, 2):
        path = root / f"transform-O{optimization}"
        subprocess.run(
            ["gcc", f"-O{optimization}", "-g", "-fno-inline", "-o", str(path), str(source)], check=True
        )
        result[f"O{optimization}"] = path
    if compiler := shutil.which("x86_64-w64-mingw32-gcc"):
        path = root / "transform.exe"
        subprocess.run([compiler, "-O1", "-o", str(path), str(source)], check=True)
        result["PE"] = path
    return result


@pytest.fixture(scope="session")
def obfuscated(tmp_path_factory):
    source = Path(__file__).parent / "fixtures/obfuscated.c"
    path = tmp_path_factory.mktemp("obfuscated") / "obfuscated-O0"
    subprocess.run(["gcc", "-O0", "-g", "-fno-inline", "-o", str(path), str(source)], check=True)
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

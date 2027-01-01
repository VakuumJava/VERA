"""Construct a private, local Linux environment for user-written programs.

The compiler and program run under separate Bubblewrap invocations. Only one
regular file crosses that boundary. Neither invocation sees the workspace,
the original binaries, project storage, a home directory or inherited secrets.
"""

from __future__ import annotations

import ctypes as ct
import errno
import importlib.util
import os
from pathlib import Path
import platform
import re
import shutil
import sys
from tempfile import TemporaryFile

KIT = Path(__file__).resolve().parents[1] / "kit"
# Only our frozen Nix package provides this immutable directory. Never take
# host mounts or tool paths from a request, the environment or a project.
_runtime = Path(sys.executable).parent
NIX_TOOLS = (
    _runtime / "nix-tools"
    if getattr(sys, "frozen", False) and _runtime.is_relative_to("/nix/store")
    else None
)
BWRAP = (NIX_TOOLS / "bwrap").resolve() if NIX_TOOLS else Path("/usr/bin/bwrap")
PRLIMIT = (NIX_TOOLS / "prlimit").resolve() if NIX_TOOLS else Path("/usr/bin/prlimit")
MULTIARCH = "x86_64-linux-gnu"
MIB = 1024**2
RUNTIME_LIMIT = 512 * MIB
BUILD_LIMIT = 1536 * MIB
BUILD_SECONDS = 15
RUN_SECONDS = 8
NATIVE = {"c", "cpp", "rust"}
FILENAMES = {
    "python": "solver.py",
    "c": "solver.c",
    "cpp": "solver.cpp",
    "rust": "solver.rs",
    "javascript": "solver.js",
    "java": "Main.java",
    "lua": "solver.lua",
}


class Unavailable(RuntimeError):
    pass


class Comparison(ct.Structure):
    _fields_ = [("arg", ct.c_uint), ("op", ct.c_int), ("a", ct.c_uint64), ("b", ct.c_uint64)]


def system_check():
    if sys.platform != "linux" or platform.machine() != "x86_64":
        raise Unavailable(
            "Solver execution currently requires Linux x86-64. Editing and export are available."
        )
    if not BWRAP.is_file() or not PRLIMIT.is_file():
        raise Unavailable("Install bubblewrap and util-linux (prlimit) to enable local execution.")


def syscall_filter(target, compiler):
    """Export a native libseccomp BPF policy, without changing the API process."""
    try:
        sec = ct.CDLL(str(NIX_TOOLS / "libseccomp.so.2") if NIX_TOOLS else "libseccomp.so.2")
    except OSError as exc:
        raise Unavailable("Install libseccomp2 to enable local execution.") from exc
    sec.seccomp_init.argtypes = [ct.c_uint32]
    sec.seccomp_init.restype = ct.c_void_p
    sec.seccomp_release.argtypes = [ct.c_void_p]
    sec.seccomp_release.restype = None
    sec.seccomp_syscall_resolve_name.argtypes = [ct.c_char_p]
    sec.seccomp_rule_add_array.argtypes = [
        ct.c_void_p,
        ct.c_uint32,
        ct.c_int,
        ct.c_uint,
        ct.POINTER(Comparison),
    ]
    sec.seccomp_export_bpf.argtypes = [ct.c_void_p, ct.c_int]
    context = sec.seccomp_init(0x7FFF0000)  # SCMP_ACT_ALLOW
    if not context:
        raise Unavailable("Could not initialize the execution policy.")

    def block(name, error=errno.EPERM, condition=None, optional=False):
        number = sec.seccomp_syscall_resolve_name(name.encode())
        if number == -1 and optional:
            return
        rule = ct.byref(condition) if condition else None
        if (
            number == -1
            or sec.seccomp_rule_add_array(
                context, 0x00050000 | error, number, int(condition is not None), rule
            )
            < 0
        ):
            raise Unavailable("Cannot configure the required syscall policy for " + name)

    try:
        for name in (
            "mount umount2 pivot_root chroot unshare setns socket ptrace process_vm_readv process_vm_writev "
            "bpf perf_event_open userfaultfd keyctl request_key add_key kexec_load init_module finit_module "
            "delete_module reboot open_by_handle_at name_to_handle_at syslog iopl ioperm swapon swapoff "
            "io_uring_setup io_uring_register io_uring_enter memfd_create mknod mknodat"
        ).split():
            block(name)
        for name in "pidfd_getfd open_tree move_mount fsopen fsmount fspick fsconfig mount_setattr".split():
            block(name, optional=True)
        # glibc can fall back to clone(), whose flags can be filtered directly.
        block("clone3", errno.ENOSYS)
        if not compiler:
            for name in ("fork", "vfork"):
                block(name)
            # SCMP_CMP_MASKED_EQ: reject clone with CLONE_THREAD unset.
            block("clone", condition=Comparison(0, 7, 0x10000, 0))
        # Do not let clone create fresh namespaces, including during compilation.
        for flag in (0x20000, 0x2000000, 0x4000000, 0x8000000, 0x10000000, 0x20000000, 0x40000000):
            block("clone", condition=Comparison(0, 7, flag, flag))
        if sec.seccomp_export_bpf(context, target.fileno()) < 0:
            raise Unavailable("Could not export the execution policy.")
        target.seek(0)
    finally:
        sec.seccomp_release(context)


def package(name):
    spec = importlib.util.find_spec(name)
    if not spec or not spec.submodule_search_locations:
        raise Unavailable(f"Missing the bundled {name} package. Reinstall the VERA runtime.")
    return Path(next(iter(spec.submodule_search_locations)))


def rust_toolchain():
    installed = Path.home() / ".rustup" / "toolchains" / "stable-x86_64-unknown-linux-gnu"
    for parent in (installed, Path("/usr")):
        if (parent / "bin/rustc").is_file() and (parent / "lib/rustlib").is_dir():
            return parent
    raise Unavailable("Install rustc (stable x86_64) and GCC to compile Rust.")


def executable(command):
    if command.startswith("/usr/bin/"):
        path = Path(command)
    else:
        path = Path(shutil.which(command) or "/")
    if not path.is_absolute() or not path.is_file() or not os.access(path, os.X_OK):
        raise Unavailable(f"Install {Path(command).name} to enable this language.")
    return path.resolve()


def nix_paths(manifest):
    """Read a closureInfo manifest, rejecting anything but individual store objects."""
    if not manifest.is_file():
        raise Unavailable("This tool is missing in the Nix build. Start the full package with ./VERA.")
    paths = manifest.read_text().splitlines()
    if not paths or any(
        not re.fullmatch(r"/nix/store/[a-z0-9]{32}-[a-zA-Z0-9+._?=-]+", path) for path in paths
    ):
        raise Unavailable("Invalid runtime dependency list in the Nix package.")
    return paths


def mount_fhs_tools(stage, mount):
    """Map the small conventional /usr layout used on Ubuntu and Debian."""
    mount(PRLIMIT)
    mount(f"/usr/lib/{MULTIARCH}")
    mount("/usr/lib64")
    if stage in NATIVE:
        for tool in ("gcc", "as", "ld"):
            mount(executable("/usr/bin/" + tool), "/usr/bin/" + tool)
        mount("/usr/lib/gcc")
        mount("/usr/include")
        if stage == "cpp":
            mount(executable("/usr/bin/g++"), "/usr/bin/g++")
        if stage == "rust":
            root = rust_toolchain()
            mount(root / "bin/rustc", "/rust/bin/rustc")
            if root == Path("/usr"):
                mount(root / "lib/rustlib", "/rust/lib/rustlib")
            else:
                mount(root / "lib", "/rust/lib")
    elif stage == "python":
        python = executable("/usr/bin/python3")
        mount(python, "/usr/bin/python3")
        mount("/usr/lib/" + python.name)
    elif stage == "javascript":
        node = executable("node")
        mount(node, "/usr/bin/node")
        if node == Path("/usr/bin/node") and Path("/usr/share/nodejs").is_dir():
            mount("/usr/share/nodejs")
    elif stage == "lua":
        mount(executable("/usr/bin/lua5.4"), "/usr/bin/lua5.4")
    elif stage == "java":
        root = executable("/usr/bin/java").parent.parent
        if not (root / "bin/javac").is_file():
            raise Unavailable("Install a full OpenJDK 17+ JDK to run Java source files.")
        mount(root / "bin/java", "/jdk/bin/java")
        mount(root / "lib", "/jdk/lib")
        mount(root / "conf", "/jdk/conf")
        # Debian's JDK uses external configuration symlinks.
        for relative in ("security/java.security", "logging.properties", "net.properties"):
            file = root / "conf" / relative
            if file.is_symlink() and file.resolve().is_relative_to("/etc"):
                mount(file.resolve())


def mount_tools(stage, mount, args):
    """Provide executable paths for one stage under the same execution policy."""
    if not NIX_TOOLS:
        mount_fhs_tools(stage, mount)
        return {
            "gcc": "/usr/bin/gcc",
            "g++": "/usr/bin/g++",
            "rustc": "/rust/bin/rustc",
            "python3": "/usr/bin/python3",
            "node": "/usr/bin/node",
            "lua": "/usr/bin/lua5.4",
            "java": "/jdk/bin/java",
        }

    # No /nix/store mount. Compilers and their closures are absent at runtime.
    closure = set(nix_paths(NIX_TOOLS / (stage + ".paths")))
    for path in sorted(closure):
        mount(path)

    def checked(target):
        if ".." in target.parts or not any(str(parent) in closure for parent in target.parents):
            raise Unavailable(f"Missing {target.name} in the Nix dependency list.")
        return str(target)

    def tool(name):
        # Keep the original basename (g++ chooses its mode from argv[0]).
        return checked((NIX_TOOLS / name).readlink())

    if stage in NATIVE:
        folders = (NIX_TOOLS / "compiler-path").read_text().strip().split(":")
        args.extend(["--setenv", "PATH", ":".join(checked(Path(entry)) for entry in folders)])
    elif stage == "python":
        # The Z3 wheel expects libstdc++.so.6 in the library search path.
        args.extend(["--setenv", "LD_LIBRARY_PATH", tool("cxx-libs")])
    programs = {
        "c": ("gcc",),
        "cpp": ("g++",),
        "rust": ("gcc", "rustc"),
        "native": (),
        "python": ("python3",),
        "javascript": ("node",),
        "lua": ("lua",),
        "java": ("java",),
    }
    return {name: tool(name) for name in programs[stage]}


def command(language, folder, policy, compiler=False):
    """Build a fixed argv. No API text is interpolated into switches or paths."""
    system_check()
    source = FILENAMES[language]
    native = language in NATIVE
    args = [
        str(BWRAP),
        "--unshare-all",
        "--unshare-user",
        "--unshare-net",
        "--unshare-pid",
        "--die-with-parent",
        "--new-session",
        "--cap-drop",
        "ALL",
        "--hostname",
        "vera",
        "--clearenv",
        "--setenv",
        "PATH",
        "/usr/bin",
        "--setenv",
        "HOME",
        "/work",
        "--setenv",
        "LANG",
        "C.UTF-8",
        "--setenv",
        "TZ",
        "UTC",
        "--dir",
        "/work",
        "--dir",
        "/tmp",
        "--chdir",
        "/work",
        "--proc",
        "/proc",
        "--remount-ro",
        "/proc",
        "--symlink",
        "usr/lib",
        "/lib",
        "--symlink",
        "usr/lib64",
        "/lib64",
        "--symlink",
        "usr/bin",
        "/bin",
        "--symlink",
        "/proc/self/fd",
        "/dev/fd",
    ]

    def mount(src, dest=None):
        if not Path(src).exists():
            raise Unavailable(f"Missing runtime component {Path(src).name}")
        args.extend(["--ro-bind", str(src), str(dest or src)])

    stage = "native" if native and not compiler else language
    tools = mount_tools(stage, mount, args)
    for device in ("null", "zero", "random", "urandom"):
        args.extend(["--dev-bind", "/dev/" + device, "/dev/" + device])
    if not native or compiler:
        mount(folder / source, "/work/" + source)
    memory = BUILD_LIMIT if compiler else RUNTIME_LIMIT
    if compiler:
        # Temporary assembly/object files are anonymous to the host. The linker
        # can only write the fixed, pre-created regular file at /out/solver.
        args.extend(["--tmpfs", "/tmp", "--tmpfs", "/out", "--bind", str(folder / "solver"), "/out/solver"])
        if language == "rust":
            mount(KIT / "vera.rs", "/work/vera.rs")
            argv = [tools["rustc"], "--edition=2021", "--color=never", "-C", f"linker={tools['gcc']}"]
        else:
            mount(KIT / "vera.h", "/work/vera.h")
            argv = [
                tools["g++"] if language == "cpp" else tools["gcc"],
                "-std=c++20" if language == "cpp" else "-std=c17",
                "-pipe",
                "-O0",
                "-fmax-errors=6",
                "-Wall",
                "-Wextra",
                "-fdiagnostics-color=never",
                "-I/work",
            ]
        argv += [source, "-o", "/out/solver"]
        if language == "c":
            argv.append("-lm")
    elif native:
        mount(folder / "solver", "/work/solver")
        argv = ["/work/solver"]
    elif language == "python":
        mount(KIT / "vera.py", "/modules/vera.py")
        for name in ("z3", "Crypto"):
            mount(package(name), "/modules/" + name)
        args.extend(["--setenv", "PYTHONPATH", "/modules", "--setenv", "PYTHONIOENCODING", "utf-8"])
        argv = [tools["python3"], "-B", "-S", "-u", source]
    elif language == "javascript":
        mount(KIT / "vera.js", "/work/vera.js")
        memory = 1024 * MIB
        argv = [
            tools["node"],
            "--jitless",
            "--max-old-space-size=192",
            source,
        ]
    elif language == "lua":
        mount(KIT / "vera.lua", "/work/vera.lua")
        argv = [tools["lua"], "-E", source]
    else:
        memory = 1536 * MIB
        argv = [
            tools["java"],
            "-Xms16m",
            "-Xmx192m",
            "-Xss512k",
            "-XX:+UseSerialGC",
            "-XX:ActiveProcessorCount=2",
            "-XX:MaxMetaspaceSize=128m",
            "-XX:ReservedCodeCacheSize=48m",
            "-XX:-UsePerfData",
            "-Djava.awt.headless=true",
            "-Dfile.encoding=UTF-8",
            source,
        ]
    syscall_filter(policy, compiler)
    cpu = BUILD_SECONDS if compiler else RUN_SECONDS
    return [
        *args,
        "--remount-ro",
        "/",
        "--seccomp",
        str(policy.fileno()),
        "--",
        str(PRLIMIT),
        f"--as={memory}:{memory}",
        f"--cpu={cpu}:{cpu + 1}",
        "--core=0:0",
        "--nofile=96:96",
        "--nproc=40:40",
        f"--fsize={12 * MIB}:{12 * MIB}",
        "--",
        *argv,
    ]


def prepare(language, folder, build):
    policy = TemporaryFile()
    try:
        return command(language, folder, policy, build), policy
    except BaseException:
        policy.close()
        raise

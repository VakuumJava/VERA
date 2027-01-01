"""Bounded machine-code execution in Unicorn; host syscalls are never forwarded."""

import capstone
import unicorn as uc
from unicorn import x86_const as x86


def emulate(payload):
    detail, request = payload["detail"], payload["request"]
    if not detail["language"].startswith("x86:"):
        raise ValueError("This adapter currently supports x86/x86-64 functions")
    bits = 64 if ":64:" in detail["language"] else 32
    instructions = detail["instructions"]
    if not instructions:
        raise ValueError("Function has no decoded instructions")
    start = int(detail["address"], 16)
    end = max(int(i["address"], 16) + len(bytes.fromhex(i["bytes"])) for i in instructions)
    if end - start > 65536 or end <= start:
        raise ValueError("Select a function spanning at most 64 KiB")
    engine = uc.Uc(uc.UC_ARCH_X86, uc.UC_MODE_64 if bits == 64 else uc.UC_MODE_32)
    page = start & ~4095
    size = ((end - page + 4095) // 4096) * 4096
    engine.mem_map(page, size, uc.UC_PROT_ALL)
    for instruction in instructions:
        engine.mem_write(int(instruction["address"], 16), bytes.fromhex(instruction["bytes"]))
    engine.mem_protect(page, size, uc.UC_PROT_READ | uc.UC_PROT_EXEC)
    stack = 0x70000000
    stack_size = 2 * 1024 * 1024
    engine.mem_map(stack, stack_size, uc.UC_PROT_READ | uc.UC_PROT_WRITE)
    sentinel = 0x60000000
    engine.mem_map(sentinel, 4096, uc.UC_PROT_READ | uc.UC_PROT_EXEC)
    names = (
        [
            "rax",
            "rbx",
            "rcx",
            "rdx",
            "rsi",
            "rdi",
            "rbp",
            "rsp",
            "rip",
            "r8",
            "r9",
            "r10",
            "r11",
            "r12",
            "r13",
            "r14",
            "r15",
        ]
        if bits == 64
        else ["eax", "ebx", "ecx", "edx", "esi", "edi", "ebp", "esp", "eip"]
    )
    registers = {name: getattr(x86, "UC_X86_REG_" + name.upper()) for name in names}
    sp = "rsp" if bits == 64 else "esp"
    ip = "rip" if bits == 64 else "eip"
    stack_pointer = stack + stack_size - 0x108
    engine.reg_write(registers[sp], stack_pointer)
    engine.mem_write(stack_pointer, sentinel.to_bytes(bits // 8, "little"))
    for name, value in request["registers"].items():
        if name not in registers or name in {sp, ip}:
            raise ValueError(f"Unsupported input register: {name}")
        engine.reg_write(registers[name], int(value, 0) & ((1 << bits) - 1))
    trace = []
    reason = "instruction budget reached"
    decoder = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_64 if bits == 64 else capstone.CS_MODE_32)

    def instruction_hook(machine, address, size, user):
        nonlocal reason
        if address == sentinel:
            reason = "returned"
            machine.emu_stop()
            return
        if len(trace) < 2000:
            trace.append(hex(address))
        decoded = next(decoder.disasm(bytes(machine.mem_read(address, size)), address), None)
        if decoded and decoded.mnemonic in {
            "syscall",
            "sysenter",
            "int",
            "int3",
            "in",
            "out",
            "insb",
            "outsb",
        }:
            reason = "blocked host/system instruction"
            machine.emu_stop()

    engine.hook_add(uc.UC_HOOK_CODE, instruction_hook)
    try:
        engine.emu_start(
            start, sentinel + 1, timeout=request["timeout_ms"] * 1000, count=request["instruction_budget"]
        )
    except uc.UcError as exc:
        reason = f"Emulation stopped: {exc}"
    return {
        "engine": "Unicorn",
        "bits": bits,
        "reason": reason,
        "returned": reason == "returned",
        "registers": {name: hex(engine.reg_read(number)) for name, number in registers.items()},
        "trace": trace,
        "trace_truncated": len(trace) >= 2000,
        "assumptions": [
            "Only this function code and a fresh stack are mapped.",
            "External calls and global memory are not modeled.",
            "Syscalls and I/O instructions are blocked; no host execution.",
        ],
        "source_addresses": [i["address"] for i in instructions],
    }

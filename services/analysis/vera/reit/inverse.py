"""REIT: compose inverses of a bounded expression and replay one known example.

Source is parsed into a closed list of operations. No selected/source text is
evaluated or copied into executable statements in the generated program.
"""

from __future__ import annotations

import base64
import binascii
import re

from vera.kit import vera
from vera.reit.arrays import apply_bytes, permutation
from vera.reit.parser import parse, validate_source

REVERSE = {
    "rol": "ror",
    "ror": "rol",
    "add": "sub",
    "sub": "add",
    "base64": "unbase64",
    "hex": "unhex",
    "aes_gcm": "open_gcm",
}
LABELS = {
    "rol": "Rotate left",
    "ror": "Rotate right",
    "xor": "XOR",
    "add": "Add",
    "sub": "Subtract",
    "rsub": "Subtract from",
    "not": "Bitwise NOT",
    "neg": "Negate",
    "mul": "Multiply by",
    "bswap": "Swap byte order",
    "reverse": "Reverse",
    "base64": "Base64 encode",
    "unbase64": "Base64 decode",
    "hex": "Hex encode",
    "unhex": "Hex decode",
    "aes_gcm": "AES-GCM encrypt",
    "open_gcm": "AES-GCM verify & decrypt",
}


def inverse(step, width):
    if step.op == "mul":
        return step._replace(value=pow(step.value, -1, 1 << (width or 8)))
    return step._replace(op=REVERSE.get(step.op, step.op))


def describe(step):
    op, n = step.op, step.value
    name = LABELS[op]
    if n is None or op in ("open_gcm", "aes_gcm"):
        return name
    if n == "key":
        return name + " with key"
    return name + " " + (str(n) if op in ("rol", "ror") else hex(n))


def integer(x, step, width):
    n, mask = step.value, (1 << width) - 1
    match step.op:
        case "add":
            return (x + n) & mask
        case "sub":
            return (x - n) & mask
        case "rsub":
            return (n - x) & mask
        case "mul":
            return (x * n) & mask
        case "neg":
            return -x & mask
        case "not":
            return ~x & mask
        case "xor":
            return (x ^ n) & mask
        case "rol":
            return vera.rol(x, n, width)
        case "ror":
            return vera.ror(x, n, width)
        case "bswap":
            return int.from_bytes(x.to_bytes(width // 8, "little"), "big")
        case _:
            raise ValueError("Unsupported integer operation.")


def buffer(data, step, key, nonce):
    n = step.value
    if step.op == "open_gcm":
        return vera.aes_gcm_decrypt(data, key)
    if step.op == "aes_gcm":
        from Crypto.Cipher import AES

        # Replay the same authenticated message with its original nonce.
        content, tag = AES.new(key, AES.MODE_GCM, nonce=nonce).encrypt_and_digest(data)
        return nonce + content + tag
    if step.op == "xor" and n == "key":
        return vera.xor_bytes(data, key)
    if step.op in ("add", "sub", "rol", "ror", "not", "neg", "mul", "rsub", "xor", "bswap"):
        # Only position-independent byte operations have a 256-entry table.
        # Keep it local to this step, without caching user data or keys.
        if len(data) >= 256:
            table = bytes(integer(x, step, 8) for x in range(256))
            return data.translate(table)
        return bytes(integer(x, step, 8) for x in data)
    if step.op == "reverse":
        return data[::-1]
    if step.op == "base64":
        return base64.b64encode(data)
    if step.op == "unbase64":
        return base64.b64decode(data, validate=True)
    if step.op == "hex":
        return binascii.hexlify(data)
    if step.op == "unhex":
        return binascii.unhexlify(data)
    raise ValueError("Unsupported byte operation.")


def unhex(value, field):
    if not re.fullmatch(r"[0-9a-fA-F\s]*", value):
        raise ValueError(field + " must contain hexadecimal byte pairs.")
    try:
        return bytes.fromhex(value)
    except ValueError:
        raise ValueError(field + " must contain complete hexadecimal byte pairs.") from None


def parse_target(text, width):
    if width is None:
        return unhex(text, "Output")
    text = text.strip()
    if len(text) > 66 or not re.fullmatch(r"(?:0[xX][0-9a-fA-F]+|0[bB][01]+|\d+)", text):
        raise ValueError("Enter an unsigned decimal, 0x hex or 0b binary output.")
    value = int(text, 0 if text.lower().startswith(("0x", "0b")) else 10)
    if value >= (1 << width):
        raise ValueError(f"Output exceeds the selected {width}-bit width.")
    return value


def format_value(value, width):
    if value is None:
        return None
    if width:
        return f"0x{value:0{width // 4}x}"
    return value.hex()


def expression(step, width, variable="x"):
    op, n, x = step.op, step.value, variable
    mask = hex((1 << width) - 1)
    if op in ("rol", "ror"):
        a, b = ("<<", ">>") if op == "rol" else (">>", "<<")
        return f"(({x} {a} {n}) | ({x} {b} {(width - n) % width})) & {mask}"
    if op in ("not", "neg"):
        return ("~" if op == "not" else "-") + x + " & " + mask
    if op == "bswap":
        return f'int.from_bytes({x}.to_bytes({width // 8}, "little"), "big")'
    if op == "rsub":
        return f"({hex(n)} - {x}) & {mask}"
    sign = {"add": "+", "sub": "-", "xor": "^", "mul": "*"}[op]
    return f"({x} {sign} {hex(n)}) & {mask}"


def generate(chain, required):
    """Standalone inverse. The key and example input are never embedded."""
    lines = [
        "# VERA REIT | inverse of the selected operations",
        "# stdin: "
        + ("unsigned integer" if chain.width else "hexadecimal bytes")
        + (", then a hex key on line 2" if required else ""),
        "import sys",
    ]
    ops = {s.op for s in chain.steps}
    if "base64" in ops:
        lines.append("import base64")
    if "hex" in ops:
        lines.append("import binascii")
    if "aes_gcm" in ops:
        lines.append("from Crypto.Cipher import AES  # pycryptodome")
    lines += ["", "", "def restore(x, key):" if required else "def restore(x):"]
    if chain.width:
        lines += [
            f"    if not 0 <= x < (1 << {chain.width}):",
            '        raise ValueError("Output out of range")',
        ]
    if required:
        lines += ["    if not key:", '        raise ValueError("Enter a known hex key on line 2")']
    for source in reversed(chain.steps):
        step = inverse(source, chain.width)
        lines.append(f"    # L{step.line} · {describe(step)}")
        if chain.width:
            rhs = expression(step, chain.width)
        elif step.op == "open_gcm":
            lines += [
                "    if len(x) < 28:",
                '        raise ValueError("Expected nonce + ciphertext + tag")',
                "    cipher = AES.new(key, AES.MODE_GCM, nonce=x[:12])",
            ]
            rhs = "cipher.decrypt_and_verify(x[12:-16], x[-16:])"
        elif step.op in ("unbase64", "unhex"):
            decoder, encoder = (
                ("base64.b64decode(x, validate=True)", "base64.b64encode")
                if step.op == "unbase64"
                else ("binascii.unhexlify(x)", "binascii.hexlify")
            )
            lines += [
                f"    decoded = {decoder}",
                f"    if {encoder}(decoded) != x:",
                '        raise ValueError("Non-canonical encoding")',
            ]
            rhs = "decoded"
        elif step.op == "reverse":
            rhs = "x[::-1]"
        elif step.value == "key":
            rhs = "bytes(b ^ key[i % len(key)] for i, b in enumerate(x))"
        else:
            rhs = f"bytes({expression(step, 8, 'b')} for b in x)"
        lines.append("    x = " + rhs)
    lines += ["    return x", "", "", 'if __name__ == "__main__":', "    text = sys.stdin.readline().strip()"]
    if chain.width:
        lines += [
            '    base = 0 if text.lower().startswith(("0x", "0b")) else 10',
            f'    print(f"0x{{restore(int(text, base)):0{chain.width // 4}x}}")',
        ]
    else:
        lines.append("    data = bytes.fromhex(text)")
        if required:
            lines.append("    key = bytes.fromhex(sys.stdin.readline())")
        lines.append("    print(restore(data, key).hex())" if required else "    print(restore(data).hex())")
    return "\n".join(lines) + "\n"


def analyze(
    source,
    mode="integer",
    width=8,
    start_line=1,
    architecture="auto",
    target=None,
    key_hex=None,
    language=None,
    swap_arrays=False,
):
    if mode != "assembly" and ("==" in source or "!=" in source or swap_arrays):
        validate_source(source)
        plan = permutation(source, start_line, swap_arrays)
        if plan is not None:
            return plan if target is None else apply_bytes(plan, unhex(target, plan["output_name"]))
        if swap_arrays:
            raise ValueError("Select an indexed array comparison before swapping arrays.")
    chain = parse(source, mode, width, start_line, architecture, language)
    width = chain.width
    required = any(step.value == "key" for step in chain.steps)
    key = unhex(key_hex or "", "Key") if required else b""
    if required and target is not None and not key:
        raise ValueError("Enter the known key in hex or leave output empty to generate a solver only.")
    if key and any(step.op == "aes_gcm" for step in chain.steps) and len(key) not in (16, 24, 32):
        raise ValueError("AES-GCM requires a known key of 16, 24 or 32 bytes.")
    expected = parse_target(target, width) if target is not None else None
    value, trace, nonces = expected, [], {}
    for index in reversed(range(len(chain.steps))):
        direct = chain.steps[index]
        step = inverse(direct, width)
        before = value
        if value is not None:
            if step.op == "open_gcm":
                nonces[index] = value[:12]
            try:
                value = integer(value, step, width) if width else buffer(value, step, key, None)
            except ValueError as error:
                raise ValueError(f"Line {step.line}: {error}") from None
        trace.append(
            {
                "line": direct.line,
                "address": direct.address,
                "forward": describe(direct),
                "inverse": describe(step),
                "before": format_value(before, width),
                "after": format_value(value, width),
            }
        )
    if value is not None:
        replay = value
        for i, step in enumerate(chain.steps):
            replay = integer(replay, step, width) if width else buffer(replay, step, key, nonces.get(i))
        if replay != expected:
            raise ValueError("Forward replay differs from the supplied output. Check the format and padding.")
    return {
        "input_name": chain.start,
        "output_name": chain.end,
        "width": width,
        "trace": trace,
        "requires_key": required,
        "verified": value is not None,
        "value": format_value(value, width),
        "target": format_value(expected, width),
        "code": generate(chain, required),
    }

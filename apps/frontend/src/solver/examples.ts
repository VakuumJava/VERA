import {
  type Draft,
  type Fragment,
  type Language,
  type Selection,
  type Width,
  hasArrayChecks,
} from "../lib/solver";

export const languages: Record<
  Language,
  {
    name: string;
    ext: string;
    description: string;
    sample: string;
    filename?: string;
    libraries: string[];
  }
> = {
  python: {
    name: "Python 3",
    ext: "py",
    description: "Standard library, Z3, PyCryptodome and VERA byte helpers.",
    libraries: [
      "from vera import rol, ror, xor_bytes, add8, sub8, rol8, ror8",
      "from vera import aes_gcm_encrypt, aes_gcm_decrypt",
      "import z3",
      "from Crypto.Cipher import AES",
      "import base64, binascii, struct",
    ],
    sample: `from vera import rol

# Select the three operations and open REIT.
x = int(input(), 0)

x ^= 0x5a
x = rol(x, 3)
x = (x + 0x17) & 0xff

print(f"0x{x:02x}")
`,
  },
  c: {
    name: "C17",
    ext: "c",
    description:
      "GCC, libc, libm and the VERA header. Byte helpers use uint8_t.",
    libraries: [
      '#include "vera.h"',
      "#include <stdint.h>",
      "#include <math.h>",
      "#include <string.h>",
    ],
    sample: `#include <stdio.h>
#include <stdlib.h>
#include "vera.h"

int main(void) {
    char text[64];
    if (!fgets(text, sizeof text, stdin)) return 1;
    uint8_t x = (uint8_t)strtoul(text, NULL, 0);
    x ^= 0x5a;
    x = rol8(x, 3);
    x += 0x17;
    printf("0x%02x\\n", x);
    return 0;
}
`,
  },
  cpp: {
    name: "C++20",
    ext: "cpp",
    description: "G++, C++20 STL, bit operations and the VERA header.",
    libraries: [
      "#include <bit>",
      "#include <vector>",
      "#include <algorithm>",
      '#include "vera.h"',
    ],
    sample: `#include <iostream>
#include <iomanip>
#include "vera.h"

int main() {
    unsigned input;
    if (!(std::cin >> std::setbase(0) >> input)) return 1;
    uint8_t x = input;
    x ^= 0x5a;
    x = rol8(x, 3);
    x += 0x17;
    std::cout << "0x" << std::hex << +x << '\\n';
}
`,
  },
  rust: {
    name: "Rust",
    ext: "rs",
    description: "Rust 2021 edition with std and a bundled vera module.",
    libraries: [
      "mod vera;",
      "use std::io::{self, Read};",
      "use std::collections::HashMap;",
    ],
    sample: `mod vera;

fn main() {
    let mut input = String::new();
    std::io::stdin().read_line(&mut input).unwrap();
    let s = input.trim().trim_start_matches("0x");
    let mut x = u8::from_str_radix(s, 16).expect("hex byte");
    x ^= 0x5a;
    x = vera::rol8(x, 3);
    x = x.wrapping_add(0x17);
    println!("0x{x:02x}");
}
`,
  },
  javascript: {
    name: "JavaScript",
    ext: "js",
    description:
      "Node.js, Buffer, crypto and the local VERA module. CommonJS scripts.",
    libraries: [
      'const { rol8, ror8, xorBytes } = require("./vera");',
      'const crypto = require("crypto");',
      'const input = require("fs").readFileSync(0, "utf8");',
    ],
    sample: `const { rol8 } = require("./vera");
const input = require("fs").readFileSync(0, "utf8");
let x = Number(input.trim());

x ^= 0x5a;
x = rol8(x, 3);
x = (x + 0x17) & 0xff;

console.log("0x" + x.toString(16));
`,
  },
  java: {
    name: "Java",
    ext: "java",
    filename: "Main.java",
    description:
      "OpenJDK 17+ source mode with java.util, java.nio and javax.crypto. Put main in the first class.",
    libraries: [
      "import java.util.HexFormat;",
      "import java.nio.ByteBuffer;",
      "import java.math.BigInteger;",
      "import javax.crypto.Cipher;",
    ],
    sample: `import java.util.HexFormat;
import java.util.Scanner;

class Main {
    public static void main(String[] args) {
        var input = new Scanner(System.in);
        int x = Integer.decode(input.next()) & 255;
        x ^= 0x5a;
        x = ((x << 3) | (x >> 5)) & 255;
        x = (x + 0x17) & 255;
        System.out.println("0x" + HexFormat.of().toHexDigits((byte)x));
    }
}
`,
  },
  lua: {
    name: "Lua 5.4",
    ext: "lua",
    description:
      "Lua 5.4, string.pack, string.unpack and the local vera helpers.",
    libraries: [
      'local vera = require("vera")',
      "local byte, char = string.byte, string.char",
    ],
    sample: `local vera = require("vera")
local x = assert(tonumber(io.read("*l")))

x = x ~ 0x5a
x = vera.rol8(x, 3)
x = (x + 0x17) & 0xff

print(string.format("0x%02x", x))
`,
  },
};
export const languageIds = Object.keys(languages) as Language[];
export const limit = 128 * 1024;

export function sample(language: Language, blank = false): Draft {
  const info = languages[language];
  return {
    language,
    name: info.filename ?? (blank ? "scratch." : "solver.") + info.ext,
    source: blank ? "" : info.sample,
    stdin: blank ? "" : "0x41\n",
  };
}

export const pythonRecipes: Draft[] = [
  {
    name: "bytes.py",
    language: "python",
    stdin: "56 45 52 41\n",
    source: `from vera import xor_bytes, rol8, ror8

data = bytes.fromhex(input())
print("Text:", data.decode("utf-8", errors="replace"))
print("Little endian:", int.from_bytes(data, "little"))
print("Big endian:", int.from_bytes(data, "big"))

mixed = rol8(xor_bytes(data, 0x5a), 3)
print("Mixed:", mixed.hex(" "))
assert xor_bytes(ror8(mixed, 3), 0x5a) == data
`,
  },
  {
    name: "word_z3.py",
    language: "python",
    stdin: "0xef\n",
    source: `import z3

out = int(input(), 0)
x = z3.BitVec("x", 8)
s = z3.Solver()
s.set(timeout=2000)
s.add(z3.RotateLeft(x ^ 0x5a, 3) + 0x17 == out)

if s.check() == z3.sat:
    print(hex(s.model()[x].as_long()))
else:
    print(s.check())
`,
  },
  {
    name: "known_key.py",
    language: "python",
    stdin: "56455241\n",
    source: `from vera import aes_gcm_encrypt, aes_gcm_decrypt
from vera import xor_bytes, rol8

# Example key only. Each run creates a fresh nonce.
key = bytes(range(16))
x = bytes.fromhex(input())

x = xor_bytes(x, 0x5a)
x = aes_gcm_encrypt(x, key)
x = rol8(x, 3)
x = x[::-1]

print(x.hex())
`,
  },
];

export const examples: Record<string, Fragment> = {
  indexed: {
    source:
      "if ((row[0] == palette[2] && row[1] == palette[0]) &&\n    (row[2] == palette[4] && row[3] == palette[3]) &&\n    (row[4] == palette[5] && row[5] == palette[1])) {\n    return 0;\n}",
    startLine: 1,
    mode: "bytes",
    width: 8,
    language: "c",
    architecture: "auto",
    target: "452156415221",
    key: "",
    origin: "Example · Array checks",
  },
  word: {
    source: "x ^= 0x5a\nx = rol(x, 3)\nx = (x + 0x17) & 0xff",
    startLine: 1,
    mode: "integer",
    width: 8,
    architecture: "auto",
    target: "0xef",
    key: "",
    origin: "Example · 8-bit word",
  },
  keyed: {
    source:
      "x = xor_bytes(x, 0x5a)\nx = aes_gcm_encrypt(x, key)\nx = rol8(x, 3)\nx = x[::-1]",
    startLine: 1,
    mode: "bytes",
    width: 8,
    architecture: "auto",
    target: "27939ba5d678586067a87055d6f74232a5588946d8d0c8c0b8b0a8a098908880",
    key: "000102030405060708090a0b0c0d0e0f",
    origin: "Example · AES-GCM",
  },
  listing: {
    source: "mov eax, edi\nxor eax, 0x538a9f3d\nrol eax, 5\nadd eax, 0x11\nret",
    startLine: 1,
    mode: "assembly",
    width: 32,
    architecture: "intel",
    target: "0x7153ef9b",
    key: "",
    origin: "Example · x86",
  },
};

export function fromSelection(part: Selection, file: Draft): Fragment {
  const width = part.source.match(/\buint(8|16|32|64)_t\b/)?.[1];
  const bytes =
    hasArrayChecks(part.source) ||
    /\b(bytes|bytearray|xor_bytes|add8|sub8|aes_gcm_encrypt|hexlify|b64encode)\s*\(|\[\s*::\s*-1\s*\]/.test(
      part.source,
    ) ||
    (file.language === "python" && /\b(ro[lr]8)\s*\(/.test(part.source));
  return {
    ...part,
    language: file.language,
    mode: bytes ? "bytes" : "integer",
    width: Number(width || 8) as Width,
    architecture: "auto",
    target: "",
    key: "",
    origin: file.name,
  };
}

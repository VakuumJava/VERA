import { describe, expect, it } from "vitest";
import {
  isCall,
  isConditional,
  isJump,
  isReturn,
  mnemonicOf,
  tokenizeAsm,
} from "./asm";

const kinds = (text: string) =>
  tokenizeAsm(text)
    .filter((t) => t.text.trim())
    .map((t) => [t.text.trim(), t.kind]);

describe("assembly tokens", () => {
  it("keeps every character of the source line", () => {
    for (const text of [
      "mov     rax, qword ptr [rbp-0x18] ; saved",
      'lea rdi, aHello ; "Hello; world"',
      "LDR X0, [SP,#0x10+var_8]",
      "call    std::vector<int>::push_back",
      "",
    ])
      expect(
        tokenizeAsm(text)
          .map((t) => t.text)
          .join(""),
      ).toBe(text);
  });
  it("separates registers, numbers, sizes and symbols", () => {
    expect(kinds("xor eax, dword ptr [r8d+0x5a]")).toEqual([
      ["xor", "mnemonic"],
      ["eax", "register"],
      [",", "plain"],
      ["dword", "size"],
      ["ptr", "size"],
      ["[", "plain"],
      ["r8d", "register"],
      ["+", "plain"],
      ["0x5a", "number"],
      ["]", "plain"],
    ]);
    expect(kinds("call sub_1020")).toEqual([
      ["call", "call"],
      ["sub_1020", "symbol"],
    ]);
    expect(kinds("jz short loc_1445")[0]).toEqual(["jz", "jump"]);
    expect(kinds("rep movsb")).toEqual([
      ["rep", "mnemonic"],
      ["movsb", "mnemonic"],
    ]);
  });
  it("classifies control flow on x86 and ARM64", () => {
    expect(
      ["jz", "jne", "B.EQ", "CBZ", "tbnz", "loop"].every(isConditional),
    ).toBe(true);
    expect(["jmp", "b", "br", "bl", "call"].some(isConditional)).toBe(false);
    expect(["jmp", "b", "br", "jb"].every(isJump)).toBe(true);
    expect(["call", "bl", "blr"].every(isCall)).toBe(true);
    expect(["ret", "retn", "RET"].every(isReturn)).toBe(true);
    expect(mnemonicOf("bnd jmp cs:off_3FA8")).toBe("jmp");
  });
});

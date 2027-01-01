import { useWorkspace } from "./store";
import type {
  Address,
  Architecture,
  CodeToken,
  FunctionDetail,
  Pipeline,
  PipelineResult,
} from "./types";
import { notify } from "./notice";

export type Language =
  | "python"
  | "c"
  | "cpp"
  | "rust"
  | "javascript"
  | "lua"
  | "java";
export type Width = 8 | 16 | 32 | 64;
export type ReitMode = "integer" | "bytes" | "assembly";
export type Expected = { mode: "hex" | "text"; value: string };
export interface Draft {
  name: string;
  language: Language;
  source: string;
  stdin: string;
  expected?: Expected;
  // Preserve the array name and original requirement across edits to a REIT tab.
  referenceInput?: {
    name: string;
    bytes: number;
    source: string;
    lookup?: {
      binaryId: string;
      fragment: string;
      startLine: number;
      swapArrays: boolean;
      language?: Language;
    };
  };
  referenceOrigin?: string;
  // Only in memory, submitted separately on line 2 when Run is pressed.
  key?: string;
}
export interface Selection {
  source: string;
  startLine: number;
}
export interface SourceRange {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}
export interface AssemblyRange {
  anchor: Address;
  cursor: Address;
}
export interface Fragment extends Selection {
  language?: Language;
  mode: ReitMode;
  width: Width;
  architecture: Architecture;
  target: string;
  fromStdout?: boolean;
  key: string;
  origin: string;
  swapArrays?: boolean;
  reference?: "manual" | { binaryId: string };
  listing?: {
    binaryId: string;
    functionAddress: Address;
  } & (
    | { pane: "decompiler"; range: SourceRange; fromRead?: boolean }
    | { pane: "assembly"; range: AssemblyRange }
  );
}
export interface Inverse {
  input_name: string;
  output_name: string;
  width: Width | null;
  value: string | null;
  target: string | null;
  requires_key: boolean;
  verified: boolean;
  code: string;
  permutation?: {
    order: number[];
    lookup_error?: string;
    origin?: {
      kind: "raw" | "symbol";
      binary: string;
      section: string;
      address: Address;
      offset: Address;
    };
  };
  trace: {
    line: number;
    column?: number;
    end_line?: number;
    end_column?: number;
    address: string | null;
    forward: string;
    inverse: string;
    before: string | null;
    after: string | null;
  }[];
}

// A hint for the UI only. The analysis worker checks the complete expression.
export function hasArrayChecks(text: string) {
  if (
    text.length > 8192 ||
    (!text.includes("==") && !text.includes("!=")) ||
    !text.includes("[")
  )
    return false;
  const code = text.replace(
    /\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g,
    " ",
  );
  return /\][\s)]*(?:==|!=)[\s(]*[A-Za-z_]\w*\s*\[/.test(code);
}

export function comparisonAt(
  trace: Inverse["trace"],
  { line, column }: { line: number; column: number },
) {
  return trace.findIndex(
    (s) =>
      (line > s.line || (line === s.line && column >= (s.column ?? 1))) &&
      (line < (s.end_line ?? s.line) ||
        (line === (s.end_line ?? s.line) &&
          column < (s.end_column ?? Infinity))),
  );
}
export type SolverTransfer =
  | { kind: "editor"; file?: Draft }
  | { kind: "reit"; fragment?: Fragment };

export function toSolver(file: Draft) {
  useWorkspace
    .getState()
    .set({ view: "solver", solverRequest: { kind: "editor", file } });
}
export function fragmentLimit(source: string, target = "", key = "") {
  if (source.length > 8192 || source.split("\n").length > 256)
    return "Select up to 8,192 characters and 256 lines for REIT.";
  if (target.trim().length > 16384)
    return "Known output can contain up to 16,384 characters.";
  if (key.trim().length > 512) return "Use a hex key of up to 512 characters.";
  return null;
}
export function arrayFragment(
  fn: Pick<FunctionDetail, "pseudocode" | "name" | "address">,
  binaryId: string,
  fromRead = false,
): Fragment | null {
  if (fn.pseudocode.length > 8192 || !hasArrayChecks(fn.pseudocode))
    return null;
  const source = fn.pseudocode.trimEnd();
  if (fragmentLimit(source)) return null;
  const rows = source.split("\n");
  return {
    source,
    startLine: 1,
    origin: fn.name + " · RAW",
    mode: "bytes",
    language: "c",
    architecture: "auto",
    width: 8,
    key: "",
    target: "",
    listing: {
      pane: "decompiler",
      binaryId,
      functionAddress: fn.address,
      fromRead,
      range: {
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: rows.length,
        endColumn: (rows.at(-1)?.length ?? 0) + 1,
      },
    },
  };
}

export function toReit(
  selection: Selection,
  origin: string,
  overrides: Partial<Fragment> = {},
) {
  const notice = fragmentLimit(selection.source);
  if (notice) {
    notify(notice);
    return;
  }
  const indexed =
    overrides.mode !== "assembly" && hasArrayChecks(selection.source);
  useWorkspace.getState().set({
    view: "solver",
    solverRequest: {
      kind: "reit",
      fragment: {
        mode: "integer",
        width: 8,
        architecture: "auto",
        target: "",
        key: "",
        origin,
        ...selection,
        ...overrides,
        ...(indexed ? { mode: "bytes" as const } : {}),
      },
    },
  });
}

// A source selection can cut off the first or last expression. Only offer a
// width if all the variables actually touched by it agree on a known size.
export function selectedWidth(
  tokens: CodeToken[],
  range: SourceRange,
  nodes?: ReadonlyMap<string, { size: number }>,
): Width | undefined {
  let size: number | undefined;
  for (const token of tokens) {
    if (
      token.kind !== "variable" ||
      token.line < range.startLineNumber ||
      token.line > range.endLineNumber ||
      (token.line === range.startLineNumber &&
        token.end_column <= range.startColumn) ||
      (token.line === range.endLineNumber && token.column >= range.endColumn)
    )
      continue;
    const valueSize = token.value_id
      ? nodes?.get(token.value_id)?.size
      : undefined;
    if (token.size && valueSize && token.size !== valueSize) return;
    const bytes = valueSize ?? token.size;
    if (!bytes || (size !== undefined && bytes !== size)) return;
    size = bytes;
  }
  if (size && [1, 2, 4, 8].includes(size)) return (size * 8) as Width;
}

export function selectionOf(el: HTMLTextAreaElement | null): Selection | null {
  if (!el || el.selectionEnd === el.selectionStart) return null;
  const source = el.value.slice(el.selectionStart, el.selectionEnd);
  if (!source.trim()) return null;
  return {
    source,
    startLine: el.value.slice(0, el.selectionStart).split("\n").length,
  };
}

// The application emits these signatures from the fixed-width arithmetic IR.
// Never manufacture an input if the user has not given one yet.
export function expressionFile(
  source: string,
  name: string,
  values: string[] = [],
): Draft {
  if (name.endsWith(".py"))
    return { name, language: "python", source, stdin: "" };
  const signature = source.match(/\bcompute\(([^()]*)\)\s*\{/);
  const widths = Array.from(
    signature?.[1].matchAll(/\buint(8|16|32|64)_t\b/g) ?? [],
    (m) => m[1],
  );
  const args = widths.map((_, i) => "arg" + i);
  const reader = widths.length
    ? `
#include <errno.h>
#include <stdlib.h>
#include <string.h>

static int read_word(uint64_t *out, uint64_t max) {
    char text[80], *end;
    if (scanf("%79s", text) != 1 || strlen(text) == 79) return 0;
    const char *digits = text;
    int base = 10;
    if (text[0] == '0') {
        if (text[1] == 'x' || text[1] == 'X') base = 16;
        if (text[1] == 'b' || text[1] == 'B') base = 2;
        if (base != 10) digits += 2;
    }
    if (*digits == '-' || *digits == '+' || (*digits == '0' && (digits[1] == 'x' || digits[1] == 'X'))) return 0;
    errno = 0;
    uint64_t n = strtoull(digits, &end, base);
    if (errno || end == digits || *end || n > max) return 0;
    *out = n;
    return 1;
}
`
    : "";
  const harness = signature
    ? `
#include <stdio.h>
${reader}
int main(void) {
${args
  .map(
    (arg, i) => `    uint64_t ${arg};
    if (!read_word(&${arg}, UINT${widths[i]}_MAX)) {
        fputs("Argument ${i + 1} must be an unsigned ${widths[i]}-bit decimal, 0x hex or 0b binary value.\\n", stderr);
        return 1;
    }
`,
  )
  .join(
    "",
  )}    printf("0x%llx\\n", (unsigned long long)compute(${args.join(", ")}));
    return 0;
}
`
    : "";
  return {
    name,
    language: "c",
    source: source + harness,
    stdin: values.length === args.length ? values.join(" ") : "",
  };
}

const main = {
  python: `
if __name__ == "__main__":
    import sys
    data = bytes.fromhex(sys.stdin.read())
    print(vera_inverse(data).hex())
`,
  rust: `
fn main() {
    use std::io::Read;
    let mut text = String::new();
    std::io::stdin().read_to_string(&mut text).unwrap();
    let hex = text.split_whitespace().collect::<String>();
    assert!(hex.is_ascii() && hex.len() % 2 == 0, "Expected hex byte pairs");
    let data = (0..hex.len()).step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i+2], 16).expect("Invalid hex"))
        .collect::<Vec<u8>>();
    for b in vera_inverse(&data).unwrap() { print!("{:02x}", b); }
    println!();
}
`,
  c: `
#include <stdio.h>
#include <ctype.h>
#include <stdlib.h>

int main(void) {
    uint8_t data[65536];
    size_t n = 0;
    int a, b;
    while ((a = getchar()) != EOF) {
        if (isspace(a)) continue;
        b = getchar();
        if (!isxdigit(a) || !isxdigit(b) || n >= sizeof data) {
            fputs("Expected hex byte pairs.\\n", stderr);
            return 1;
        }
        char pair[] = {(char)a, (char)b, 0};
        data[n++] = (uint8_t)strtoul(pair, NULL, 16);
    }
    if (!vera_inverse(data, n)) {
        fputs("Unexpected data length.\\n", stderr);
        return 1;
    }
    for (size_t i = 0; i < n; ++i) printf("%02x", data[i]);
    putchar('\\n');
    return 0;
}
`,
};
export function pipelineFile(
  { language, data }: Pick<Pipeline, "language" | "data">,
  result: PipelineResult,
): Draft {
  const ext = { python: "py", c: "c", rust: "rs" }[language];
  return {
    name: "vera_inverse." + ext,
    language,
    source: result.code + main[language],
    stdin: result.forward,
    // The generated inverse consumes forward(data), so the reference is data.
    // result.inverse is a different experiment performed on the original bytes.
    expected: result.input_round_trip
      ? { mode: "hex", value: data.replace(/\s/g, "") }
      : undefined,
  };
}

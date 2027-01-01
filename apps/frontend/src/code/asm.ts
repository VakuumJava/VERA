// Tokens for one line of IDA disassembly. This only colours text that IDA
// already produced: it never decodes bytes or guesses operands.
export type AsmKind =
  | "mnemonic"
  | "jump"
  | "call"
  | "return"
  | "register"
  | "number"
  | "symbol"
  | "string"
  | "size"
  | "comment"
  | "plain";
export interface AsmToken {
  text: string;
  kind: AsmKind;
}

const prefix =
  /^(?:rep(?:e|ne|z|nz)?|lock|bnd|notrack|xacquire|xrelease|data16)$/i;
const register = new RegExp(
  "^(?:" +
    [
      "[re]?(?:ax|bx|cx|dx|si|di|bp|sp|ip)",
      "[abcd][lh]|[sd]il|[sb]pl",
      "r(?:[89]|1[0-5])[bwd]?",
      "[xyz]mm(?:[12]?\\d|3[01])|mm[0-7]|k[0-7]|st(?:\\([0-7]\\))?",
      "[cdefgs]s|[cd]r\\d{1,2}",
      "[xw](?:[12]?\\d|30)|[xw]zr|[xw]?sp|lr|pc|fp|nzcv",
      "[bhsdqv](?:[12]?\\d|3[01])(?:\\.\\d*[bhsd])?",
      "r(?:\\d|1[0-5])",
    ].join("|") +
    ")$",
  "i",
);
const size =
  /^(?:byte|word|dword|qword|xmmword|ymmword|zmmword|oword|tbyte|fword|ptr|short|near|far|offset|cs|ds|es|fs|gs|ss|lsl|lsr|asr|ror|uxtw|sxtw|uxtb|sxtb|uxth|sxth|sxtx|uxtx)$/i;

export const isReturn = (mnemonic: string) =>
  /^(?:ret[nfq]?|retaa|retab|iret[dq]?|eret|sysret|sysexit)$/i.test(mnemonic);
export const isCall = (mnemonic: string) =>
  /^(?:call|bl|blr|blraa|blrab|blx|syscall|svc|int)$/i.test(mnemonic);
export const isConditional = (mnemonic: string) =>
  /^(?:j(?!mp)[a-z]+|loop(?:n?[ez])?|b\.[a-z]+|cbn?z|tbn?z|b(?:eq|ne|cs|cc|hs|lo|mi|pl|vs|vc|hi|ls|ge|lt|gt|le))$/i.test(
    mnemonic,
  );
export const isJump = (mnemonic: string) =>
  isConditional(mnemonic) || /^(?:jmp|b|br|braa|brab|bx)$/i.test(mnemonic);

export function mnemonicOf(text: string) {
  const words = text.trim().split(/\s+/);
  return words.find((word) => !prefix.test(word)) ?? "";
}

const lexer =
  /(\s+)|(;.*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|(#?-?(?:0x[0-9a-f]+|\d[0-9a-f]*h?)\b)|([A-Za-z_?$@.][\w?$@.]*(?:::[\w?$@.~]+)*)|(.)/gi;

export function tokenizeAsm(text: string): AsmToken[] {
  const tokens: AsmToken[] = [];
  let named = false;
  const push = (value: string, kind: AsmKind) => {
    const last = tokens.at(-1);
    if (kind === "plain" && last?.kind === "plain") last.text += value;
    else tokens.push({ text: value, kind });
  };
  for (const match of text.matchAll(lexer)) {
    const [value, space, comment, quote, number, word] = match;
    if (space) push(value, "plain");
    else if (comment) push(value, "comment");
    else if (quote) push(value, "string");
    else if (number) push(value, "number");
    else if (word) {
      if (!named) {
        if (prefix.test(word)) push(value, "mnemonic");
        else {
          named = true;
          push(
            value,
            isReturn(word)
              ? "return"
              : isCall(word)
                ? "call"
                : isJump(word)
                  ? "jump"
                  : "mnemonic",
          );
        }
      } else if (register.test(word)) push(value, "register");
      else if (size.test(word)) push(value, "size");
      else push(value, "symbol");
    } else push(value, "plain");
  }
  return tokens;
}

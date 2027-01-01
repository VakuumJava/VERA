// Embed the same first-party files the local runner mounts. Export remains
// available when this machine lacks a runtime or is completely offline.
import python from "../../../../services/analysis/vera/kit/vera.py?raw";
import header from "../../../../services/analysis/vera/kit/vera.h?raw";
import rust from "../../../../services/analysis/vera/kit/vera.rs?raw";
import javascript from "../../../../services/analysis/vera/kit/vera.js?raw";
import lua from "../../../../services/analysis/vera/kit/vera.lua?raw";
import type { Language } from "../lib/solver";

const c = { name: "vera.h", source: header };
export const helpers: Partial<
  Record<Language, { name: string; source: string }>
> = {
  python: { name: "vera.py", source: python },
  c,
  cpp: c,
  rust: { name: "vera.rs", source: rust },
  javascript: { name: "vera.js", source: javascript },
  lua: { name: "vera.lua", source: lua },
};

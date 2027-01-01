export type Address = `0x${string}`;
export interface Engine {
  id: string;
  name: string;
  version: string | null;
  status: "available" | "unavailable" | "planned";
  capabilities: string[];
  install: string;
}
export interface FunctionInfo {
  address: Address;
  name: string;
  original_name?: string;
  decompile_error?: string | null;
  size: number;
  external: boolean;
  signature?: string;
  source: string;
}
export interface Section {
  name: string;
  address: Address;
  offset: Address;
  size: number;
  file_size: number;
  mapped: boolean;
  rva: Address | null;
  entropy: number;
  flags: string;
  unusual: boolean;
}
export interface BinaryString {
  offset: Address;
  address: Address | null;
  value: string;
  encoding: string;
}
export interface BinaryMetadata {
  format: string;
  architecture: string;
  bits: number;
  endianness: string;
  entrypoint: Address;
  imagebase: Address;
  original_imagebase: Address;
  entropy: number;
  sections: Section[];
  imports: { name: string; address: Address }[];
  exports: { name: string; address: Address }[];
  functions: FunctionInfo[];
  strings: BinaryString[];
  strings_truncated: boolean;
  debug_symbols: boolean;
  protections: Record<string, string | boolean>;
  entropy_map: { offset: Address; size: number; entropy: number }[];
  source: string;
  detection: { status: string; message: string; result?: unknown } | null;
}
export interface BinaryInfo {
  id: string;
  project_id: string;
  name: string;
  sha256: string;
  size: number;
  status: string;
  metadata: BinaryMetadata | null;
  error: string | null;
  needs_preparation?: boolean;
  preparation?: {
    total: number;
    prepared: number;
    failed: number;
    external: number;
    lines: number;
  } | null;
}
export interface Project {
  id: string;
  name: string;
  created: number;
  binary_count?: number;
  layout?: Record<string, unknown>;
  binaries?: BinaryInfo[];
}
export type CompactProject = Omit<Project, "binaries"> & {
  binaries: (Omit<BinaryInfo, "metadata"> & {
    metadata: Pick<BinaryMetadata, "format"> | null;
  })[];
};
export interface Instruction {
  address: Address;
  bytes: string;
  mnemonic: string;
  text: string;
  pcode: { opcode: string; text: string }[];
}
export interface Operand {
  id: string;
  text: string;
  size: number;
  constant: string | null;
  space: string;
  parameter_index?: number | null;
  symbol_id?: string | null;
  data_type?: string | null;
}
export interface Operation {
  id: string;
  address: Address;
  block: string;
  opcode: string;
  inputs: Operand[];
  output: Operand | null;
  callee?: (FunctionInfo & { call_target: Address }) | null;
  original_id?: string | null;
  function_address?: Address;
  function_name?: string;
  context_id?: string;
  synthetic?: boolean;
  parameter?: { index: number; name: string; type: string; size: number };
  binding?: Operand;
}
export interface GraphEdge {
  source: string;
  target: string;
  label?: string;
  kind?: string;
  variable?: string;
}
export interface CFG {
  nodes: {
    id: string;
    address: Address;
    end: Address;
    label: string;
    instructions: Instruction[];
  }[];
  edges: GraphEdge[];
}
export interface Xref {
  from: Address;
  to: Address;
  name: string;
  type: string;
  direction: string;
  function_address?: Address | null;
}
export interface Annotation {
  address: Address;
  name: string | null;
  comment: string;
  bookmark: boolean;
  color?: MarkColor | null;
}
export type MarkColor = "red" | "amber" | "green" | "blue" | "violet";
export interface FunctionDetail extends FunctionInfo {
  // Listed under the reader's own types.
  typed?: boolean;
  parameters?: {
    index: number;
    name: string;
    size: number;
    type: string;
    symbol_id?: string | null;
  }[];
  pseudocode: string;
  instructions: Instruction[];
  operations: Operation[];
  cfg: CFG;
  xrefs: Xref[];
  line_map: CodeToken[];
  values: Record<string, ValueFact>;
  return_source?: ScalarSource | { reason: string };
  language: string;
  imagebase: Address;
  source: string;
  warnings: string[];
  annotation: Annotation | null;
}
export interface Finding {
  id: string;
  address: Address;
  operation: string;
  width: number;
  constants: string[];
  status: string;
  evidence: string;
  explanation: string;
  assumptions: string;
}
export interface Simplification {
  id: string;
  address: Address;
  before: string;
  after: string;
  verification: string;
  width: number;
  method?: string;
  explanation: string;
  assumptions: string[];
}
export interface OpaquePredicate {
  id: string;
  address: Address;
  block: string;
  condition: string;
  width: number;
  condition_value: "zero" | "nonzero";
  taken: string | string[];
  dead_blocks: string[];
  verification: string;
  evidence: string;
  explanation: string;
  assumptions: string[];
}
export interface UnreachableBlock {
  block: string;
  address: Address;
  end?: Address;
  instructions: number;
  reason: string;
}
export interface StateMachine {
  kind: string;
  block: string;
  address: Address;
  variable: string;
  states: string[];
  comparisons: { address: Address; operator: string; value: string }[];
  transitions?: { value: string; address: Address; block?: string }[];
  verification: string;
  explanation: string;
  assumptions: string[];
}
export interface Intelligence {
  findings: Finding[];
  simplifications: Simplification[];
  opaque_predicates?: OpaquePredicate[];
  unreachable_blocks?: UnreachableBlock[];
  state_machines?: StateMachine[];
  limits?: string[];
  data_flow: { nodes: Operation[]; edges: GraphEdge[] };
  explanation: string;
  source: string;
}
export interface Slice {
  target: string;
  direction: string;
  operations: Operation[];
  edges: GraphEdge[];
  addresses: Address[];
  included: number;
  total: number;
  scope: string;
  verification: string;
  assumptions: string[];
  unknown_memory: boolean;
  root_address?: Address;
  functions?: {
    context_id: string;
    address: Address;
    name: string;
    call_site: Address | null;
    caller_name: string | null;
    included: number;
    total: number;
    parameters: { index: number; name: string }[];
    memory_effects: string;
  }[];
  boundaries?: {
    operation_id: string;
    address: Address;
    function_address: Address;
    function_name: string;
    callee: string;
    reason: string;
  }[];
}
export interface Job {
  id: string;
  binary_id: string;
  kind: string;
  status: string;
  message: string;
  progress: number;
  details?: {
    done: number;
    total: number;
    reused: number;
    failed: number;
    current?: string;
  } | null;
  created: number;
}
export type TransformKind =
  | "xor"
  | "add"
  | "sub"
  | "not"
  | "rol"
  | "ror"
  | "reverse"
  | "permutation"
  | "lookup";
export interface Transform {
  op: TransformKind;
  value: number;
  table: number[];
}
export interface PipelineOrigin {
  kind: "scalar" | "buffer";
  binary_sha256: string;
  binary_name: string;
  function_address: Address;
  function_name: string;
  operation_id: string | null;
}
export interface Pipeline {
  operations: Transform[];
  data: string;
  language: "python" | "c" | "rust";
  origin?: PipelineOrigin | null;
  table_text?: string[];
}
export interface PipelineResult {
  forward: string;
  inverse: string;
  stages: string[];
  inverse_stages: string[];
  inverse_operations: Transform[];
  verification: {
    status: string;
    proofs: { step: number; method: string; result: string; domain: string }[];
    round_trip: boolean;
    tested_bytes: number;
    scope: string;
  };
  input_round_trip: boolean;
  code: string;
  language: string;
}

export type ValueStatus =
  | "constant"
  | "computed"
  | "argument"
  | "unknown"
  | "merge"
  | "call"
  | "memory"
  | "address"
  | "dependent";
export interface ValueFact {
  status: ValueStatus;
  value: string | null;
  expression: string | null;
  reason?: string;
  inputs: string[];
}
export interface CodeToken {
  line: number;
  column: number;
  end_column: number;
  address: Address | null;
  operation_id: string | null;
  text: string;
  kind:
    | "syntax"
    | "keyword"
    | "type"
    | "literal"
    | "variable"
    | "function"
    | "comment";
  role?: "read" | "write" | "reference" | "declaration";
  value_id?: string;
  symbol_id?: string | null;
  size?: number;
  data_type?: string;
}
export interface Inspection {
  valueId?: string;
  token?: CodeToken;
  label?: string;
  calculator?: "solve" | "evaluate";
}
export interface Calculation {
  value_id: string;
  inputs: Record<string, string>;
  target?: string;
}
export interface ValueSample {
  inputs: Record<string, string>;
  value: string;
  trace: {
    id: string;
    operation_id: string;
    address: Address | null;
    line: number | null;
    opcode: string;
    value: string;
    width: number;
  }[];
}
export interface ScalarSource {
  code: string;
  header: string;
  value_id: string;
  result: string;
  statements: {
    name: string;
    value_id: string;
    operation_id: string;
    address: Address;
    text: string;
  }[];
  arguments: { name: string; id: string; label: string; width: number }[];
  operations: { id: string; address: Address }[];
}
export interface CalculationResult {
  status: "evaluated" | "sat" | "unsat" | "unknown";
  width: number;
  solutions: ValueSample[];
  complete: boolean;
  reason: string | null;
  code: string;
  c_code?: string;
  c_error?: string;
  arguments: { id: string; name: string; label: string; width: number }[];
  scope: string;
}
export interface ValueProgram {
  operations: Pick<Operation, "id" | "opcode" | "inputs" | "output">[];
  values: Record<string, ValueFact>;
}
export type Architecture = "auto" | "intel" | "arm64" | "att";
export interface Translation extends ValueProgram {
  architecture: Exclude<Architecture, "auto">;
  width: number;
  header: string;
  code: string;
  output: Operand;
  returned: boolean;
  warnings: string[];
  listing: {
    line: number;
    address: Address | null;
    register: string;
    name: string;
    expression: string;
    value_id: string;
  }[];
  calculation?: CalculationResult;
}
export interface ListingHit {
  address: Address | null;
  line?: number;
  column?: number;
  end_column?: number;
  offset?: Address;
  length?: number;
  text: string;
  symbol: string;
  function_name: string | null;
  function_address: Address | null;
}
export interface ListingResults {
  items: ListingHit[];
  failed?: number;
  query: string;
  scanned: number;
  next: string | null;
}

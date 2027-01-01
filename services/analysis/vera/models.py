from typing import Annotated, Literal
from pydantic import BaseModel, Field, ConfigDict


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ProjectCreate(Model):
    name: str = Field(min_length=1, max_length=120)


class Annotation(Model):
    address: str = Field(pattern=r"^0x[0-9a-fA-F]{1,16}$")
    name: str | None = Field(default=None, max_length=120, pattern=r"^[a-zA-Z_][a-zA-Z0-9_]*$")
    comment: str = Field(default="", max_length=10000)
    bookmark: bool = False
    color: Literal["red", "amber", "green", "blue", "violet"] | None = None


HexAddress = Annotated[str, Field(pattern=r"^0x[0-9a-fA-F]{1,16}$")]


class PatchEdit(Model):
    offset: HexAddress
    bytes: str = Field(min_length=2, max_length=524288, pattern=r"^(?:[0-9a-fA-F]{2})+$")


class PatchRequest(Model):
    edits: list[PatchEdit] = Field(min_length=1, max_length=4096)


class CodeRequest(Model):
    address: HexAddress
    text: str | None = Field(default=None, max_length=2000)


class PatternRequest(Model):
    address: HexAddress
    length: int | None = Field(default=None, ge=1, le=256)


class VariableType(Model):
    type: str = Field(min_length=1, max_length=500)
    where: str | None = Field(default=None, max_length=60, pattern=r"^[0-9a-f]+:[rs]-?[0-9]+$")


class UserTypes(Model):
    declarations: str = Field(default="", max_length=65536)
    functions: dict[HexAddress, Annotated[str, Field(min_length=1, max_length=2000)]] = Field(
        default_factory=dict, max_length=2000
    )
    variables: dict[HexAddress, dict[Annotated[str, Field(min_length=1, max_length=200)], VariableType]] = (
        Field(default_factory=dict, max_length=2000)
    )


class VariableName(Model):
    """A display name of one Hex-Rays variable. The listing itself keeps IDA's name."""

    key: str = Field(min_length=1, max_length=400)
    name: str = Field(default="", max_length=64, pattern=r"^(?:[a-zA-Z_][a-zA-Z0-9_]*)?$")


class SliceRequest(Model):
    operation_id: str = Field(max_length=120)
    direction: Literal["backward", "forward"] = "backward"
    scope: Literal["function", "callees"] = "function"
    max_depth: int = Field(default=3, ge=1, le=4)
    max_functions: int = Field(default=12, ge=1, le=16)


class Operand(Model):
    id: str
    text: str
    size: int
    constant: str | None = None
    space: str
    parameter_index: int | None = None
    symbol_id: str | None = None
    data_type: str | None = None


class IROperation(Model):
    id: str
    address: str
    block: str
    opcode: str
    inputs: list[Operand]
    output: Operand | None = None
    callee: dict | None = None


IntegerText = Annotated[str, Field(min_length=1, max_length=68)]


class ValueRequest(Model):
    value_id: str = Field(min_length=1, max_length=160)
    inputs: dict[Annotated[str, Field(max_length=160)], IntegerText] = Field(
        default_factory=dict, max_length=8
    )
    target: IntegerText | None = None


class AssemblyRequest(Model):
    source: str = Field(min_length=1, max_length=16384)
    architecture: Literal["intel", "att", "arm64", "auto"] = "auto"
    calculation: ValueRequest | None = None
    preview: Literal["constant", "example"] | None = None


SolverLanguage = Literal["python", "javascript", "c", "cpp", "rust", "lua", "java"]


class SolverRequest(Model):
    id: str = Field(pattern=r"^[0-9a-f]{32}$")
    language: SolverLanguage
    source: str = Field(min_length=1, max_length=131072)
    stdin: str = Field(default="", max_length=131072)


class ReitOrigin(Model):
    binary_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    function_address: str | None = Field(default=None, pattern=r"^0x[0-9a-fA-F]{1,16}$")
    start_column: int = Field(default=1, ge=1, le=1000000)


class ReitRequest(Model):
    source: str = Field(min_length=1, max_length=8192)
    language: SolverLanguage | None = None
    mode: Literal["integer", "bytes", "assembly"] = "integer"
    width: Literal[8, 16, 32, 64] = 8
    start_line: int = Field(default=1, ge=1, le=1000000)
    architecture: Literal["intel", "att", "arm64", "auto"] = "auto"
    target: str | None = Field(default=None, max_length=16384)
    key_hex: str | None = Field(default=None, max_length=512)
    swap_arrays: bool = False
    origin: ReitOrigin | None = None


class ListingSearch(Model):
    kind: Literal["instruction", "constant", "references", "bytes", "pseudocode"]
    query: str = Field(min_length=1, max_length=256)
    start: str | None = Field(default=None, pattern=r"^0x[0-9a-fA-F]{1,16}$")
    limit: int = Field(default=80, ge=1, le=200)


class CompareRequest(Model):
    other_id: str = Field(pattern=r"^[0-9a-f]{32}$")


class Transform(Model):
    op: Literal["xor", "add", "sub", "not", "rol", "ror", "reverse", "permutation", "lookup"]
    value: int = Field(default=0, ge=0, le=255)
    table: list[int] = Field(default_factory=list, max_length=4096)


class PipelineRequest(Model):
    operations: list[Transform] = Field(max_length=64)
    data: str = Field(default="", max_length=131072)
    language: Literal["python", "c", "rust"] = "python"


class PipelineOrigin(Model):
    kind: Literal["scalar", "buffer"]
    binary_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    binary_name: str = Field(max_length=255)
    function_address: str = Field(pattern=r"^0x[0-9a-fA-F]{1,16}$")
    function_name: str = Field(max_length=512)
    operation_id: str | None = Field(default=None, max_length=120)


class SavedPipeline(PipelineRequest):
    origin: PipelineOrigin | None = None
    table_text: list[Annotated[str, Field(max_length=32768)]] = Field(default_factory=list, max_length=64)


class PipelineDraftUpdate(Model):
    expected_revision: int = Field(ge=0)
    pipeline: SavedPipeline


class LayoutUpdate(Model):
    layout: dict


class DebugCreate(Model):
    binary_id: str = Field(max_length=64)
    environment: Literal["local"]
    consent: bool


class DebugAction(Model):
    action: Literal[
        "launch",
        "attach",
        "pause",
        "continue",
        "step_into",
        "step_over",
        "step_out",
        "step_instruction",
        "next_instruction",
        "detach",
    ]
    arguments: list[str] = Field(default_factory=list, max_length=64)
    pid: int | None = Field(default=None, ge=2)
    consent: bool = False


class BreakpointRequest(Model):
    location: str = Field(max_length=180)
    condition: str = Field(default="", max_length=500)
    hardware: bool = False


class TraceRequest(Model):
    steps: int = Field(default=100, ge=1, le=1000)


class EmulationRequest(Model):
    registers: dict[str, str] = Field(default_factory=dict, max_length=20)
    instruction_budget: int = Field(default=10000, ge=1, le=100000)
    timeout_ms: int = Field(default=100, ge=1, le=1000)


class SymbolicRequest(Model):
    width: Literal[8, 16, 32, 64] = 8
    target: int = Field(default=0, ge=0, le=2**64 - 1)
    maximum_states: int = Field(default=32, ge=1, le=128)
    maximum_solutions: int = Field(default=4, ge=1, le=16)
    instruction_budget: int = Field(default=1000, ge=1, le=10000)
    timeout_seconds: int = Field(default=10, ge=1, le=30)

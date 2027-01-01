"""Names shared by the parts of the worker: microcode, C and reference kinds."""

# Hex-Rays microcode instruction -> operation name used by the analysis modules.
BINARY = {
    "m_add": "INT_ADD",
    "m_sub": "INT_SUB",
    "m_mul": "INT_MULT",
    "m_xor": "INT_XOR",
    "m_and": "INT_AND",
    "m_or": "INT_OR",
    "m_shl": "INT_LEFT",
    "m_shr": "INT_RIGHT",
    "m_sar": "INT_SRIGHT",
    "m_sdiv": "INT_SDIV",
    "m_udiv": "INT_UDIV",
    "m_smod": "INT_SMOD",
    "m_umod": "INT_UMOD",
    "m_setz": "INT_EQUAL",
    "m_setnz": "INT_NOTEQUAL",
    "m_setb": "INT_LESS",
    "m_setbe": "INT_LESSEQUAL",
    "m_setl": "INT_SLESS",
    "m_setle": "INT_SLESSEQUAL",
    "m_seta": "INT_GREATER",
    "m_setae": "INT_GREATEREQUAL",
    "m_setg": "INT_SGREATER",
    "m_setge": "INT_SGREATEREQUAL",
}
UNARY = {"m_neg": "INT_2COMP", "m_bnot": "INT_NEGATE"}
EXTENSIONS = {"m_xdu": "INT_ZEXT", "m_xds": "INT_SEXT"}
CALLS = {"m_call", "m_icall"}

# Conditional jump -> comparison and whether its operands trade places.
CONDITIONS = {
    "m_jz": ("INT_EQUAL", False),
    "m_jnz": ("INT_NOTEQUAL", False),
    "m_jb": ("INT_LESS", False),
    "m_jbe": ("INT_LESSEQUAL", False),
    "m_ja": ("INT_LESS", True),
    "m_jae": ("INT_LESSEQUAL", True),
    "m_jl": ("INT_SLESS", False),
    "m_jle": ("INT_SLESSEQUAL", False),
    "m_jg": ("INT_SLESS", True),
    "m_jge": ("INT_SLESSEQUAL", True),
}

REFERENCES = {
    "fl_CF": "UNCONDITIONAL_CALL",
    "fl_CN": "UNCONDITIONAL_CALL",
    "fl_JF": "UNCONDITIONAL_JUMP",
    "fl_JN": "UNCONDITIONAL_JUMP",
    "fl_F": "FALL_THROUGH",
    "dr_R": "READ",
    "dr_W": "WRITE",
    "dr_O": "DATA",
    "dr_I": "INDIRECTION",
    "dr_T": "DATA",
    "dr_S": "READ",
    "dr_U": "DATA",
}

C_KEYWORDS = frozenset(
    "if else for while do switch case default break continue return goto sizeof static const volatile "
    "extern register auto typedef struct union enum inline _Bool".split()
)
C_TYPES = frozenset(
    "void char short int long float double signed unsigned bool FILE __int8 __int16 __int32 __int64 "
    "__fastcall __cdecl __stdcall __thiscall nullptr true false".split()
)

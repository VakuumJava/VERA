"""Splitting typed C into single declarations. Works without IDA."""

import re

_COMMENT_OR_TEXT = re.compile(r'//[^\n]*|/\*.*?\*/|"(?:\\.|[^"\\\n])*"', re.S)


def _blank_comment(match):
    # Line breaks stay, so later line numbers still match what the user typed.
    return match[0] if match[0].startswith('"') else re.sub(r"[^\n]", " ", match[0])


def _first_line(text, start, part):
    return text.count("\n", 0, start + len(part) - len(part.lstrip())) + 1


def split_declarations(text):
    """Top-level C declarations with the line each one starts on."""
    text = _COMMENT_OR_TEXT.sub(_blank_comment, text)
    result, start, depth = [], 0, 0
    for index, char in enumerate(text):
        depth += (char == "{") - (char == "}")
        if char == ";" and depth <= 0:
            part = text[start : index + 1]
            if part.strip(" \t\r\n;"):
                result.append((_first_line(text, start, part), part.strip()))
            start, depth = index + 1, 0
    if (rest := text[start:]).strip():
        raise ValueError(f"Line {_first_line(text, start, rest)}: this declaration has no closing ;")
    return result

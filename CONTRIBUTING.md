# Contributing

Thank you for helping. Small, focused changes are the easiest to review.

## Setup

```sh
npm ci
uv sync --python 3.13
npm run fixtures
npm run dev
```

`npm run fixtures` needs GCC. The interface opens at `http://127.0.0.1:5173`. Set `IDA_INSTALL_DIR` if VERA does not find your copy of IDA Pro 9.5.

`npm start` opens the same interface in the desktop window. It runs the service from your source tree.

## Checks

```sh
uv run ruff check .
uv run ruff format --check .
uv run pytest
npm run format:check
npm test
npm run build
npm run test:e2e
```

Tests that need IDA, GDB or a compiler are skipped when it is missing. The browser scenarios need IDA and the fixtures.

## Rules of the code

- An imported file is data. Nothing outside the debugger may run it.
- Never show a result the analysis did not produce. If something cannot be known, say why.
- Addresses are strings in the API and in the interface. JavaScript numbers lose bits above 2^53.
- Anything slow runs in a child process that can be cancelled.
- Test programs live in `tests/fixtures` as source code. Do not add binaries you did not write.

The [architecture notes](docs/ARCHITECTURE.md) show where things are.

## Reporting a bug

Tell us what you did, what you expected and what happened. The versions listed on the **Engines** page help. Please do not attach files you may not share.

Support - @vakuum_code

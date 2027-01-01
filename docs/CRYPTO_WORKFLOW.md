# Crypto Lab: drafts, provenance and verification

Crypto Lab keeps one working pipeline per project. It autosaves to SQLite after a short pause and keeps a local recovery journal while a save is pending. Navigating to another view or project does not discard the draft. **Save now** flushes the current edits; portable export waits for pending saves. An unresolved save error or conflict blocks export instead of silently exporting an older recipe.

Incomplete hex input and unfinished table text can be saved. Verification is available only for valid byte pairs, constants and bijections. Raw table text is kept separately from the last parsed operation so an unfinished edit cannot acquire a verification result. The journal is local to this application/browser profile; it is not a cross-device backup. A full filesystem or inaccessible local storage is reported. There is one journal per project, so simultaneous windows share that crash-backup slot; their live edits remain separate and SQLite revisions protect saves.

## Concurrent editing

Each saved draft has a monotonically increasing revision. The API accepts a write only if its expected revision matches SQLite. When another window saves first, VERA retains the current local draft and offers two explicit actions:

- **Use saved version** discards the current local draft and loads the project version.
- **Replace saved version with my draft** reads the latest revision and attempts a checked replacement. Another intervening write still causes a conflict.

No automatic merge is attempted. A save acknowledgement updates the revision but cannot replace edits made while that request was in flight. If a connection fails after the server committed a write, reconnect compares the draft content before deciding whether a conflict exists.

## Binary source

Scalar and buffer recovery transfer a source reference with the pipeline: binary SHA-256, function address, function name and (for a buffer) STORE operation identifier. The hash survives portable project import even though local binary IDs change. Labels and imported references are untrusted metadata.

**Recheck source** resolves the hash inside the current project, obtains actual translated Hex-Rays operations through the persistent IDA worker, reruns recovery and compares the ordered operations. A matching recipe exposes the fresh expression proof and its scope. A changed recipe reports binary equivalence as unverified; it can still have a valid mathematical inverse. Equivalent but differently written recipes are conservatively reported as changed. Missing binaries, unsupported functions and missing STORE mappings have explicit errors.

The proof covers the selected recovered value expression. It does not establish whole-loop behavior, memory independence or independent machine-code lifting correctness. Reopening a project never restores a trusted proof badge from JSON. Editing a recipe invalidates its displayed proof and generated code; older requests are aborted and cannot publish a stale result.

## Byte results

**Forward applied to input** and **Inverse applied to input** both start from the entered bytes. They are not a sequential forward-then-inverse display. The separate input round-trip check tests inverse(forward(input)). **Intermediate bytes** shows each stage in either direction, with previews bounded to 128 bytes; full final buffers and generated code remain available. Code generation uses the verified request's language and is never automatically executed.

## Storage and API

Every draft has a revision number. The routes are:

- `GET /api/projects/{id}/pipeline-draft` → `{revision, pipeline}`; an empty project has revision 0.
- `PUT /api/projects/{id}/pipeline-draft` accepts `{expected_revision, pipeline}`; stale writes return HTTP 409.
- `POST /api/projects/{id}/pipeline-source` recomputes the source mapping. It uses the same deadline and disconnect cancellation as other bounded analysis requests.

Portable exports use `vera-portable-project-v3` with optional source references and raw table text; the importer also accepts v1 and v2. Proof objects are not accepted inside source metadata.

## What the tests cover

Unit and API tests cover SQLite migration, concurrent checked writes, stale revisions, incomplete drafts, portable source identity, forged proof rejection, frontend project isolation, restart recovery, in-flight edits, conflicting windows, lost acknowledgements, export flushing and stale verification requests. Actual IDA Pro / Hex-Rays O0/O2 tests recheck a source and reject a changed recipe. Browser checks use the served frontend with the real local service; no mock analysis results are used.

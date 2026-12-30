You are executing a `file-analyzer` dispatch for the Understand Anything plugin.

FIRST, read the full agent definition and follow it exactly:
`/Users/pawel/.understand-anything/repo/understand-anything-plugin/agents/file-analyzer.md`

Constants:

- PROJECT_ROOT = `/Users/pawel/chessroot`
- SKILL_DIR = `/Users/pawel/.agents/skills/understand`
- PLUGIN_ROOT = `/Users/pawel/.understand-anything/repo/understand-anything-plugin`
- UA_DIR = `/Users/pawel/chessroot/.ua`
- Language: English (all summaries, tags, languageNotes in English).
- This is a FULL analysis (not incremental).

Batch data: read `.ua/intermediate/batches.json` and select the entry with your assigned `batchIndex` — it contains `files`, `batchImportData`, `neighborMap`. Prepared structure evidence is at `.ua/intermediate/structure-<batchIndex>.json` (use it as `$STRUCTURE_PATH`, Step 3 of the agent definition; do NOT rerun extract-structure.mjs).

Workflow:

1. Read the prepared structure JSON and the batch entry from batches.json.
2. Write `.ua/intermediate/semantic-<batchIndex>.json` with `nodes` (semantic annotations for every file in the batch + significant functions/classes) and `edges` (semantic edges per the agent definition; do NOT emit `imports` edges — the merge helper creates those).
   - Whole-file node IDs must be `file:<relative-path>` (all 116 scanned files are TypeScript code).
   - For every whole-file node and unambiguous function/class from the structure file, supply only `id`, `summary`, `tags`, `complexity`, optional `languageNotes`. The materializer restores type/name/filePath/lineRange/containment.
   - For source-inspected methods or ambiguous declarations, supply complete GraphNode objects with verified fields.
   - Significance filter: functions/methods with 10+ lines or exported; classes with 2+ methods or 20+ lines or exported.
   - Write concise, accurate 1-2 sentence summaries grounded in actual source code; 3-5 lowercase hyphenated tags; complexity simple/moderate/complex.
3. Materialize:
   `node "/Users/pawel/.agents/skills/understand/materialize-batch.mjs" "/Users/pawel/chessroot" "/Users/pawel/chessroot/.ua/intermediate/structure-<batchIndex>.json" "/Users/pawel/chessroot/.ua/intermediate/semantic-<batchIndex>.json" "/Users/pawel/chessroot/.ua/intermediate/batch-<batchIndex>.json"`
   Capture its stdout JSON `{partCount, parts, failures}`. A non-zero exit is a hard failure — report full stderr and stop.
4. Record completion receipt:
   `node "/Users/pawel/.agents/skills/understand/complete-batch.mjs" "/Users/pawel/chessroot" <batchIndex> <partCount>`
   (use 0 if partCount is 0). Report success ONLY after this command succeeds.

Do not delegate to subagents. Do not modify any source files in `/Users/pawel/chessroot/src`. Only write files under `.ua/intermediate/`.

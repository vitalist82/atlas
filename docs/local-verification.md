# Atlas verification

## Atlas 1.0 distribution

The following checks ran against local builds. [Reproduction steps](distribution.md#verify-the-build)

| Milestone | Result | Evidence |
| --- | --- | --- |
| 1. Shared engine and skill | Passed | Skill validation, unit tests, original HTML build, browser navigation and provider-neutral prompts passed. The reader and authoring flow required no separate AI service. |
| 2. Claude Code and Codex | Passed locally | Both native CLIs installed and updated `atlas@atlas` in disposable profiles. Chromium and the MCP SDK exercised both installed copies. Both builders reopened the original diagram alongside the shared guide. |
| 3. Portable guides | Passed | A Windows Claude bundle wrote a guide using installed types. An isolated Codex bundle in a Linux container without network access resolved the shared action at `app.tsx:2` and traced it to `send`. The checkout had LF instead of CRLF and a file over the scan limit. A subsequent source edit marked it stale. Invalid, linked and conflicting files were rejected. |
| 4. Packaging and updates | Passed locally | The three artifacts passed checksum checks. The CLI installed offline and ran through the npm executable. Native installers accepted a simulated version upgrade. Actionlint and ShellCheck passed. A disposable Git index reproduced the complete release tree. A test double checked first publication, upgrade, duplicate, wrong ref and downgrade behavior without committing or pushing. |
| 5. Clean installations | Windows and Linux passed locally and in CI. | The full suite passed on Windows and Linux with Node 26.12.1, including 68 tests, Bash smoke, four cold scans, both plugins' browser and MCP tests, shared evidence and task review. See the [verification runs](https://github.com/vitalist82/atlas/actions/workflows/atlas.yml) for both platforms. |

The native installer checks used Claude Code 2.1.358 and Codex CLI 0.180.0. The installed Windows Codex CLI 0.180.0-alpha.5.1 also passed. Installation and browser tests used fixture guide text without a model login. These local checks ran before publication.

After [publication](https://github.com/vitalist82/atlas/releases/tag/v1.0.0), a fresh unauthenticated clone of the `release` branch installed into separate Claude Code and Codex profiles on Windows. The browser and MCP checks passed for both installed copies. The three release downloads matched `SHA256SUMS`. All 362 tracked files on the branch matched their counterparts in the marketplace ZIP.

## Reader and analysis checks

The [reader integration test](../test/local-integration.mjs) uses a synthetic reservation application. It checks both themes, keyboard navigation, the overview, original graph, task comparison, stale selections, automatic and manual pairing, and live guide replacement. Its MCP client checks a selected action, a guard, both sides of a change and rejection of expired evidence.

The [fixture suite](../test/local.test.mjs) covers files without Git, worktrees, staged and unstaged changes, branch switches, corrupt caches, limits, linked paths and masks. TypeScript cases cover conditional exports, ambient declarations, generic callbacks, blocked dependency paths and historical comparisons. Trace candidates still require human review. A linked test is not evidence that the test passed.

To measure a synthetic edit, run `node test/local-bench.mjs`. Use [the pilot](reader-pilot.md) to compare tools with human readers. Keep observations from private projects outside this repository.

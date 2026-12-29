# Atlas in Claude Code, Codex and the terminal

## One skill for the guide, diagrams and changes

Use `$atlas` in Codex. Substitute `/atlas:atlas` in the Claude Code plugin or `/atlas` for a personal Claude Code skill. The skill includes the original builder and viewer, the live reader, TypeScript compiler and graph layout engine. It needs Node on PATH. The MCP plugin is optional.

| Request | Result |
| --- | --- |
| `$atlas` | Opens the default browser, reuses a current guide or writes one if missing or stale. |
| `$atlas --trusted-project` | Uses installed package types in a separate live workspace. |
| `$atlas refresh the descriptions and walkthroughs` | Updates the guide in place. The reader can be closed. |
| `$atlas open only the live map, without generating a guide` | Opens the live index without interpretation. |
| `$atlas explain why the selected action is disabled` | Uses the reference from **Ask about this**. |
| `$atlas review pending changes` | Compares the working tree with HEAD. Ask to pin before edits to review a specific task. |
| `$atlas export` | Creates or refreshes the standalone HTML and project model. You can request a Git timeline or TypeScript function map with the export. |
| `$atlas share` | Writes the current guide for review in a second checkout. |
| `$atlas stop` | Stops the local reader in the selected mode. |

Both hosts default to the live reader. A previous model, a saved HTML file, or a request for a diagram or walkthrough never triggers a new export. Use **Diagram → Original Atlas** to view a saved map inside the live reader. Request `export` explicitly to rebuild it.

## First run

[Install a plugin or personal skill](../README.md#install). Install only one copy per host. If you have an earlier `atlas` or `atlas-local` skill, move it outside the skills directory before installing the replacement. A standalone skill also works in a custom `CODEX_HOME/skills` or `CLAUDE_CONFIG_DIR/skills`. Preserve your customizations when upgrading and open a fresh conversation.

The current conversation supplies the explanations. No separate API key, background model service or repository configuration is needed. The standalone reader can run without an assistant. Its **Create guide** and **Refresh guide** controls prepare a prompt to use in the project conversation.

For a first run from source, install the locked development dependencies once in **Atlas**. No install or configuration is required in the target.

```sh
npm ci --ignore-scripts
node skills/atlas/auto.mjs open --root ../your-project
```

You can also run `node plugins/atlas/auto.mjs open --root /path/to/your-project` from the extracted marketplace. Leave the service running in its terminal. Use Ctrl+C or the same command with `stop` in another terminal. An idle service shuts down after 30 minutes.

To check the launch, use `status --root /path/to/your-project --json` with the same launcher and dependency mode. A live reader reports `running: true` and its local address in `base`. If it reports `running: false`, run `open` again.

`open` is the default when you omit the command. It launches your default browser and pairs the tab automatically. Running it again opens another authorized tab on the same local service. A private temporary HTML file submits a single-use code to the loopback reader. Atlas removes the file after pairing, on normal shutdown or after two minutes. The URL contains no credential. The reader stores its session in the tab and the theme in browser preferences.

To choose another browser, including the [desktop browser](https://learn.chatgpt.com/docs/browser?surface=app), add `--no-browser`. Open the printed address there and enter the code within two minutes. Use this option if the system opens HTML files in an editor or automatic pairing is blocked. `open --json` also skips browser launch and returns the address and code for automation. Keep manual pairing output private.

## Installed TypeScript declarations

Use `$atlas --trusted-project` for a checkout you trust. In the CLI, repeat the flag on each command for that workspace. A scan runs without a browser or server.

```sh
node skills/atlas/auto.mjs scan --root ../your-project --trusted-project --json
node skills/atlas/auto.mjs open --root ../your-project --trusted-project
node skills/atlas/auto.mjs stop --root ../your-project --trusted-project
```

Default scans stay isolated. Each mode has its own server, cache, guide, task pins and workspace ID. For MCP, use the workspace ID returned by `authorize --trusted-project` or pass the flag to the direct `mcp --root` command. The optional automatic hooks use isolated mode. Pin explicitly with the flag when reviewing a trusted task.

The bundled TypeScript compiler follows package exports, type entries and ambient `@types` packages using the project's compiler options. It can read `.d.ts`, `.d.mts`, `.d.cts`, `package.json` and TypeScript configuration metadata under `node_modules` inside the selected root. It never installs dependencies, loads a project compiler, runs plugins or executes the target's scripts. Package files stay outside search, evidence, diagrams and diffs. The external cache records lookup paths and a fingerprint. Changes to declarations, metadata or previously missing paths are checked again on scans and during live reconciliation.

Expand **Index coverage** or inspect `resolution` in the scan JSON. The counters cover static import and re-export sites, sites resolved through installed declarations, unresolved sites and files with syntax errors. The relative count is a subset of unresolved sites that use paths like `./module` or `../module`. One file can have many imports. A resolved import can help identify a local callback through a generic library wrapper. Runtime dispatch can still be unknown, and a candidate is an inference. Git revisions, staged files and task baselines that require separate analysis use isolated types to avoid applying today's packages to older source.

Links, hard links, hidden paths, sensitive files, files over 4 MiB and package implementations are skipped. The reader limits dependency lookups to 60,000 paths, 80 MiB of file contents and 1,024 entries per ambient package directory. Linked installs, hoisted dependencies above the root, missing declarations and unsupported package layouts can leave imports unresolved. The original HTML export keeps its existing compiler options.

## Reading the map

- **Explore** starts with the purpose, people, outside services, entry files and walkthroughs when available. The live feature map shows example actions, their feature areas and selected dependencies. Hover or focus to highlight connections. Page through the features, or use the sidebar to jump to any group, route or entry. Open an area for its callers, dependencies, subfolders, actions and operations. Expand **All connections and source locations** for a source example per connection. Each file has one place in the overview. An inspection can also include code reached from other features.
- **Structure** opens the original searchable reader. Explore groups, follow **Start here** to an entry file, inspect dependencies or select a workflow. **Open current source** and **Trace action** take you into the live index. Use **Full graph** for the selected map.
- **Diagram** opens the original Atlas canvas. Select a box to focus its arrows. Double-click or press Enter to expand a group or open a matching current file. Drag to move boxes, scroll to zoom, and use **Fit** to recenter. **Original Atlas** shows a saved graph when present. **Current code** builds a nested view of the live inventory. On large projects it groups less active features and supporting code into expandable boxes. Quiet groups show links on selection.
- **Workflows** shows triggers, guards, calls, state effects, outcomes, related tests and other entry paths. The diagram shows one static path to each kind of check or effect. Select a step to read its source and use branch controls to narrow the evidence. Candidate links may never execute. Some paths end at an unresolved boundary.
- **Files** includes unmatched permitted files. Search from Explore for a control label, operation, type, path or source text. Press **/** to search, arrows to change the result, Enter to open and Escape to clear. Back follows browser history. The hash contains IDs and snapshot context. A link needs a running reader and an authorized tab.
- **Review** defaults to HEAD versus the worktree. Choose staged, unstaged, a pair of revisions or a pinned task. The unstaged view includes untracked files. When the comparison ends at the current working tree, use **Show on diagram** to highlight changed files and their groups. Open a marked file for its diff or switch to **Structure** to browse the counts. Deletions and paths missing from the selected map stay in Review. Edits clear the highlights. Questions group decisions by a primary related action. The range counts use each range once. Inspect **Unexplained**, **All files**, both sources, the permitted patch and **Tests**. An explained range has a changed syntax fact and an action path. A linked range has a declaration but lacks this explanation. Unmapped includes module-level text. Path-only, mode-only, binary and empty changes are counted separately. Omission counts refer to the inventory at each endpoint.
- **Ask about this** creates a reference for one workspace, snapshot and item, valid for 15 minutes. Copy the generated prompt into the conversation. Answers stay there. Recheck citations and the open questions. No background model calls or prompt storage are needed.

### Atlas guides

The **Atlas guide** view combines an interpreted system diagram and sections with the current file graph. Click the source references on descriptions and walkthrough steps to check the code. Use **Trace action** on a cited action to inspect related paths. Unassigned files stay in the current inventory. The original saved diagram, if present, remains a separate choice.

The skill runs `guide --json` to get a paged source brief. It reads relevant evidence and sends a complete replacement guide to the local `publish` command on standard input. See the [authoring reference](../skills/atlas/references/authoring.md) for the format. Only the local CLI can publish. The browser and the six read-only MCP tools cannot. Atlas checks the workspace, snapshot, previous guide version, section membership and cited source ranges. A valid citation proves the range exists. Check the interpretation against the source before relying on it.

An accepted guide updates the paired reader automatically. The cache keeps generated prose separate from the source index and discards stale prose when the source snapshot changes. The skill regenerates it during a skill invocation. Plain file watching updates the live map without model calls. Clearing the external cache or changing index versions can require regeneration.

## Share a guide

After an explicit `share` request, Atlas writes `.atlas/guide.json` and `.atlas/walkthroughs.json` as a pair. Review both files for sensitive prose and paths before including them in version control. Check ignore rules if Git omits the files. A separate `.atlas/model.json` can be versioned for the original export. A model alone does not include the built HTML. Leave source bundles, diffs, caches, pairing data and task history private. Atlas never stages or commits the guide.

A fresh checkout checks both files, matches the fingerprint of admitted project files and resolves each citation against the local index. The fingerprint tolerates different checkout paths, Git revisions and CRLF/LF. For files skipped due to size or read limits, Atlas compares only the path and scan status. Installed dependency types are outside that fingerprint. Review type-dependent interpretations after a dependency change. Missing source, mismatched sections, malformed JSON or stale files prevent the shared guide from being used. The live map remains available. A current private guide takes precedence. A normal refresh only updates that private copy.

To share manually, first run `guide --json`. Take the snapshot and guide version from the same current brief. If replacing a reviewed pair, also pass `--shared-version` with its `sharedVersion`. Repeat `--trusted-project` throughout if applicable.

```sh
node skills/atlas/auto.mjs guide --root ../your-project --json
node skills/atlas/auto.mjs share --root ../your-project --snapshot SNAPSHOT --guide-version GUIDE_VERSION
```

### Saved Atlas guides

The paired reader can show the authored system context, descriptions, entry files and walkthroughs alongside the live map. It reads a limited set of JSON fields from an existing `.atlas/atlas.html` or `.atlas/graph.html`. The export date identifies the saved material when available. Reload the tab after replacing an export. Saved labels can be out of date and links open the current version of a file. The diagram excludes disallowed file paths and shows the number omitted. Use Review for changes and history.

The reader runs the bundled viewer and ELK layout engine in a sandbox. It never runs project HTML or scripts, loads a saved source or diff bundle, or sends the guide to a model. The live scan stays independent of Atlas files. Missing, linked, malformed or oversized exports fall back to the current map. Export limits are 32 MiB, 30,000 nodes and 120,000 edges.

### Original HTML export

Use [the original model and build workflow](../skills/atlas/references/export.md) for a persistent custom map, table and column diagrams, optional TypeScript function maps, a Git timeline, pending changes and the full original viewer. The bundled compiler can build a function map without loading a project package. Normal live opens keep the project untouched. An explicit export writes `.atlas/model.json` for new projects and produces `.atlas/atlas.html`, `index.json` and optional source and diff files. Keep these private. Open the generated page itself for the export-only tools and use `#graph` for the canvas. These files represent the build time. The live reader tracks later changes independently.

## Legacy private Codex distribution

For the supported cross-host build use [the distribution guide](distribution.md). The earlier Codex-only package uses a root manifest, a [desktop stdio server](https://developers.openai.com/plugins/deploy/desktop-only) and a skill. See the [packaging guide](https://developers.openai.com/plugins/build/plugins) and [MCP configuration](https://learn.chatgpt.com/docs/extend/mcp). To assemble a fresh distribution from source, run `npm run package:codex`. The first output is `out/atlas-marketplace`. Repeat builds add a unique suffix and print the new path. For another destination use `node codex/package.mjs <new-directory>`. The builder refuses to replace an existing plugin. Distribute the entire directory, including .agents and node_modules.

For a personal installation, use the following commands **once** with the marketplace directory as the current directory. These commands modify the selected Codex profile. Set CODEX_HOME to an empty disposable directory first when testing.

```sh
codex plugin marketplace add .
codex plugin add atlas-local@atlas-private
codex mcp list
```

Open a new conversation and ask Atlas to explain a selected action or review a task. The skill uses the packaged CLI to authorize the selected folder and pin a baseline before edits. In broker mode the six tools require a workspace ID granted by `authorize`, `snapshot` or `open`. A grant lasts 12 hours. Direct `mcp --root FOLDER` binds a single workspace. No arbitrary path or shell tool is provided.

Optional [hooks](https://learn.chatgpt.com/docs/hooks) are excluded by default. Build a separate trusted distribution with `node codex/package.mjs <new-directory> --hooks` to opt in. UserPromptSubmit and Stop use the workspace, session and turn IDs. Detached capture is marked partial because it can race the first write. Stop marks the end time. The comparison remains live. With matching `--session` and `--turn` a CLI pin reuses that hook baseline. A watcher cannot establish authorship. Confirm trusted hooks in the host if enabling them. The original turn helper is included for compatibility. No Claude hook is registered.

## CLI examples

Run these in the Atlas checkout. Replace the sample folder, query, revisions and opaque IDs with values from the authorized project.

```sh
node skills/atlas/auto.mjs scan --root ../your-project --json
node skills/atlas/auto.mjs search --root ../your-project --kind action --query "Place order" --json
node skills/atlas/auto.mjs trace --root ../your-project --query "Place order" --json
node skills/atlas/auto.mjs trace --root ../your-project --id SYMBOL_ID --reverse --json
node skills/atlas/auto.mjs inspect --root ../your-project --id ITEM_ID --json
node skills/atlas/auto.mjs evidence --root ../your-project --snapshot SNAPSHOT --id EVIDENCE_ID --json
node skills/atlas/auto.mjs snapshot --root ../your-project --pin --json
node skills/atlas/auto.mjs compare --root ../your-project --task TASK_ID --json
node skills/atlas/auto.mjs compare --root ../your-project --base HEAD~1 --head HEAD --json
node skills/atlas/auto.mjs compare --root ../your-project --staged --gaps --json
node skills/atlas/auto.mjs compare --root ../your-project --unstaged --json
node skills/atlas/auto.mjs mcp --root ../your-project
```

Pin before editing. Include `--late` if capture starts after work begins. The task counts pre-existing edits independently. A missing baseline is an error. For another page pass `--offset N --limit N`. Supply `--comparison ID --id FILE_ID` to compare for ranges or to evidence for the patch. For one-shot calls repeat the comparison's original base/head, staged, unstaged or task options. Live services retain two comparisons until the next generation. Use a fresh reference if selection or evidence expires.

**Test evidence.** Located cases start as `not_run`. To import an already authorized run, normalize it outside the checkout, then pipe JSON to `node skills/atlas/auto.mjs report --root FOLDER --json`. Supply the snapshot of the tested bytes, a unique run identity, a non-sensitive command and environment, and case IDs from that snapshot. Only the latest submitted report is retained. The importer validates IDs and metadata, not the truthfulness of a submitted report. Later snapshots mark matching cases stale. Discovery never runs tests.

```json
{"snapshot":"SNAPSHOT","run":"ci-123","command":"npm test","environment":"linux-node26","tests":[{"id":"TEST_ID","status":"passed"}]}
```

## Evidence and limits

Direct edges record syntax or a compiler binding. A direct call can be conditional. Candidate edges include inferred callable bodies, contextual slots, hook registrations, shared resource matches and possible state consumers. Unknown means no implementation was established. Runtime observation is not enabled. AI interpretations stay separate from the graph. Use the cited source to check a conclusion. Imports and the display order of reachable evidence do not establish execution order.

The inventory uses Git's tracked and non-ignored untracked paths, with a bounded walk when Git is unavailable. The virtual TypeScript host reads admitted source, workspace declarations, project metadata and the tool's standard libraries. Installed dependency types require the opt-in flag above. External typing, dynamic dispatch, computed labels, spreads, overlapping component instances and runtime ordering can remain ambiguous. Traversal stops at 12 links or 160 visited nodes by default, with tighter limits in review and callback joins. Candidate lists may include false positives. Unknown stacks have file, text and comparison navigation. Existing explicit model exports retain their language scanners.

The worker updates its inventory after file events and reconciles every 12 seconds. Changes to source, configuration or file membership rebuild compiler facts conservatively. Large edits may take as long as a cold semantic scan. Some non-code edits reuse the existing graph. Refreshing shows a stale indication. The first file view remains useful while analysis runs. Git-free task diffs use whole-file replacements when no Git executable is available.

Atlas uses private versioned files under LOCALAPPDATA, XDG_CACHE_HOME or ~/.cache in atlas-local. Set ATLAS_HOME to override the parent outside the project. The index is checksummed V8 data with atomic replacement. It includes names, labels and short excerpts. Pinned tasks keep committed references plus bounded admitted pre-edit content, at most five pins with a 24-hour lookup window. Expired entries are pruned on the next capture. After stopping the service you can remove its local cache. Structure and Git history rebuild. Uncommitted baselines, selections and imported results may be lost.

The scan skips dependency and build trees, Atlas metadata, known sensitive paths, links, hard-linked working files, large files and binary source. The file cap is 2 MiB, the total budget is about 110 MiB and the inventory cap is 50,000 entries. Masking is heuristic. Keep source, diffs, cache, pairing codes and diagnostic output private. Review excerpts before sharing them with a model. Historical comparisons use sanitized blobs and an isolated numeric scratch tree with external diff and text conversions disabled. A redacted-only change may be invisible. A folder with no Git metadata cannot reconstruct earlier revisions.

## Where to start reading

Start with [the CLI](../skills/atlas/auto.mjs), [shared analysis and queries](../skills/atlas/local/core.mjs) and [the callback and workflow fixture](../test/local.test.mjs). The compiler host, declaration join, workflow adapters, comparison engine, local owner, reader and MCP adapter are separate modules in the same local directory.

## Reproduce the checks

See [the release checks](distribution.md#verify-the-build) for both installers and the standalone CLI.

Run `npm test` with Git Bash on PATH on Windows. The dedicated suites use disposable fixtures. Run `node test/local-bench.mjs` for a synthetic edit or `node test/local-bench.mjs FOLDER "Action label"` for read-only measurements. The optional integration test needs Playwright, Chromium and the MCP SDK as test dependencies. Use a separate dependency directory with playwright 1.62.1 and @modelcontextprotocol/sdk 1.32.3, point ATLAS_TEST_MODULES at its parent of node_modules and run `node test/local-integration.mjs PATH_TO_INSTALLED_PLUGIN`. Omit the argument for the source checkout. The client tests run without an API key. See [measured results](local-verification.md) and the [pilot script](reader-pilot.md) for human evaluation.

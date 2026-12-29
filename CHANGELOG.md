# Changelog

The root package and both plugin manifests share a version. See [the release checklist](docs/distribution.md).

## 1.0.1 - 2026-12-29

- Default Claude Code, Codex and the CLI to Live Atlas. Standalone HTML requires an explicit export. Claude turn recording no longer triggers automatic rebuilds.
- Add `atlas status` to check the running reader and `atlas export` to build a standalone page from an existing model.
- Document how to recognize the live reader and update both plugins from a local marketplace clone.
- Limit release verification to Windows and Linux.

## 1.0.0 - 2026-12-28

- Built one shared Atlas skill and engine for Claude Code and Codex. The plugins include read-only MCP tools. The standalone CLI and personal skill include their runtime dependencies.
- Added explicit team guide sharing, citation checks across checkouts and stale-guide detection. Existing models and private histories remain separate.
- Added a release build, checksummed archives, offline installation tests and a cross-platform verification workflow.
- Added `--trusted-project` to the live reader, CLI and shared skill. Atlas resolves installed TypeScript declarations, reports import coverage and refreshes the index when the declarations change. Isolated analysis remains the default.
- Preserved callback parsing around masked form fields while keeping sensitive values redacted in evidence.
- Unified the original Atlas and live Codex workflows in `$atlas`. The skill opens a cited overview, connects Structure and workflows to live source and action traces, and retains the original HTML builder, history and optional function maps.
- Added an application overview, feature and dependency diagrams, clickable action paths and the original Atlas canvas to the local reader. Saved guides and diagrams are labelled separately from current code.
- Atlas now opens and pairs the default browser automatically. Use `open --no-browser` or `open --json` for manual pairing.
- Added an offline compiler index, live action tracing, revision comparisons and a private Codex package with optional MCP integration.

## 0.5.0 - 2026-12-23

- **Pending changes** appear in Structure and Full graph. Inspect staged, unstaged and untracked work,
  including renames, deletions and import changes, without installing hooks. Rebuild to refresh.
- **Local diffs** for pending changes are embedded in the HTML. Use `--no-source` or `--no-diffs` to
  omit these patches, or `--no-pending` to omit the entire snapshot.
- **Structure and Workflows** provide a searchable reader, linked entry files and step-by-step paths
  through the code. Optional TypeScript detail shows functions, methods, call sites and JSX relationships.

## 0.4.0 - 2026-12-11

- **Go** (#13, by icholy). Imports resolve through `go.mod` (one or several), and a file links to the files that
  declare the names it uses (`store.Open` → `store.go`), not the whole package. `testdata/` is skipped.
- **C/C++** (#10, by brtmax). Arrows come from `#include`, resolved the way the compiler does. Include roots default
  to the repo root, `include` and `src`; set `"includeRoots"` in the model for anything else.
- **JS/TS monorepos** (#15, by felipelube). Each file resolves through its nearest `tsconfig.json` (with `extends`
  and `baseUrl`), imports by a workspace package's name reach that package's source, and `./util.js` reaches
  `util.ts`. A tsconfig `"@/*"` now wins over the built-in default.
- **Python** (#14, by felipelube; fixes #11). Every `from … import` line is read (one could swallow the next), and
  projects in a subfolder with a `src/` layout resolve their own package.
- **Pi** (#12, by codeslinger). The repo is also a [Pi](https://pi.dev) package: `pi install git:github.com/papapitufo/atlas`,
  then `/skill:atlas`. Its extension records agent turns with the same hook.

## 0.3.1 - 2026-12-10

- **Short file names for long paths** (#8, by moshethebeadle). File boxes keep their path inside the group, as
  before, when it's short (up to 4 parts, 32 characters). Longer paths shrink: Java/Kotlin/Apex files show the class
  name, others their folder + name, and only clashing names reach further up (`rest/ErrorMapper`, `core/…/Startup`).
  JVM layout folders (`src/main/java`) and a prefix every module shares (`OrderService-`) never count. A lone
  generic name keeps its folder (`billing/page`, `db/index`). The full path is still in the tooltip.
- File boxes size to their real text width (up to ~38 characters), and longer names lose their middle, not their
  end (#8).
- Java/Kotlin/Apex files in one group share one naming style: if one shrinks to its class name, they all do.
- **Fix:** a name or summary containing `` $` ``, `$'`, `$&` or `$$` no longer breaks the page (#6, by vpatel85).
- **Fix:** extensions Atlas has no import reader for (Go, C#, Ruby…) no longer crash the build. Their files are
  placed, counted and in the history, just without arrows (#9, by dh1011; fixes #2).

## 0.3.0 - 2026-12-10

- **Ask Claude reads the code.** Answers no longer stop at "I only have the map". The page sends Claude the code under
  the box you ask about, within limits: about 60 KB per question. A file comes with the files it talks to. A group
  comes in full when it fits. Big areas come as outlines of their most connected files.
- **Limits.** Files over 100 KB go as outlines only, and `source.json` stops at 3 MB (`--source-kb N`).
  Secret-looking values (API keys, tokens, passwords, private keys) are masked, in diffs too.
- **Off switch.** `--no-source`, or `"source": false` in the model, leaves the code out of a map you want to share.

## 0.2.0 - 2026-12-08

- **Claude row.** The plugin's hook records what each Claude turn changes. Turns show on a purple row above the
  commits, labelled with your prompt, and the page rebuilds itself after each turn. Prompts stay in `.git/atlas/`.
- **Colour themes.** Auto, Light, Dark, Pastel, Blueprint and Neon. Pick one in the toolbar or press `T`. A
  model can set a default with `"theme"`.
- **Mouse zoom.** The wheel zooms on a mouse, and a trackpad still pans. Also new: `+`/`−` buttons and the
  `+`, `−` and `0` keys.
- The timeline's Now button no longer hides behind the toolbar.

## 0.1.0 - 2026-12-07

First public version: nested boxes you open in place, arrows and gateways, database tables, Ask Claude, and a
commit timeline with diffs.

# Atlas

**Find where a feature starts, follow it through the code, and see what changed.**

Atlas opens a local map of your project in the browser. Claude Code or Codex can add descriptions
and walkthroughs with links to the source. No extra API key is required.

## Install

You need Git, Node.js 20 or newer, and Claude Code or Codex. Clone the ready-to-use
`release` branch **outside your application**. No build or npm install is needed.

```sh
git clone --branch release --single-branch https://github.com/vitalist82/atlas.git atlas-release
```

Stay in the parent directory and run **one** of the following command pairs.

**Claude Code**

```sh
claude plugin marketplace add ./atlas-release
claude plugin install atlas@atlas
```

**Codex**

```sh
codex plugin marketplace add ./atlas-release
codex plugin add atlas@atlas
```

Keep the clone in place. Start a new session **in your application** and run
`/atlas:atlas` in Claude Code or `$atlas` in Codex. Both open **Live Atlas** in your default browser,
even if the project already contains a saved map.

The live page at `http://127.0.0.1:<port>/` has **Explore**, **Structure**, **Diagram**, **Workflows**,
**Review** and **Files**. If you see only **Structure** and **Workflows** in a local `atlas.html`
file, run the command above in your project to open the live page.

## Common commands

The default scan works without an existing Atlas model. For a trusted project, add
`--trusted-project` to read [installed TypeScript declarations](docs/local.md#installed-typescript-declarations).

| Goal | Claude Code plugin | Codex |
| --- | --- | --- |
| Explore the application | `/atlas:atlas` | `$atlas` |
| Resolve installed TypeScript declarations | `/atlas:atlas --trusted-project` | `$atlas --trusted-project` |
| Refresh descriptions and walkthroughs | `/atlas:atlas refresh` | `$atlas refresh` |
| Trace a user action | `/atlas:atlas trace "Place order"` | `$atlas trace "Place order"` |
| Review changes | `/atlas:atlas review` | `$atlas review` |
| Share a guide for team review | `/atlas:atlas share` | `$atlas share` |
| Build the original HTML and model | `/atlas:atlas export` | `$atlas export` |
| Stop the reader | `/atlas:atlas stop` | `$atlas stop` |

Trusted and isolated scans use separate workspaces. Repeat `--trusted-project` on each live
command for a trusted workspace, including `/atlas:atlas --trusted-project stop` or
`$atlas --trusted-project stop`. The original HTML export has its own [build options](#before-sharing-a-map).

[Update Atlas](docs/distribution.md#updates) · [Other installation options](#other-installation-options) · [Standalone CLI](docs/distribution.md#standalone-cli)

## Open a project

The overview shows features, entry points and dependencies. **Structure** opens the searchable tree.
**Diagram** switches between the guided map, current code and **Original Atlas** when an export exists.
**Review** compares revisions, pending changes and task baselines.

The guide stays private by default. An explicit `share` writes `.atlas/guide.json` and
`.atlas/walkthroughs.json` for review. A teammate opening the same source can follow the guide
without regenerating it. [Sharing and freshness](docs/local.md#share-a-guide)

## The original Atlas export

Only `/atlas:atlas export` or `$atlas export` (or an explicit request for a standalone HTML export)
creates or rebuilds the HTML in Claude Code or Codex. Opening Atlas, browsing diagrams and
refreshing a guide leave the export untouched. In Pi use `/skill:atlas`.
Your assistant groups the code by what it does.
The builder adds real imports, database tables, outside services and Git history to an interactive HTML page.

![Opening the app, then the server, then one group](docs/drill.gif)

## What you can do

**Start in Structure.** Browse one level at a time at a fixed text size. Search by feature name or file path.
Select a group to see **Uses** and **Used by** across its boundary. Select a file to see the individual
files it connects to. Existing models get this view automatically.

**Follow a workflow.** When the model includes workflows, choose an action to see ordered steps with links
to the relevant files and optional TypeScript declarations. The same actions appear beside related groups.

**Open Full graph** or use `#graph` for the canvas, timeline and Ask menu. Select a box to show its connections.
Set **Arrows** to **Overview** for the wider dependency map or **Hidden** to hide all arrows.
Double-click a box to open it in place. Arrows
attach to the deepest open box, and arrows
leaving an open box merge at a gateway dot on its border, labelled with how they talk (HTTPS, SQL, actions).
Hover for one line about any box. Drag boxes wherever you like; Atlas remembers where you put them.

**Explore TypeScript functions and methods.** Set `"typescriptSymbols": true` in
`.atlas/model.json` or pass `--typescript-symbols` for one build. The builder uses the
bundled compiler with `--bundled-compiler`. Direct builds without that option use the mapped project’s installed compiler (tested with 5.9 and 6.0). In Structure, open a file marked
**ƒ** and choose **Explore functions**. In the graph, double-click the file or press Enter. Select a declaration
to see its callers, direct calls, JSX components and named event handlers. Follow a card
into another file, open a line number in VS Code, or copy the browser URL to reopen the view.
Names and locations are embedded in the HTML, including with `--no-source`.

The map uses static declarations. Calls inside anonymous callbacks appear under the enclosing
named declaration. Calls through typed callbacks or interface members can have runtime targets;
the detail view lists those it can identify as unresolved. Module-level expressions and
external dependencies have no function nodes. Model exclusions also apply to function maps and history.

**See the database.** The datastore holds the real tables: columns, primary and foreign keys, and arrows from
the code that uses each table. Reads Drizzle, JPA `@Entity`, SQL `CREATE TABLE` and Prisma.

![Database box with tables and foreign keys](docs/tables.png)

**Review pending changes.** Structure shows change counts beside affected groups and marks changed files.
Open **Full graph** to see those changes highlighted. Use the group shortcuts to jump to busy areas or
**Files** to read a diff, including a deletion. Toggle **Pending changes** to clear or restore the highlights.
Rebuild to refresh the snapshot. This works in Git projects without installing hooks.

**Explore history.** A timeline of recent commits runs along the bottom. Pick a commit, or drag across several,
and the boxes that changed light up with `+added −removed` counts, brighter for bigger changes. New arrows show
in green, removed ones dashed. "Open changes" opens just the boxes needed to show the changed files.

![Picking a commit, opening the changes, reading a diff](docs/history.gif)

![A range of five commits, one level open](docs/range.png)

**Review recorded turns.** In Git projects with `.atlas/model.json`, the Claude Code plugin
records changes between the start and end of a turn. Run `/atlas:atlas export` to include new turns. Select a mark
on the purple timeline to see changes during that turn, including edits made from the shell.
If Git ignores the entire `.atlas/` directory, the recorder can miss turns on Windows.
**The exported HTML can include prompt text.** [Check what the page contains before sharing it](#before-sharing-a-map).

**Read the diff when you want it.** Diffs stay hidden until you ask. Double-click a changed file to see its diff,
then open it in VS Code at the changed line, copy the `git` command, or ask Claude about it.

![Diff card for one file](docs/diff.png)

**Ask Claude.** Right-click any box: *Explain this*, *How does it connect?*, *What's risky here?*, or your own
question. On changed boxes: *Explain this change*. Claude reads the code under the box you ask about, within limits: about 60 KB per
question (whole files for the most connected, outlines for the rest), with secret-looking values masked.
**Explain this change** also includes available patches for the selection. Anyone you share the page with
can read that code too. Build with `--no-source --no-diffs` to leave out both source and patches.
Asking inside the page works when it's published as a Claude artifact. Anywhere else, "Copy for Claude Code"
gives you a prompt to paste.

## Other installation options

Choose one distribution per profile. The bundles include TypeScript and the offline graph layout engine.

### Build from source

From a source checkout on `main` with Node 26, install the locked dependencies and run the reader
directly. Add `--no-browser` for manual pairing.

```sh
npm ci --ignore-scripts
node skills/atlas/auto.mjs open --root ../your-project
```

To build the plugins and [standalone skill](skills/atlas/SKILL.md), choose a fresh output directory.

```sh
npm run build -- out/team
```

**Claude Code** users can install the local marketplace with these commands.

```sh
claude plugin marketplace add ./out/team/marketplace
claude plugin install atlas@atlas
```

**Codex** users can install the same marketplace with these commands.

```sh
codex plugin marketplace add ./out/team/marketplace
codex plugin add atlas@atlas
```

Keep the marketplace directory in place and start a new session. To use a marketplace ZIP,
extract it and substitute the directory containing `.agents` and `.claude-plugin` for `./out/team/marketplace`.
You can also [install directly from Git](docs/distribution.md#install-a-published-release).

Both plugins include read-only MCP tools. The Claude plugin also includes the original turn recorder
for projects with `.atlas/model.json`. The recorder leaves the HTML untouched until you request another export.

**Skill only** users can copy the whole generated `out/team/skill/atlas` folder into `~/.claude/skills/`
or `~/.codex/skills/`. Use `/atlas` in Claude Code or `$atlas` in Codex. This option skips hooks and MCP.
See [setup and migration](docs/local.md) and [standalone CLI instructions](docs/distribution.md#standalone-cli).

**In Pi.** The repo is also a [Pi](https://pi.dev) package (`package.json` → `pi`): the skill, plus an extension
(`extensions/atlas.ts`) that records turns and automatically rebuilds Pi's local HTML after edits.

```
pi install git:github.com/vitalist82/atlas     # or a local clone: pi install ~/src/atlas
```

Then run `/skill:atlas` in a repo. Start a new session (or `/reload`) after installing. Pi has no artifact
publishing, so you get the path to `.atlas/atlas.html`; "Ask Claude" in the page falls back to copying a prompt you
can paste into Pi. The extension runs the hook with Pi's own Node; set `ATLAS_NODE` to use another one. Don't also
link `skills/atlas` into `~/.agents/skills`, or the skill loads twice.

**What gets stored.** The recorder saves Git trees under `refs/atlas/turns/` and logs up to
500 characters of each recorded prompt in `.git/atlas/turns.jsonl`. An export with history
copies the recorded text into the HTML. Clearing local records leaves existing exports unchanged.

To clear the local turn records and snapshots, run this from the repository root in Bash.

```sh
rm -r .git/atlas && git for-each-ref --format='%(refname)' refs/atlas/turns/ | xargs -n1 git update-ref -d
```

## How the HTML export works

- Your assistant writes `<repo>/.atlas/model.json`: the **meaning**. Boxes, 1–3 word names, ≤10-word summaries,
  which files each group owns (globs), outside services, people, and links code can't show.
- `skills/atlas/build.mjs` adds the **facts**. It places every file, reads imports, finds tables and
  outside services, reads the last 100 commits, and writes `atlas.html` (the page), `index.json`
  (file → box), `diffs.json` (historical diffs loaded on demand) and `source.json` (the code *Ask Claude* reads).
- `skills/atlas/pending.mjs` compares the working tree with HEAD and includes non-ignored untracked files.
  Staged and unstaged edits to a file appear together. Renames keep both names within the map.
  Deletions appear on the former group. Files outside the map contribute only to the count.
- `skills/atlas/reader.mjs` resolves entry files and workflow links. The builder embeds `reader.html` in
  `viewer.html`. The two views share the same tree, edges and optional function map.

```
node skills/atlas/scripts/atlas.mjs export --root <repo> --summary    # also: --commits N, --since DATE, --no-pending, --no-history
```

### Before sharing a map

**Review the HTML itself.** With Git history enabled, the page includes the absolute repository
path and can contain commit messages, recorded prompts and uncommitted patches. Hiding the
timeline or omitting `source.json` and `diffs.json` leaves the history in the HTML.

To omit history, recorded prompts, source and patches, ask for an export with
`--no-history --no-source --no-diffs`. **TypeScript function maps also embed the absolute
repository path**, even with `--no-history`. To omit that path, set `"typescriptSymbols": false`
in the model and omit `--typescript-symbols`.

| Build option | What it omits |
| --- | --- |
| `--no-pending` or `"pending": false` in the model | Pending changes, keeping the commit and turn timelines |
| `--no-source` or `"source": false` | `source.json` and embedded pending patches |
| `--no-diffs` | Pending and historical patches, keeping change counts |
| `--no-history` | Pending changes, commits and recorded turns, including prompt text |

These options still map working files, names, summaries derived from comments and any enabled
declaration details. Use a clean checkout if uncommitted changes must stay private. Recheck
the HTML just before sharing because a later export or Pi's automatic rebuild can restore history. Share only the
files you reviewed from this build. An older `diffs.json` can remain in the output folder.

### Guide readers through a project

Give a group an `entry` path to pin **Start here**. A `section` label groups siblings under a heading
without changing file ownership. For example, a group in the [Shelf model](skills/atlas/examples/shelf.json)
could use this definition.

```json
{ "id": "srv-loans", "name": "Loan rules", "section": "Lending", "paths": ["lib/loans/**"], "entry": "request.ts" }
```

Add a top-level `workflows` array or set `"workflows": "workflows.json"` and put the array beside the model.
This example works without TypeScript indexing.

```json
[
  { "id": "borrow", "name": "Borrow a book", "steps": [
    { "name": "Identify the member", "file": "app/loans/actions.ts" },
    { "name": "Record the loan", "file": "lib/loans/request.ts", "text": "Check the limit before saving." }
  ] }
]
```

Atlas checks each path against mapped files. Use an exact repo-relative path or a unique suffix within the
group for entries, or within the whole project for steps. Each workflow needs a unique ID. See the
[model guide](skills/atlas/references/export.md#reading-paths) for alternatives, symbols and automatic suggestions.

## Try it on the demo

The pictures above are of **Shelf**, a small made-up app (neighbours lending books) with a few weeks of history:

```
node demo/make-shelf.mjs /tmp/shelf
node skills/atlas/build.mjs /tmp/shelf/.atlas/model.json
npx serve /tmp/shelf/.atlas        # then open the atlas.html it lists
```

Open `atlas.html` directly from disk to browse Structure and Workflows offline. Full graph downloads ELK.js
and fonts on first use. Serve the directory locally for diffs and source lookups, which use separate files.

## Updates and releases

See [installing and updating Atlas](docs/distribution.md), the [changelog](CHANGELOG.md)
and [verification results](docs/local-verification.md). In Pi use `pi update --extensions` or
`/reload` for a local path install.

The [release workflow](.github/workflows/atlas.yml) verifies both plugins, the personal skill
and the CLI on Windows and Linux. A matching version tag triggers publication after the checks pass.

## License

MIT. See [LICENSE](LICENSE).

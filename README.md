# Atlas

**Find where a feature starts, follow it through the code, and see what changed.**

## Open a project

Use [the Atlas skill](skills/atlas/SKILL.md) in Claude Code or Codex, or run the local reader directly.
You can start in a project that has never used Atlas. No extra API key is required.
The reader maps the code locally. Your current assistant can add descriptions and cited walkthroughs.

| Goal | Claude Code plugin | Codex |
| --- | --- | --- |
| Explore the application | `/atlas:atlas` | `$atlas` |
| Resolve installed TypeScript declarations | `/atlas:atlas --trusted-project` | `$atlas --trusted-project` |
| Refresh descriptions and walkthroughs | `/atlas:atlas refresh` | `$atlas refresh` |
| Trace a user action | `/atlas:atlas trace Place order` | `$atlas trace Place order` |
| Review changes | `/atlas:atlas review` | `$atlas review` |
| Share a guide for team review | `/atlas:atlas share` | `$atlas share` |
| Build the original HTML and model | `/atlas:atlas export` | `$atlas export` |
| Stop the reader | `/atlas:atlas stop` | `$atlas stop` |

[Install Atlas](#install) or try it directly from this checkout with Node 26.

```sh
npm ci --ignore-scripts
node skills/atlas/auto.mjs open --root ../your-project
```

Atlas opens and pairs your default browser. Use `--no-browser` for manual pairing. The overview
shows features, entry points and dependencies. **Structure** opens the searchable tree.
**Diagram** switches between the guided map, current code and **Original Atlas** when an export exists.
**Review** compares revisions, pending changes and task baselines. Repeat `--trusted-project` on
each command for a trusted workspace. See [coverage and limitations](docs/local.md#installed-typescript-declarations).

The guide stays private by default. An explicit `share` writes `.atlas/guide.json` and
`.atlas/walkthroughs.json` for review. A teammate opening the same source can follow the guide
without regenerating it. [Sharing and freshness](docs/local.md#share-a-guide)

## The original Atlas export

Ask for `export` in either host or use `/skill:atlas` in Pi. Your assistant groups the code by what it does.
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

**See what Claude did.** With the plugin installed, every Claude turn that changes code becomes a mark on a
second, purple row above the commits, labelled with what you asked. Pick one (or drag across several) to see what
Claude touched, including work that isn't committed yet, edits made from the shell, and new arrows. The page
rebuilds itself after each turn. Your prompts stay inside `.git/atlas/`, so they're never committed or pushed.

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

## Install

Use Node.js 20 or newer. The bundles include TypeScript and the offline graph layout engine.
Choose one distribution per profile. No install is needed in the project you want to explore.

**Install from Git** with a single checkout of the bundled `release` branch.

```sh
git clone --branch release --single-branch https://github.com/vitalist82/atlas.git atlas-release
```

Stay in the parent directory and choose one command pair for your assistant.

```sh
# Claude Code
claude plugin marketplace add ./atlas-release
claude plugin install atlas@atlas

# Codex
codex plugin marketplace add ./atlas-release
codex plugin add atlas@atlas
```

Keep the clone in place. Start a new session in the project you want to explore and run
`/atlas:atlas` in Claude Code or `$atlas` in Codex. See [updates](docs/distribution.md#updates).

### Build from source

From a source checkout on `main`, choose a fresh output directory.

```sh
npm ci --ignore-scripts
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
for projects with `.atlas/model.json`. The recorder rebuilds the local HTML when a turn changes code.
Ask for `export` again to refresh the published copy.

**Skill only** users can copy the whole generated `out/team/skill/atlas` folder into `~/.claude/skills/`
or `~/.codex/skills/`. Use `/atlas` in Claude Code or `$atlas` in Codex. This option skips hooks and MCP.
See [setup and migration](docs/local.md) and [standalone CLI instructions](docs/distribution.md#standalone-cli).

**In Pi.** The repo is also a [Pi](https://pi.dev) package (`package.json` → `pi`): the skill, plus an extension
(`extensions/atlas.ts`) that does what the hooks do, so agent turns show up on the second row too.

```
pi install git:github.com/vitalist82/atlas     # or a local clone: pi install ~/src/atlas
```

Then run `/skill:atlas` in a repo. Start a new session (or `/reload`) after installing. Pi has no artifact
publishing, so you get the path to `.atlas/atlas.html`; "Ask Claude" in the page falls back to copying a prompt you
can paste into Pi. The extension runs the hook with Pi's own Node; set `ATLAS_NODE` to use another one. Don't also
link `skills/atlas` into `~/.agents/skills`, or the skill loads twice.

**What gets stored.** Snapshots are git trees under `refs/atlas/turns/`, and the log is `.git/atlas/turns.jsonl`.
Neither is pushed, and your branch, staged files and stash are never touched. To clear them:
`rm -r .git/atlas && git for-each-ref --format='%(refname)' refs/atlas | xargs -n1 git update-ref -d`.

## How it works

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
node skills/atlas/build.mjs <repo>/.atlas/model.json --summary    # also: --commits N, --since DATE, --no-pending, --no-history
```

### Before sharing a map

The HTML contains pending patches so you can open them directly from disk. Atlas masks likely secrets
and limits these patches to 30,000 characters per file and 3 million total (`--diff-cap N`).
Treat the page as source code. Review it before sharing.

| Build option | What it omits |
| --- | --- |
| `--no-pending` or `"pending": false` in the model | Pending changes, keeping the commit and turn timelines |
| `--no-source` or `"source": false` | `source.json` and embedded pending patches |
| `--no-diffs` | Pending and historical patches, keeping change counts |
| `--no-history` | Pending changes, commits and recorded turns |

These options still map the working files, including names, summaries derived from opening comments
and any enabled declaration details. Use a clean checkout if uncommitted changes must stay private.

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
and the CLI on Windows, Linux and macOS. A matching version tag triggers publication after the checks pass.

## License

MIT. See [LICENSE](LICENSE).

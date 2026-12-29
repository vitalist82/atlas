# Original Atlas export

In Claude Code and Codex, follow these steps only when the user explicitly requests a standalone HTML export or rebuild. For any ordinary launch, diagram, walkthrough or guide refresh, return to the [live workflow](../SKILL.md). An existing model never authorizes a rebuild. Pi keeps its separate `/skill:atlas` workflow.

All tool and example paths below are relative to the **skill root** (the parent of this references directory). Keep the project model, optional workflows and generated files together.

Help the person find the first file to read, follow a real action and understand what a change might affect.
The page opens in **Structure** with a searchable tree, entry files and connections for the selection.
**Workflows** shows the actions you describe. **Full graph** opens the canvas, history and Ask menu.
Select a box for its arrows or set **Arrows** to **Overview** for the wider map.

The bundle includes these files.
- `build.mjs`: scans the repo (JS/TS, Java/Kotlin, Python, C/C++, Go, and Apex classes/triggers and Lightning Web
  Components for Salesforce DX), places every file in your groups, derives arrows
  from real imports, detects outside services, and writes `atlas.html` + `index.json` beside the model.
- `reader.mjs`, `reader.html` and `viewer.html` implement the shared page. Keep project details in the model.
- `pending.mjs` reads staged, unstaged and untracked changes. Keep the whole skill folder together when updating.
- `examples/shelf.json`: a complete model of a made-up Next.js app (website, admin, server, database,
  outside services). Read it before writing your first model.

## Steps

1. **Find the repo** (argument, or the current directory). If `<repo>/.atlas/model.json` exists, this is a
   refresh. Preserve the existing model, layout, custom groups, separate workflow file and options. Check the
   resolved repo and output paths stay within the requested project and that the model and output directory
   are ordinary local files and folders. Start at step 4 and resolve new files or empty groups.
2. **Survey, quickly.** List the folders with file counts, read the dependency manifest (package.json,
   build.gradle, pom.xml, pyproject/requirements), find entry points, routes and scheduled jobs, and grep for
   outside hosts (`https?://`), env var names (names only, never values), and DB clients. Read file headers
   where names don't explain themselves. For a large repo, sample: you need the shape, not every line.
3. **Write `<repo>/.atlas/model.json`** (schema below). This is the work. Get it right:
   - **Group by meaning, not by folder.** "Loan rules: who can borrow what" beats "lib/". A group can
     take files from several folders. Folders are only the source of the paths.
   - **Levels:** the system → containers a person would name (Frontend, Admin, Server, Database) → 3–8
     groups each → files. Nest a group only when it has 15+ files *and* clear parts.
   - **Words:** names are 1–3 words. Summaries are 10 words or fewer, say what the box *does*, and carry
     no filler or jargon.
   - **Starting points:** set `entry` on important groups. Pick the route, handler or coordinator that
     explains the action, and give it a useful note. Use `section` to organize siblings when helpful.
   - **Workflows:** trace the most important actions through the code. Give each a short, ordered path
     through concrete files. Include validation, failure and recovery where they matter. Check the code
     before describing the sequence. Imports alone cannot establish execution order. See [reading paths](#reading-paths).
   - **People and outside services:** actors (who uses it) and an `outside` group of external services
     with `detect` rules, so arrows to them come from real code.
   - **Links:** add the arrows code can't show: people → the box they use, schedulers → job endpoints,
     webhooks coming back in. Give each a short protocol label (HTTPS, cron, webhook, SQL).
   - **Labels:** path rules that name the protocol on arrows between containers (SQL, renders, actions, calls).
   - **Quiet:** mark a utility hub that everything imports (`shared`, `utils`) `"quiet": true` so it doesn't
     tangle the map.
   - **Tables:** mark the datastore `"tables": true`. The builder reads Drizzle, JPA `@Entity`, SQL
     `CREATE TABLE` and Prisma, puts each table inside it (with columns, PK/FK and foreign-key arrows), and
     links the code that uses each table. If the datastore also owns files, they move into a "Schema code" box.
   - **Notes:** a ≤10-word line for each file that has no opening comment (the build lists them).
     Write all of them for repos under ~150 files. For bigger repos, cover the containers people will open first.
4. **Build and check:**
   ```
   node "<skill dir>/scripts/atlas.mjs" export --root "<repo>" --summary
   ```
   The export command uses Atlas's bundled compiler for TypeScript function maps.
   In Pi's source installation use `node "<skill dir>/build.mjs" "<repo>/.atlas/model.json" --summary` instead.
   Review outputs locally before opening or sharing them.
   Repeat until **0 unplaced** and no warnings you can't explain. Read the `connections` list. It should
   tell the story you meant: frontend → server → database, jobs → outside services. If a group connects to
   everything, split it or make it quiet. Review the groups with more than 35 directly owned files.
   Split them by responsibility where that helps a reader. Check each authored starting point and workflow
   after a refresh, including links to files that moved.
5. **Deliver the map.** Link to `<repo>/.atlas/atlas.html`. Keep local builds private unless sharing is requested.
   The HTML can contain uncommitted code, recorded prompts, commit messages and the absolute repository
   path. Check what the recipient may see before sharing. Use a clean checkout to exclude local edits.
   To omit Git history, prompts, source and patches, build with `--no-history --no-source --no-diffs`.
   TypeScript function maps embed the repository path independently. To omit that path, also disable
   `typescriptSymbols` in the model and omit `--typescript-symbols`. Review the generated page.
   For a requested private artifact, publish the page as `index.html` with `diffs.json` and `source.json`
   only if enabled and generated by this build. An older `diffs.json` can remain in the output directory.
6. **Reply concisely.** Give the link, a one-sentence overview and any gaps. Mention the
   `#graph` link for the diagram, history and pending changes. For a live session, reload the browser
   after a rebuild so it reads the updated Structure, workflow and diagram data.

**Pending changes** show the net difference from HEAD at build time plus non-ignored untracked files.
Structure shows counts. Open **Full graph** for highlighted groups and **Files** for individual diffs,
including deletions. Toggle **Pending changes** independently of commits and turns. Rebuild to refresh.
Excluded paths count toward the off-map total only. Pending patches are masked, capped and embedded in the
HTML for local viewing. Use `--no-source` or `"source": false` to omit source and pending patches,
`--no-diffs` to omit all patches, `--no-pending` or `"pending": false` to omit the pending layer,
or `--no-history` to disable all Git layers. The map still describes working files and their summaries.

**History:** the build also reads the last 100 commits (first parent) unless `--no-history`; change the range
with `--commits N` or `--since YYYY-MM-DD`. The page gets a timeline: pick a commit or drag across a range to
light up what changed, see arrows that appeared or went away, and open just the changed boxes. Diffs go to
`diffs.json` beside the page (capped by `--diff-cap`, off with `--no-diffs`) and load only when someone opens one.
**Code for Ask:** the build also writes `source.json` (each file's code, secret-looking values masked) so
*Ask Claude* can read the code under the box it's asked about, not just the map. Limits: about 60 KB of code per question
(full files for the most connected, outlines of the rest); files over 100 KB go as outlines only; the whole file stops at
3 MB (`--source-kb N`). Anyone who can open the page can read this code. To leave out source and all patches,
build with `--no-source --no-diffs`.

**Recorded turns.** In Git projects with `.atlas/model.json`, the Claude Code plugin takes snapshots at
the start and end of each turn. The hook keeps changed snapshots under `refs/atlas/turns/` and up to
500 characters of each recorded prompt in `.git/atlas/turns.jsonl`. With history enabled, the builder
embeds the recorded text in the HTML for the purple timeline on the next explicit export.
Only Pi's extension requests automatic rebuilds after edits or a change to HEAD.
In Pi these rebuilds can restore history after a manual build with `--no-history`. Recheck the file before sharing.

**Asking Claude:** right-clicking a box offers Explain / How does it connect / What's risky / Ask a question.
The page sends Claude the map around that box and available source excerpts. **Explain this change** also
includes available patches for the selection. The published artifact must declare the `sample` capability before the
first publish of code that uses it, and keep it on every republish. Without it, the menu offers only
"Copy for Claude Code" (a prompt to paste here, where the real code can be read).

Hand-placed positions live in the viewer's browser storage. Rebuilding never moves the person's boxes.

## model.json

```jsonc
{
  "name": "Shelf",
  "pending": true,                     // optional, enabled by default in Git projects
  "typescriptSymbols": true,           // optional: drill into TS/TSX functions and methods with the project's TypeScript compiler
  "framework": "next",                 // optional: Next.js route summaries and client /api calls
  "exclude": ["test/**", "scripts/**"], // globs; node_modules, build, dist, target… are always skipped
  "includeRoots": ["include", "src"],  // optional, C/C++: where <angle> includes are looked up
  "open": ["world"],                   // initially expanded boxes in Full graph
  "theme": "auto",                     // optional default: auto | light | dark | pastel | blueprint | neon (readers can switch)
  "root": { "id": "world", "kind": "world", "name": "Shelf", "children": [
    { "id": "members", "kind": "actor", "name": "Members", "summary": "People borrowing and lending books" },
    { "id": "shelf", "kind": "system", "name": "Shelf", "summary": "Neighbours lend each other books", "children": [
      { "id": "web", "kind": "container", "name": "Website", "summary": "What members see", "children": [
        { "id": "web-browse", "name": "Browse", "summary": "Search, book pages, nearby shelves", "entry": "app/page.tsx",
          "paths": ["app/page.tsx", "app/books/**"] }           // a group that owns files: first match wins, in tree order
      ]},
      { "id": "shared", "quiet": true, "name": "Shared helpers", "summary": "…", "paths": ["lib/*.ts"] },
      { "id": "db", "kind": "datastore", "tables": true, "name": "Database", "summary": "…", "paths": ["db/**"] }
    ]},
    { "id": "outside", "kind": "outside", "name": "Outside services", "summary": "…", "children": [
      { "id": "ext-llm", "kind": "external", "name": "AI models", "summary": "…",
        "detect": { "packages": ["@ai-sdk/*"], "hosts": "api\\.openai\\.com", "text": "regex", "label": "API" } }
    ]}
  ]},
  "links":  [{ "from": "members", "to": "web", "label": "HTTPS" },            // ids or repo paths ("to" may be a glob)
             { "from": "ext-stripe", "to": "app/api/stripe/route.ts", "label": "webhook" }],
  "labels": [{ "from": "app/**", "to": "db/**", "label": "SQL" },              // first matching rule names the arrow
             { "from": "app/**", "to": "lib/**", "contains": "use server", "label": "actions" }],
  "notes":  { "Services/UserService.java": "Google sign-in, new users, streaks." } // keys match the end of a path
}
```

Kinds: `world` (the canvas), `actor`, `system`, `container`, `group` (default below containers), `datastore`,
`outside`, `external`. Files are added automatically. Java/Kotlin package globs use dots:
`"packages": ["software.amazon.awssdk.*"]`. Go
package globs are full module paths: `"packages": ["github.com/aws/aws-sdk-go-v2/**"]`. A datastore with no files of its own can use `detect` (for example
`"text": "JpaRepository<"`).

### Reading paths

These fields are optional. A `world` with a single `system` opens at that system and lists its siblings
as context. A world with its own entry or several systems opens at the root. Other roots work directly.

- Set `entry` on a group to show **Start here**. Use a mapped file in that branch. Without an entry,
  **Suggested start** appears for a sole file or a unique `main`, `__main__` or `index` filename stem.
- Give siblings the same `section` to present them together without adding another nesting level.
- Put `workflows` at the top level as an array, or name a JSON file beside the model containing that array.
  Each workflow needs a unique string `id`, a `name`, and one or more `steps`. A `summary` is optional.
  Each step needs a `name` and `file`. Add `text` for the explanation, `alternative` for a second file
  or `symbol` for the exact declaration name in the first file, such as `Ledger.read`. A symbol requires
  TypeScript indexing and a single matching declaration. File-only steps work in every language.
- Paths use forward slashes. Exact repo-relative paths take priority over suffixes. A suffix must be
  unique in the entry's branch or across the whole map for workflow steps. Broken links fail the build.

See the loan workflow in [Shelf](../examples/shelf.json). For a local comparison, keep a previous export at
`before.local/atlas.html` beside the output. The reader links to it when present at build time.

### Language notes

**C/C++:** arrows come from `#include`. A quoted include looks next to the including file first, then at the
include roots; an angle include only looks at the roots, as the compiler does. The roots default to the repo
root, `include` and `src`, which covers the usual layout (`<project/thing.h>` in `include/project/thing.h`);
set `"includeRoots": ["libs", "include"]` in the model for anything else. An include that matches no file in
the repo is external, named by its first segment, so `<linux/videodev2.h>` reaches an outside service declared
with `"packages": ["linux"]`. Headers are boxes of their own: mark a utility header every file pulls in
(`log.h`, `utils.h`) `"quiet": true`, or the map is a hairball.

**Go:** `go.mod` (one or several) turns import paths into repo folders. A file links to the files of an
imported package that declare the names it uses, and to files of its own package whose top-level names it uses.
`vendor/` and `testdata/` are always skipped; add `"**/*_test.go"` to `exclude` to leave tests off the map.

**Salesforce DX:** each package directory in `sfdx-project.json` (`force-app`, `2gp-packages/<name>`, …) is one
Apex namespace. A class links to the classes in its own namespace whose names it uses. LWC `c/…` and
`@salesforce/apex/…` imports become arrows to the component or Apex class. Good `exclude` entries:
`"**/staticresources/**"`, `"**/__tests__/**"`, `"**/*Test.cls"`. Named Credentials are outside services:
`"detect": { "text": "callout:MyCredential" }`.

**Secrets:** never put a secret value in the model or notes. Name env vars by key only, if at all.

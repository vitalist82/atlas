# Atlas

Run `atlas` or `atlas open --root .` inside a project. The live reader opens automatically.
Only `atlas export --root .` builds standalone HTML from an existing `.atlas/model.json`.
Use `atlas scan --root . --json` to inspect coverage without a server.
Add `--trusted-project` on each command for installed dependency declarations.
Use `atlas stop --root .` in the same mode to shut down the reader.

Source analysis, diagrams and review work offline. Install the Atlas skill in
Claude Code or Codex for guided explanations. [Instructions](https://github.com/vitalist82/atlas)

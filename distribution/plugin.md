# Atlas

Open the Atlas skill in a local project to explore the application, follow a workflow or review changes. Use `/atlas:atlas` in Claude Code or `$atlas` in Codex. The plugin needs Node.js 20 or newer. It bundles TypeScript and the offline diagram renderer.

Use `--trusted-project` to include installed declaration files. Ask to share a guide only when you want to write the two portable JSON files into the project. Ask for `export` to build the original HTML page. The Claude plugin includes the original per-turn recorder for projects with an explicit `.atlas/model.json`. Both plugins provide optional read-only MCP tools. Atlas listens on loopback. Keep the local pairing code private and review any excerpts before sharing.

## Install from Git

Clone this branch once. Keep the clone in place. Run the install commands from its parent directory.

```sh
git clone --branch release --single-branch https://github.com/vitalist82/atlas.git atlas-release
```

### Claude Code

```sh
claude plugin marketplace add ./atlas-release
claude plugin install atlas@atlas
```

### Codex

```sh
codex plugin marketplace add ./atlas-release
codex plugin add atlas@atlas
```

For a ZIP installation, replace `./atlas-release` with the path to the folder containing both marketplace manifests. Start a fresh session in your project after installation. See the [installation and update guide](https://github.com/vitalist82/atlas/blob/main/docs/distribution.md).

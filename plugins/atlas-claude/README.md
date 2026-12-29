# Atlas

Use `/atlas:atlas` in Claude Code or `$atlas` in Codex to open **Live Atlas** in your browser. The live page includes Explore, Structure, Diagram, Workflows, Review and Files. Use **Diagram → Original Atlas** to view an existing export. Only an explicit `/atlas:atlas export` or `$atlas export` request creates or rebuilds the standalone HTML. The plugin needs Node.js 20 or newer and bundles TypeScript and the offline diagram renderer.

Use `--trusted-project` to include installed declaration files. Ask to share a guide only when you want to write the two portable JSON files into the project. The Claude plugin records turns in projects with `.atlas/model.json` for the next explicit export. Both plugins provide optional read-only MCP tools. Atlas listens on loopback. Keep the local pairing code private and review any excerpts before sharing.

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

## Update a release clone

Stop any running Atlas readers. In the existing `atlas-release` folder, run `git pull --ff-only`. Then update the plugin in your host.

**Claude Code**

```sh
claude plugin marketplace update atlas
claude plugin update atlas@atlas
```

**Codex**

```sh
codex plugin add atlas@atlas
```

Start a new session in your application and run `/atlas:atlas` or `$atlas`.

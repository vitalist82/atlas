# Distributing Atlas

This repository builds one skill, two native plugins and a standalone CLI. Each contains the reader, original HTML builder, TypeScript and the offline diagram renderer. Node.js is the only required runtime for the extracted bundles. Git enables repository history. The reader can open a plain folder too.

## Choose a distribution

Follow the [local installation instructions](../README.md#install). Install the generated marketplace or the personal skill. Use the same install location for updates. Avoid combining a personal skill and a plugin in the same profile.

| Artifact | Contents and use |
| --- | --- |
| `atlas-marketplace-VERSION.zip` | Extract once to a stable location. Add the extracted marketplace root in either host. Preserve dot directories and `node_modules`. |
| `atlas-skill-VERSION.zip` | Extract the whole `atlas` folder into the host's skills directory. This version has no hooks or MCP configuration. |
| `vitalist82-atlas-VERSION.tgz` | Install the CLI with npm or use it offline in a private tools directory. |
| `SHA256SUMS` | Compare all three files with the checksums from the release. |

A project needs no added dependencies for Atlas. To share the optional guide and walkthroughs with teammates, see [sharing a guide](local.md#share-a-guide). Each user has a separate cache and task history. The assistant uses its existing sign-in to write explanations. Atlas has no separate model account or API key.

## Install a published release

The generated `release` branch contains the bundled marketplaces. The default branch holds the source code. Claude Code's default marketplace points to the Claude plugin on `release` using a [Git subdirectory source](https://code.claude.com/docs/en/plugins/create-marketplace#choose-a-plugin-source).

**Claude Code**

```sh
claude plugin marketplace add vitalist82/atlas
claude plugin install atlas@atlas
```

Start a new session and use `/atlas:atlas` for Live Atlas. Only `/atlas:atlas export` builds the HTML. The Claude plugin records turns in projects with an explicit `.atlas/model.json` for the next export. Use the personal skill for `/atlas` without hooks.

**Codex**

```sh
codex plugin marketplace add vitalist82/atlas --ref release
codex plugin add atlas@atlas
```

Start a new conversation and use `$atlas` for Live Atlas. Use `$atlas export` to build the HTML. The standard Codex plugin excludes automatic hooks. Both plugins register optional read-only MCP tools. The skill also works through its bundled CLI.

## Updates

Stop active readers before upgrading. Include `--trusted-project` when stopping a workspace that was opened in that mode.

For Git installations, run the matching pair of commands, then start a fresh session.

```sh
claude plugin marketplace update atlas
claude plugin update atlas@atlas
```

```sh
codex plugin marketplace upgrade atlas
codex plugin add atlas@atlas
```

For a clone of the `release` branch, run `git pull --ff-only` inside the marketplace clone. Then run the same Claude commands or just `codex plugin add atlas@atlas` for Codex.

For extracted marketplaces, unpack the new ZIP separately and verify it before replacing the marketplace directory at its existing path. Use the same Claude commands. For Codex run just `codex plugin add atlas@atlas` because the marketplace is local. For a personal skill, replace its complete folder after preserving any customizations. Keep the previous ZIP to roll back to the last verified version. Stop running readers before rolling back.

## Standalone CLI

Use the CLI when you want the live map, search, trace and change review without installing an assistant plugin. The CLI can show an existing guide. Authoring new explanations requires an assistant or an explicitly supplied [guide document](../skills/atlas/references/authoring.md).

From the directory containing the tarball, select a tools directory outside the project. Substitute the current version and project path.

```sh
npm install --offline --ignore-scripts --no-audit --no-fund --prefix ./atlas-tools ./vitalist82-atlas-1.0.1.tgz
npm exec --offline --prefix ./atlas-tools -- atlas open --root ../your-project
```

Use `scan --json` for a headless check and `stop` to close the service. When the scoped package is published to npm you can also use `npx @vitalist82/atlas open` inside a project. npm publication is optional and separate from the GitHub release. The top-level Pi project is private on npm.

## Verify the build

Use Node 26 as pinned in `.nvmrc`, npm, Git, Bash and Python 3. On Windows put Git Bash on PATH. Use a fresh destination. Build steps refuse to overwrite a previous distribution.

```sh
npm ci --ignore-scripts
npm test
npm run build -- out/verified
npm pack ./out/verified/cli --pack-destination out/verified --offline --ignore-scripts --silent
python3 distribution/archive.py out/verified
npm run verify:dist -- out/verified/artifacts
```

On Windows use `python` for the archive step. You can also run `npm run verify:dist` for an ephemeral build without ZIPs. The verifier checks the manifests, installs the CLI offline and scans with a separate cold cache for each bundle. It transfers a cited guide to a second checkout, rebuilds a relative model, checks the original diagram, changes source and checks stale content and the task diff.

Set `ATLAS_NATIVE=1` to exercise real install and update commands in temporary profiles. Set `ATLAS_BROWSER=1` to exercise Playwright Chromium and MCP on both plugin copies. `ATLAS_TEST_MODULES` points to the tools directory containing `node_modules`. Optional `ATLAS_CLAUDE_BIN` and `ATLAS_CODEX_BIN` override the installed host executables. The [verification workflow](../.github/workflows/atlas.yml) pins test tools and runs both suites on Windows and Linux. No host account or API key is required to exercise the local installers and reader. See [measured results](local-verification.md).

## Release checklist

1. Run `node test/privacy.mjs` after staging. Review the staged diff and commit messages for private information. CI also scans the source with Gitleaks. Keep `package.json`, `package-lock.json`, `.claude-plugin/plugin.json`, `codex/plugin.json` and the server version in `skills/atlas/local/mcp.mjs` at the same stable `MAJOR.MINOR.PATCH` version. Update [the changelog](../CHANGELOG.md). Check the local build and both CI results.
2. Configure the GitHub `release` environment and permissions for the repository's release maintainers. Reserve the `release` branch for generated files. For optional npm publication, configure trusted publishing for `@vitalist82/atlas`, repository `vitalist82/atlas`, workflow `atlas.yml` and environment `release`. Set repository variable `ATLAS_PUBLISH_NPM=true` only after the package is ready.
3. When authorized to publish, push a matching `vMAJOR.MINOR.PATCH` tag in the source repository. Pull requests, branch pushes and manual verification runs cannot publish. A tag mismatch or any failing platform blocks the release job.
4. The release job checks the downloaded build's hashes, advances the marketplace branch without a force push and attaches both ZIPs, the npm tarball and checksums to the GitHub release. It publishes the tested tarball to npm only when enabled. Verify the release assets and an installation from Git. If a release fails partway, check which outputs already exist before retrying. Never move a published tag to different code.

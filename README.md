# Go Bot plugins

[English](README.md) · [简体中文](README.zh-CN.md)

Reviewed business plugins for [Go Bot](https://github.com/xyc999-ai/go-bot).
Plugin releases, display resources and the market catalog are published here,
independently of the Controller and Host images.

| Plugin | Capability |
| --- | --- |
| agent-browser | Browser automation and original upstream Skill |
| officecli | Word, PowerPoint and Excel workflows with upstream Skills |
| x | X tools through the official CLI/MCP integration |
| google-workspace | Gmail, Drive, Calendar and document workflows through gws |
| gemini-api | Google's native API CLI and its original upstream Skill |
| github | GitHub's official gh CLI, browser authorization and original gh Skill |

## Use

Open **Plugin market** in Go Bot. Install a plugin, enable it, and complete its
declared authorization flow if required. Users do not need a GitHub or npm token
for these public releases. Their account credentials stay in their own Host.

X, Google Workspace, Gemini API CLI and GitHub keep their native CLI credential
directories in the account data volume. Installation and activation recreate
the native directory links after Host replacement. The CLIs retain ownership of
their credential formats, refresh and logout; disabling keeps the saved files.

Go Bot reads [catalog.json](catalog.json), installs a selected release with pnpm,
and loads the installed package through its shared Cordis runtime. Existing
installations keep their selected versions; a new release offers an update.

## Develop

Requires Node.js 24.9+. Release preparation runs on a temporary Linux GitHub Actions runner with Bash, Git and Python; Docker is not required.

```bash
npm --prefix plugins/x ci --ignore-scripts
npm --prefix plugins/gemini-api ci --ignore-scripts
npm test
npm run check
```

Each `plugins/<id>/` contains a standard `package.json`, a `plugin.json` display
manifest, business code, optional resources and an installation script. Use
`package.json` lifecycle scripts to install dependencies. Cordis activation only
checks prerequisites and registers capabilities; disabling never uninstalls CLIs.

Packages with installation lifecycle scripts must also declare a `go-bot:check`
script. It verifies module loading, local commands and required bundled resources
without installing anything, checking authorization, or contacting business services.
Host runs it with `npm --ignore-scripts run go-bot:check` before recording a
successful installation and when restoring saved packages after a container upgrade.
Use official default dependency installs (for example, `npm install -g agent-browser`);
manage the wrapper plugin's version, without pinning or comparing third-party CLI versions.
An explicit install must really run the installer even if that CLI already exists.

Host invalidates an incomplete saved installation before attempting the latest
reviewed release once. Success restores its previous enabled preference; failure
leaves it uninstalled and is not retried on subsequent starts. Publish new immutable
plugin releases with the check script and update the catalog before deploying a
Host that requires this contract. Never overwrite previously published archives.
Host services are documented in the main repository's
[plugin SDK](https://github.com/xyc999-ai/go-bot/tree/main/extensions/sdk).

Keep framework modules such as Cordis and the Host SDK out of production
dependencies. The Host provides them; TypeScript projects can use development
dependencies and optional peer declarations for types.

## Optional background event notifications

Only GitHub PRs and Gmail currently contribute business events, using upstream
native receivers and a Go Bot Host supporting `ctx.host.proactive.notify`.
Other plugins keep their existing capabilities. Structured facts trigger
background research, which decides whether to notify the user.

- **GitHub:** ask the Agent to watch a specific github.com PR. The
  `pull_request_events` tool supports watch/unwatch/list and runs native
  `gh event listen --follow`. Up to 20 watches last for the current activation.
  Disabling/disconnecting stops them. Unsupported CLI or event access affects
  watching only; there is no business polling fallback.
- **Gmail:** open Google Workspace → Accounts and authorization → **Gmail
  notifications**. Enable Gmail API and Cloud Pub/Sub API in the project owning
  your Desktop OAuth client. Complete the separate OAuth flow: current native
  `gws gmail +watch` requires Gmail modify and Pub/Sub scopes. The plugin reads
  the project from the original client JSON, automatically names/creates its
  dedicated topic and pull subscription, and grants Gmail publisher access. The account needs permission to
  create/manage these resources and consume the subscription. No resource names
  are requested in the panel. Missing API/permissions fail only optional setup;
  ordinary Workspace connection and queries remain available. Only new INBOX
  mail metadata and a bounded snippet are forwarded. Calendar/Drive and label
  changes are excluded. Disconnecting Gmail notifications stops the mailbox
  watch while retaining the account. The only plugin timer renews that watch;
  event reception is handled by native `+watch`.

See [Gmail push setup](https://developers.google.com/workspace/gmail/api/guides/push)
and [Pub/Sub IAM](https://docs.cloud.google.com/pubsub/docs/access-control).
No common webhook receiver or restart event replay is added.

## Publish

1. Change the plugin and bump both manifest versions. Run the checks above.
2. In GitHub Actions, run **Publish plugins** on `main`, choosing a plugin or `all`.
3. The workflow prepares original upstream Skills directly on its temporary Linux runner,
   runs `npm pack`, and uploads a complete `<plugin>-v<version>` GitHub Release.
4. Only after the release assets exist does it update `catalog.json`, preserving
   older releases. Refresh the market to see the newly published version.

Do not modify executable packages or assets in an already published release.
Publish a new version. If upload succeeded but the catalog update failed, retry
the workflow; it checks the completed release before adding the catalog entry.

Optional local packaging preview on Linux (installs the official CLIs globally and prepares Skills; does not publish or modify the market). Normal releases use the temporary Actions runner, so no local preparation is needed:

```bash
bash scripts/prepare-upstream.sh
node scripts/catalog.mjs pack all out
```

`out/<plugin>/` contains the standard tarball, icon/tutorial resources and a
generated `release.json`. Generated packages and upstream Skill copies are
ignored by Git. Display copy comes from `plugin.json`; do not maintain a second
handwritten market description.

## License

MIT. Each plugin includes upstream licenses and third-party notices. Original
upstream Skills and assets retain their respective notices.

A maintainer can also publish all packages by pushing an explicit batch-release tag, e.g. `git tag plugins-release-20261126 && git push origin plugins-release-20261126`. Ordinary commits do not publish packages.

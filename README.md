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

Go Bot reads the [latest catalog](https://github.com/xyc999-ai/go-bot-plugins/releases/latest/download/catalog.json), installs the current reviewed package with pnpm,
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
- **Gmail:** connect the Google account with **Read and write**. This includes
  Gmail modify and Pub/Sub scopes in the ordinary account authorization; there
  is no separate Gmail notification entry or OAuth flow. Read-only scopes stay
  unchanged and do not enable notifications. Existing accounts without Pub/Sub
  access need to authorize the Google account again with Read and write.
  The native listener starts automatically for compatible accounts. Enable
  Gmail API and Cloud Pub/Sub API in the project owning your Desktop OAuth
  client. The plugin reads the project from the original client JSON, creates
  a dedicated topic and pull subscription, and grants Gmail publisher access.
  The account needs permission to create/manage these resources and consume
  the subscription. Missing APIs or permissions affect notifications only;
  ordinary Workspace access remains available. Only new INBOX mail metadata
  and a bounded snippet are forwarded; Calendar/Drive and label changes are
  excluded. Disabling the plugin or disconnecting the Google account stops
  local reception and watch renewal. The only plugin timer renews that watch;
  event reception is handled by native `+watch`.

See [Gmail push setup](https://developers.google.com/workspace/gmail/api/guides/push)
and [Pub/Sub IAM](https://docs.cloud.google.com/pubsub/docs/access-control).
No common webhook receiver or restart event replay is added.

## Publish

1. Change the plugin and bump both manifest versions. Run the checks above.
2. Run **Publish plugins** on `main`, selecting a plugin or `all` (the default).
3. Only selected plugins prepare upstream Skills and packages. Other packages and
   display files are copied from the previous publication. Already published
   versions always reuse their exact tarball bytes rather than repacking changed
   upstream Skills. A first complete publication requires `all`.
4. One `plugins-<source-commit>-<run>` Release contains all plugin tarballs, one
   `assets.zip`, and a complete current `catalog.json`. It remains a draft until all
   attachments upload, then becomes public and latest. There is no catalog commit
   back to the source branch. Interrupted drafts can be resumed without clobbering
   existing attachments.

Hosts read `releases/latest/download/catalog.json`. Market descriptions, icons and
tutorials always follow that latest catalog, independently of installed versions.
The resource ZIP groups icons/tutorials under `<plugin-id>/<file>` and is extracted
on demand into `/tmp/go-bot/assets/plugins/`. It is disposable Host container cache,
not account data. Clients load these files through their Host and Controller;
video HEAD, Range and conditional requests remain supported. Healthy installed
plugins keep running; explicit updates and damaged-installation recovery use the
latest package. Historical Releases stay immutable but are not market lookups.

Optional local packaging preview on Linux (prepares official CLI/Skill resources,
but does not publish):

```bash
bash scripts/prepare-upstream.sh x
node scripts/catalog.mjs pack x
```

`out/<plugin>/` contains tarballs, display resources and generated `release.json`.
The release script combines those into one full publication. Generated outputs and
upstream Skill copies are ignored by Git. Display copy comes from `plugin.json`.
Pushing an explicit `plugins-release-<label>` tag publishes all plugins; ordinary
commits do not publish. Never overwrite a published attachment.

## License

MIT. Each plugin includes upstream licenses and third-party notices. Original
upstream Skills and assets retain their respective notices.

A maintainer can also publish all packages by pushing an explicit batch-release tag, e.g. `git tag plugins-release-20261126 && git push origin plugins-release-20261126`. Ordinary commits do not publish packages.

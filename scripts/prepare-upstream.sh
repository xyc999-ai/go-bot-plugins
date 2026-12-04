#!/usr/bin/env bash
# Assemble original upstream Skills into first-party plugin packages.
# Runs on the temporary Linux release runner; local use installs official CLIs globally.
set -euo pipefail
cd "$(dirname "$0")/../plugins"
export DISABLE_TELEMETRY=1
selected="${1:-all}"
case "$selected" in all|agent-browser|officecli|x|google-workspace|gemini-api|github) ;; *) echo 'Unknown plugin' >&2; exit 1;; esac
wants() { [ "$selected" = all ] || [ "$selected" = "$1" ]; }
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
if wants agent-browser; then
node agent-browser/scripts/install.mjs
(
  cd "$work"
  npx --yes skills@1.8.1 add vercel-labs/agent-browser#1cc19526f3641c8543d55aa6700e7c55b37ac356 --skill agent-browser --agent codex --copy --yes
)
mkdir -p agent-browser/skills
cp -a "$work/.agents/skills/agent-browser" agent-browser/skills/
test -s agent-browser/skills/agent-browser/SKILL.md
fi
mkdir -p "$work/home/.agents"
export HOME="$work/home" DOTNET_SYSTEM_GLOBALIZATION_INVARIANT=1
if wants officecli; then
node officecli/scripts/install.mjs
# Official installer exports complete embedded resources, not just SKILL.md.
officecli skills codex
for skill in word excel pptx academic-paper data-dashboard financial-model pitch-deck word-form morph-ppt morph-ppt-3d; do
  officecli skills install "$skill" codex
done
cp -a "$HOME/.agents/skills" officecli/
for skill in officecli officecli-docx officecli-xlsx officecli-pptx officecli-academic-paper officecli-data-dashboard officecli-financial-model officecli-pitch-deck officecli-word-form morph-ppt morph-ppt-3d; do
  test -s "officecli/skills/$skill/SKILL.md"
done
test -s officecli/skills/morph-ppt/reference/styles/INDEX.md
# Original upstream licenses are source-controlled with each wrapper.
test -s officecli/UPSTREAM_LICENSE

fi

if wants google-workspace; then
# Official Skills CLI copies complete original Google Workspace Skills/resources.
mkdir -p "$work/gws"
(
  cd "$work/gws"
  npx --yes skills@1.8.1 add googleworkspace/cli#cd3697e07eb520056dcf142d0c7439bbb9ba32e9 --skill '*' --agent codex --copy --yes
)
cp -a "$work/gws/.agents/skills" google-workspace/
test -s google-workspace/skills/gws-shared/SKILL.md
test -s google-workspace/skills/gws-gmail/SKILL.md
test -s google-workspace/UPSTREAM_LICENSE

fi

if wants gemini-api; then
# Google's documented Skills CLI flow copies the complete original CLI Skill.
mkdir -p "$work/gemini"
(
  cd "$work/gemini"
  npx --yes skills add google-gemini/gemini-skills --skill gemini-api-cli --agent codex --copy --yes
)
mkdir -p gemini-api/skills
cp -a "$work/gemini/.agents/skills/gemini-api-cli" gemini-api/skills/
test -s gemini-api/skills/gemini-api-cli/SKILL.md
test -s gemini-api/UPSTREAM_LICENSE

fi

if wants github; then
# GitHub publishes its own gh Skill in the official CLI repository. Copy the
# original Skill/resources using the same release-time flow as the other CLIs.
mkdir -p "$work/github"
(
  cd "$work/github"
  npx --yes skills add cli/cli --skill gh --agent codex --copy --yes
)
mkdir -p github/skills
cp -a "$work/github/.agents/skills/gh" github/skills/
test -s github/skills/gh/SKILL.md
test -s github/UPSTREAM_LICENSE
fi

# Third-party notices

This MIT-licensed wrapper installs Google's official Gemini API CLI from
https://github.com/google-gemini/gemini-api-cli using its official installer.
The upstream CLI is Apache-2.0; see UPSTREAM_LICENSE. Its installer selects the
latest official release by default; this wrapper does not pin or compare CLI versions.

The original `gemini-api-cli` agent Skill is copied unchanged from Google's
[gemini-skills repository](https://github.com/google-gemini/gemini-skills/tree/main/skills/gemini-api-cli)
using the Skills CLI installation documented by Google, then bundled under
`skills/gemini-api-cli/`. The Skill repository uses Apache-2.0; see UPSTREAM_LICENSE.

YAML parsing uses the `yaml` npm package (ISC), resolved by pnpm.

The native CLI configuration directory is linked to the account data volume
during installation and activation. The CLI configuration format is unchanged.

The icon is Google's official AI Studio product mark, obtained from
https://www.gstatic.com/images/branding/productlogos/ai_studio/v1/web-512dp/logo_ai_studio_color_1x_web_512dp.png
and used to identify this integration. Google retains its trademarks.

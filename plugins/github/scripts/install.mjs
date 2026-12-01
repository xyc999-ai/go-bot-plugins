import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { prepareCredentials } from '../src/credentials-directory.mjs'
import { verifyCLI } from '../src/native-cli.mjs'

if (process.platform !== 'linux') throw new Error('Install the GitHub plugin inside the Linux Go Bot Host.')
await prepareCredentials()
const directory = await mkdtemp(path.join(tmpdir(), 'go-bot-github-install-'))
try {
  // Use GitHub's official APT repository and its default current package. An
  // explicit installation always reinstalls gh, even when it is already present.
  const key = path.join(directory, 'githubcli-archive-keyring.gpg')
  execFileSync('curl', ['--fail', '--silent', '--show-error', '--location', '--retry', '2', '--connect-timeout', '15', '--max-time', '120', 'https://cli.github.com/packages/githubcli-archive-keyring.gpg', '--output', key], { stdio: 'inherit' })
  await mkdir('/etc/apt/keyrings', { recursive: true })
  await mkdir('/etc/apt/sources.list.d', { recursive: true })
  execFileSync('install', ['-m', '0644', key, '/etc/apt/keyrings/githubcli-archive-keyring.gpg'], { stdio: 'inherit' })
  const arch = execFileSync('dpkg', ['--print-architecture'], { encoding: 'utf8' }).trim()
  if (!['amd64', 'arm64'].includes(arch)) throw new Error('Unsupported GitHub CLI Host architecture.')
  await writeFile('/etc/apt/sources.list.d/github-cli.list', `deb [arch=${arch} signed-by=/etc/apt/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main\n`, { mode: 0o644 })
  const env = { ...process.env, DEBIAN_FRONTEND: 'noninteractive' }
  execFileSync('apt-get', ['update'], { stdio: 'inherit', env, timeout: 5 * 60_000 })
  execFileSync('apt-get', ['install', '--yes', '--reinstall', '--no-install-recommends', 'gh'], { stdio: 'inherit', env, timeout: 5 * 60_000 })
  await verifyCLI()
} finally { await rm(directory, { recursive: true, force: true }) }

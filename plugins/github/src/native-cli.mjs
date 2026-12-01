import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { stripVTControlCharacters } from 'node:util'
import { nativeDirectory } from './credentials-directory.mjs'

const exec = promisify(execFile)

export function cliEnvironment() {
  const env = { ...process.env }
  // Account inspection and login must refer to this CLI's own persisted grant.
  for (const key of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN', 'GH_HOST', 'GH_DEBUG', 'DEBUG', 'GH_FORCE_TTY', 'GH_PROMPT_DISABLED']) delete env[key]
  return { ...env, GH_CONFIG_DIR: nativeDirectory(), GH_NO_UPDATE_NOTIFIER: '1', GH_NO_EXTENSION_UPDATE_NOTIFIER: '1', NO_COLOR: '1' }
}

export async function run(args, { signal } = {}) {
  try {
    return await exec('gh', args, { env: cliEnvironment(), signal, timeout: 30_000, maxBuffer: 256 << 10, encoding: 'utf8' })
  } catch (error) {
    signal?.throwIfAborted()
    throw new Error('GitHub CLI command failed. Check the connection or reconnect GitHub in the plugin market.')
  }
}

export async function verifyCLI() {
  try { await run(['--version']); await run(['auth', 'status', '--help']) }
  catch { throw new Error('GitHub CLI is not ready. Install the plugin again to prepare the official CLI.') }
}

export async function inspectAccount(signal) {
  const { stdout } = await run(['auth', 'status', '--active', '--hostname', 'github.com', '--json', 'hosts'], { signal })
  let result
  try { result = JSON.parse(stdout) } catch { throw new Error('Could not read the GitHub CLI account status.') }
  if (!result?.hosts || typeof result.hosts !== 'object' || Array.isArray(result.hosts)) throw new Error('Could not read the GitHub CLI account status.')
  const entries = result.hosts['github.com'] ?? []
  if (!Array.isArray(entries)) throw new Error('Could not read the GitHub CLI account status.')
  const account = entries.find(entry => entry.active === true)
  if (account?.state === 'timeout') throw new Error('Could not reach GitHub to check this account. Try again when the connection is available.')
  const configured = account?.state === 'success' && typeof account.login === 'string' && !!account.login
  return { configured: !!configured, ...(configured ? { accountLabel: account.login } : {}) }
}

// gh owns device-code exchange, polling, token persistence and refresh. The
// wrapper relays only the login URL/code through the protected account panel.
export function login(signal, { timeoutMs = 10 * 60_000 } = {}) {
  signal?.throwIfAborted()
  const child = spawn('gh', ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web', '--skip-ssh-key', '--insecure-storage'], {
    env: cliEnvironment(), stdio: ['pipe', 'pipe', 'pipe'], detached: process.platform !== 'win32',
  })
  let output = '', resolved = false, failure, expiry
  const pending = Promise.withResolvers()
  pending.promise.catch(() => {})
  const stop = () => {
    if (!child.pid || child.exitCode !== null || child.signalCode !== null) return
    try { process.kill(-child.pid, 'SIGTERM') } catch { child.kill() }
    const force = setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL') } catch { child.kill('SIGKILL') } }, 2000)
    force.unref(); child.once('close', () => clearTimeout(force))
  }
  const cancel = () => { failure = signal.reason || new Error('GitHub authorization was cancelled.'); stop() }
  const done = new Promise((resolve, reject) => {
    child.once('error', () => {
      failure ??= new Error('Could not start GitHub CLI authorization. Install the plugin again.')
      pending.reject(failure)
    })
    child.once('close', code => {
      clearTimeout(expiry); signal?.removeEventListener('abort', cancel)
      if (!resolved) pending.reject(failure || new Error('GitHub CLI did not provide a device authorization link and code. Start again.'))
      if (code === 0 && !failure) resolve()
      else reject(failure || new Error('GitHub authorization did not complete. Check access in GitHub or start again.'))
    })
  })
  done.catch(() => {})
  const collect = data => {
    output += data.toString('utf8')
    if (Buffer.byteLength(output) > 128 << 10) {
      failure = new Error('GitHub CLI returned an unexpected authorization response.'); stop(); return
    }
    const plain = stripVTControlCharacters(output)
    const code = plain.match(/one-time code:\s*([A-Z0-9]{4}-[A-Z0-9]{4})(?=\s)/i)?.[1]
    const urls = plain.match(/https:\/\/[^\s<>"\x1b]+(?=[\s<>"\x1b])/g) || []
    for (const raw of urls) {
      let url
      try { url = new URL(raw) } catch { continue }
      if (!resolved && code && url.origin === 'https://github.com' && url.pathname === '/login/device' && !url.username && !url.password && !url.hash) {
        resolved = true; pending.resolve({ url: url.href, code }); break
      }
    }
  }
  child.stdout.on('data', collect); child.stderr.on('data', collect)
  child.stdin.on('error', () => {}); child.stdin.end()
  expiry = setTimeout(() => { failure = new Error('GitHub authorization timed out. Start again to get a new code.'); stop() }, timeoutMs)
  expiry.unref()
  signal?.addEventListener('abort', cancel, { once: true }); if (signal?.aborted) cancel()
  return { challenge: pending.promise, done, stop }
}

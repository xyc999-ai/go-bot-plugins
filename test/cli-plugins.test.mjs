import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { verifyCLI } from '../plugins/officecli/src/cli.mjs'

test('Office activation requires a working CLI and accepts upstream version changes', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'go-bot-cli-'))
  t.after(() => rm(directory, {recursive:true, force:true}))
  const command = join(directory, 'officecli')
  await assert.rejects(verifyCLI(command), /Reinstall the plugin/)
  await writeFile(command, '#!/bin/sh\nprintf "1.0.163\\n"\n', {mode:0o755})
  await verifyCLI(command)
  await writeFile(command, '#!/bin/sh\nprintf "1.0.160\\n"\n', {mode:0o755})
  await verifyCLI(command)
  await writeFile(command, '#!/bin/sh\nexit 1\n', {mode:0o755})
  await assert.rejects(verifyCLI(command), /Reinstall the plugin/)
})

test('agent-browser install always uses npm defaults and accepts any usable upstream version', async t => {
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const { readFile, mkdir } = await import('node:fs/promises')
  const directory = await mkdtemp(join(tmpdir(), 'go-bot-agent-default-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const bin = join(directory, 'bin'); await mkdir(bin)
  const calls = join(directory, 'npm-calls')
  await writeFile(join(bin, 'npm'), '#!/bin/sh\nprintf "%s\\n" "$*" >> "$PLUGIN_TEST_CALLS"\n', { mode: 0o755 })
  await writeFile(join(bin, 'agent-browser'), '#!/bin/sh\nif [ "$1" = "--version" ]; then printf "agent-browser 99.8.7\\n"; else printf "core guide\\n"; fi\n', { mode: 0o755 })
  const run = promisify(execFile)
  const script = new URL('../plugins/agent-browser/scripts/install.mjs', import.meta.url)
  const env = { ...process.env, PATH: bin + ':' + process.env.PATH, PLUGIN_TEST_CALLS: calls }
  await run(process.execPath, [script.pathname], { env })
  await run(process.execPath, [script.pathname], { env })
  assert.deepEqual((await readFile(calls, 'utf8')).trim().split('\n'), ['install -g agent-browser', 'install -g agent-browser'])
})

test('Gemini installer always uses the official default release and ignores inherited version pins', async t => {
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const { readFile, mkdir } = await import('node:fs/promises')
  const directory = await mkdtemp(join(tmpdir(), 'go-bot-gemini-default-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const bin = join(directory, 'bin'); await mkdir(bin)
  const calls = join(directory, 'installer-calls')
  const installer = join(directory, 'official-installer.sh')
  await writeFile(installer, '#!/bin/sh\ntest -z "${GEMINI_VERSION+x}" && test -z "${GEMINI_INSTALL_DIR+x}" || exit 9\nprintf "default-latest\\n" >> "$PLUGIN_TEST_CALLS"\n')
  await writeFile(join(bin, 'curl'), '#!' + process.execPath + '\n' + `
const fs = require('node:fs'), args = process.argv.slice(2);
if (!args.includes('https://raw.githubusercontent.com/google-gemini/gemini-api-cli/main/scripts/install.sh')) process.exit(8);
fs.copyFileSync(process.env.PLUGIN_TEST_INSTALLER, args[args.indexOf('--output') + 1]);
`, { mode: 0o755 })
  await writeFile(join(bin, 'gemini-api'), '#!/bin/sh\nif [ "$1" = "--version" ]; then printf "gemini-api 99.8.7\\n"; elif [ "$1" != "--help" ]; then exit 8; fi\n', { mode: 0o755 })
  const run = promisify(execFile)
  const env = { ...process.env, HOME: join(directory, 'home'), DSH_HOME: join(directory, 'account-data'), PATH: bin + ':' + process.env.PATH, PLUGIN_TEST_CALLS: calls, PLUGIN_TEST_INSTALLER: installer, GEMINI_VERSION: 'old-pinned-release', GEMINI_INSTALL_DIR: '/unwanted/custom/install' }
  const script = new URL('../plugins/gemini-api/scripts/install.mjs', import.meta.url)
  await run(process.execPath, [script.pathname], { env })
  await run(process.execPath, [script.pathname], { env })
  assert.deepEqual((await readFile(calls, 'utf8')).trim().split('\n'), ['default-latest', 'default-latest'])
})

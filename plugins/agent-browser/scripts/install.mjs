import { run } from '../src/cli.mjs'
import { verify } from '../src/prepare.mjs'
// Installation always uses the official package manager's default version.
await run('npm', ['install', '-g', 'agent-browser'])
await verify()

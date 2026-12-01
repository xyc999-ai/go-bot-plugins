import { access } from 'node:fs/promises'
import { run } from '../src/native-cli.mjs'
await run('gws', ['--version'])
await access(new URL('../skills/gws-shared/SKILL.md', import.meta.url))

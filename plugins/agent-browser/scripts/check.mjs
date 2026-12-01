import { access } from 'node:fs/promises'
import { verify } from '../src/prepare.mjs'
await verify()
await access(new URL('../skills/agent-browser/SKILL.md', import.meta.url))

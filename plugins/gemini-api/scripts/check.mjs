import { access } from 'node:fs/promises'
import { verifyCLI } from '../src/native-cli.mjs'
await verifyCLI()
await access(new URL('../skills/gemini-api-cli/SKILL.md', import.meta.url))

import { verifyCLI, run } from './cli.mjs'
export async function verify() {
  await verifyCLI('agent-browser')
  await run('agent-browser', ['skills', 'get', 'core'])
}

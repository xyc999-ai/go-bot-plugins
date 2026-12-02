import { prepareCredentials } from './credentials-directory.mjs'
import { verifyCLI, inspectAccount, login, run } from './native-cli.mjs'
import { registerPullRequestEvents } from './events.mjs'

export const name = 'github'
export const inject = ['host']

export async function authorize(session) {
  if (session.method !== 'oauth') throw new Error('Select Connect GitHub account.')
  const cli = login(session.signal)
  try {
    const challenge = await cli.challenge
    await session.notify({ message: 'Open GitHub, enter this one-time code and approve GitHub CLI access. This panel updates when authorization finishes.', ...challenge })
    await cli.done
    if (!(await inspectAccount(session.signal)).configured) throw new Error('GitHub CLI did not confirm a connected account. Start authorization again.')
  } finally { cli.stop() }
}

export async function apply(ctx) {
  await prepareCredentials()
  await verifyCLI()
  await ctx.host.skills.registerDirectory('skills')
  const events = await registerPullRequestEvents(ctx)
  await ctx.host.authorization.register({
    key: 'account', title: 'GitHub', methods: [{ id: 'oauth', label: 'Connect GitHub account' }],
    inspect: ({ signal }) => inspectAccount(signal),
    disconnect: async ({ signal }) => { await events.stopAll(); await run(['auth', 'logout', '--hostname', 'github.com'], { signal }) },
    run: session => authorize(session),
  })
}

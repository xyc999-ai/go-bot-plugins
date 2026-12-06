import { verify } from './prepare.mjs'
import { BrowserSessions } from './browser-sessions.mjs'
export const name = 'agent-browser'
export const inject = ['host']
export async function apply(ctx) {
  await verify()
  await ctx.host.skills.registerDirectory('skills')
  let browsers
  const stream = await ctx.host.streams.register({ name: 'browser', request: (input, context) => browsers.request(input, context) })
  browsers = new BrowserSessions(stream)
  ctx.effect(() => () => browsers.stop(), 'Browser sessions')
  await browsers.start()
}

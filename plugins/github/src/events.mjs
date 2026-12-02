import { cliEnvironment, inspectAccount, run } from './native-cli.mjs'
import { eventStream } from './event-stream.mjs'

export const pullRequestEventTypes = [
  'com.github.pull_request.review.submitted.v1',
  'com.github.pull_request.state.changed.v1',
  'com.github.pull_request.head.changed.v1',
  'com.github.pull_request.merge_conflict.v1',
  'com.github.pull_request.check_suite.status.changed.v1',
]

export function pullRequestURL(value) {
  let url
  try { url = new URL(value) } catch { throw new Error('Provide a github.com pull request URL.') }
  if (url.origin !== 'https://github.com' || url.username || url.password || url.search || url.hash || !/^\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*\/?$/.test(url.pathname)) throw new Error('Provide a github.com pull request URL.')
  return url.href.replace(/\/$/, '')
}

export async function registerPullRequestEvents(ctx) {
  const lifetime = new AbortController(), listeners = new Map()
  const stop = async url => {
    const listener = listeners.get(url)
    if (!listener) return
    listeners.delete(url); listener.controller.abort()
    await listener.stream.done.catch(() => {})
  }
  const stopAll = async () => { await Promise.all([...listeners.keys()].map(stop)) }
  ctx.effect(() => async () => { lifetime.abort(); await stopAll() }, 'GitHub PR events')
  await ctx.host.tools.register({
    name: 'pull_request_events',
    description: 'Watch, unwatch or list github.com PR event listeners. Use watch when the user wants follow-up on a specific PR. Native gh events trigger background research; no polling or automatic user delivery. Watches last for this plugin activation.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['action'], properties: {
      action: { type: 'string', enum: ['watch', 'unwatch', 'list'] }, url: { type: 'string', description: 'Required for watch/unwatch: https://github.com/OWNER/REPO/pull/NUMBER' },
    } },
    async execute(args, call) {
      const signal = AbortSignal.any([lifetime.signal, call.signal])
      signal.throwIfAborted()
      if (args.action !== 'list') {
        const url = pullRequestURL(args.url)
        if (args.action === 'unwatch') await stop(url)
        else if (args.action === 'watch') {
          if (!listeners.has(url)) {
            if (typeof ctx.host.proactive?.notify !== 'function') throw new Error('Update the Go Bot Host to enable structured plugin event notifications.')
            if (listeners.size >= 20) throw new Error('Stop an existing PR listener before watching another PR (maximum 20).')
            await run(['event', 'listen', '--help'], { signal })
            if (!(await inspectAccount(signal)).configured) throw new Error('Connect GitHub in the plugin market before watching PR events.')
            signal.throwIfAborted()
            const controller = new AbortController(), seen = new Set()
            const stream = eventStream('gh', ['event', 'listen', '--resource', url, '--event', pullRequestEventTypes.join(','), '--follow'], {
              env: cliEnvironment(), signal: AbortSignal.any([lifetime.signal, controller.signal]),
              async receive(event) {
                if (!pullRequestEventTypes.includes(event.type) || !event.data || typeof event.data !== 'object' || Array.isArray(event.data)) return
                if (typeof event.id === 'string' && seen.has(event.id)) return
                if (Buffer.byteLength(JSON.stringify(event.data)) > 24 << 10) throw new Error('PR event is too large.')
                const receipt = await ctx.host.proactive.notify({ type: event.type,
                  ...(typeof event.time === 'string' ? { occurredAt: event.time } : {}),
                  data: { pullRequestUrl: url, ...(typeof event.id === 'string' ? { eventId: event.id } : {}), event: event.data },
                })
                if (receipt.accepted && typeof event.id === 'string') {
                  seen.add(event.id); if (seen.size > 256) seen.delete(seen.values().next().value)
                } else if (!receipt.accepted && !['disabled', 'not-ready'].includes(receipt.reason)) ctx.logger.warn('Background research did not accept a GitHub PR event.')
              },
            })
            const listener = { controller, stream }
            listeners.set(url, listener)
            stream.done.catch(() => { if (!lifetime.signal.aborted && !controller.signal.aborted) ctx.logger.warn('GitHub PR event listener stopped. Check native gh event support and PR access, then watch the PR again.') }).finally(() => { if (listeners.get(url) === listener) listeners.delete(url) })
            await stream.started
          }
        } else throw new Error('Choose watch, unwatch or list.')
      }
      const data = { watching: [...listeners.keys()] }
      return { content: [{ type: 'text', text: JSON.stringify(data) }], data }
    },
  })
  const { instanceId } = await ctx.host.info()
  ctx.on('host/authorization-changed', event => {
    if (event.instanceId === instanceId && event.key === 'account' && event.phase !== 'authorized') void stopAll().catch(() => {})
  })
  return { stopAll }
}

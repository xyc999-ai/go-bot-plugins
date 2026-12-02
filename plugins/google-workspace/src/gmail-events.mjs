import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { privateJSON, run } from './native-cli.mjs'
import { eventStream } from './event-stream.mjs'

export const pubsubScope = 'https://www.googleapis.com/auth/pubsub'
export const gmailEventScopes = ['https://www.googleapis.com/auth/gmail.modify', pubsubScope]

export function gmailResources(topic, subscription) {
  const match = /^projects\/([a-z0-9][a-z0-9-]{0,62})\/topics\/([A-Za-z][A-Za-z0-9._~+%-]{2,254})$/.exec(topic)
  const sub = /^projects\/([a-z0-9][a-z0-9-]{0,62})\/subscriptions\/([A-Za-z][A-Za-z0-9._~+%-]{2,254})$/.exec(subscription)
  if (!match || !sub || match[1] !== sub[1]) throw new Error('Provide full Pub/Sub topic and pull subscription names in the same Google Cloud project.')
  return { topic, subscription }
}

// Keep only a bounded metadata view. The background Agent can fetch the message
// by ID through the existing gws Skill; no model is involved in this mapping.
export function gmailEvent(message) {
  if (typeof message?.id !== 'string' || !message.id || !Array.isArray(message.labelIds) || !message.labelIds.includes('INBOX')) return null
  const headers = {}
  for (const row of message.payload?.headers ?? []) {
    const name = typeof row.name === 'string' ? row.name.toLowerCase() : ''
    if (['from', 'to', 'subject', 'date'].includes(name) && typeof row.value === 'string') headers[name] = row.value.slice(0, 500)
  }
  const at = Number(message.internalDate)
  return { type: 'gmail.message_added',
    ...(Number.isFinite(at) && at > 0 && at < 8.64e15 ? { occurredAt: new Date(at).toISOString() } : {}),
    data: { id: message.id, threadId: message.threadId ?? null, headers,
      snippet: typeof message.snippet === 'string' ? message.snippet.slice(0, 1000) : '',
      snippetTruncated: typeof message.snippet === 'string' && message.snippet.length > 1000,
    },
  }
}

export async function registerGmailEvents(ctx, directory, authorize) {
  const file = path.join(directory, 'gmail-events.json'), lifetime = new AbortController()
  let current, listenerFailed = false, serial = Promise.resolve()
  const config = async (includeDisabled = false) => {
    let value
    try { value = JSON.parse(await readFile(file, 'utf8')) } catch (error) { if (error.code === 'ENOENT') return null; throw new Error('Could not read the Gmail events configuration. Configure Gmail notifications again.') }
    if (value.enabled === false && !includeDisabled) return null
    return gmailResources(value.topic, value.subscription)
  }
  const stopRunning = async () => {
    const previous = current; current = undefined
    if (!previous) return
    clearTimeout(previous.timer); previous.controller.abort()
    await previous.stream?.done.catch(() => {})
  }
  const stop = async () => { await stopRunning(); await serial.catch(() => {}); await stopRunning() }
  ctx.effect(() => async () => { lifetime.abort(); await stop() }, 'Gmail events')

  const watch = async (resources, signal) => {
    const { stdout } = await run('gws', ['gmail', 'users', 'watch', '--params', JSON.stringify({ userId: 'me' }), '--json', JSON.stringify({ topicName: resources.topic, labelIds: ['INBOX'], labelFilterBehavior: 'INCLUDE' })], { signal })
    let response
    try { response = JSON.parse(stdout) } catch { throw new Error('Gmail did not confirm its mailbox watch.') }
    const expiration = Number(response.expiration)
    if (!response.historyId || !Number.isFinite(expiration) || expiration <= Date.now()) throw new Error('Gmail did not confirm its mailbox watch. Check Gmail publish access to the topic.')
    return expiration
  }
  const seen = new Set()
  const receive = async message => {
    const event = gmailEvent(message)
    if (!event || seen.has(event.data.id)) return
    const receipt = await ctx.host.proactive.notify(event)
    if (receipt.accepted) { seen.add(event.data.id); if (seen.size > 512) seen.delete(seen.values().next().value) }
    else if (!['disabled', 'not-ready'].includes(receipt.reason)) ctx.logger.warn('Background research did not accept a Gmail event.')
  }
  const refresh = () => serial = serial.catch(() => {}).then(async () => {
    await stopRunning()
    const resources = await config()
    if (!resources) return
    listenerFailed = false
    lifetime.signal.throwIfAborted()
    const active = { controller: new AbortController() }; current = active
    const signal = AbortSignal.any([lifetime.signal, active.controller.signal])
    try {
      await run('gws', ['gmail', '+watch', '--help'], { signal })
      const expiration = await watch(resources, signal)
      active.stream = eventStream('gws', ['gmail', '+watch', '--subscription', resources.subscription, '--msg-format', 'metadata'], {
        env: process.env, signal,
        receive,
      })
      // This timer renews the native mailbox subscription; it does not query
      // messages or implement a business polling loop.
      const renew = expiration => {
        active.timer = setTimeout(async () => {
          try { renew(await watch(resources, signal)) }
          catch { if (!signal.aborted) { listenerFailed = true; ctx.logger.warn('Gmail event subscription renewal failed. Configure Gmail notifications again.') } active.controller.abort() }
        }, Math.min(24 * 60 * 60_000, Math.max(60_000, expiration - Date.now() - 60 * 60_000)))
        active.timer.unref()
      }
      renew(expiration)
      active.stream.done.catch(() => { if (!signal.aborted) { listenerFailed = true; ctx.logger.warn('Gmail event listener stopped. Check native gws support, Pub/Sub access and the pull subscription, then reconnect Gmail notifications.') } }).finally(() => { clearTimeout(active.timer); if (current === active) current = undefined })
      await active.stream.started
    } catch (error) { if (!signal.aborted) listenerFailed = true; await stopRunning(); throw error }
  })

  // Native +watch owns Pub/Sub creation and IAM. Its setup command emits
  // resource references on stderr and message NDJSON on stdout. Parse only
  // those references; do not expose provider diagnostics or credentials.
  const provision = async (project, signal) => {
    let previous
    try { previous = await config(true) } catch { /* A new setup can repair invalid local references. */ }
    if (previous?.topic.split('/')[1] === project) return previous
    const { stdout, stderr } = await run('gws', ['gmail', '+watch', '--project', project, '--label-ids', 'INBOX', '--msg-format', 'metadata', '--once'], { signal })
    const topics = [...new Set(stderr.match(/projects\/[a-z0-9-]+\/topics\/[A-Za-z0-9._~+%-]+/g) ?? [])]
    const subscriptions = [...new Set(stderr.match(/projects\/[a-z0-9-]+\/subscriptions\/[A-Za-z0-9._~+%-]+/g) ?? [])]
    if (topics.length !== 1 || subscriptions.length !== 1) throw new Error('The native Gmail watcher did not return unambiguous topic/subscription references.')
    const resources = gmailResources(topics[0], subscriptions[0])
    if (resources.topic.split('/')[1] !== project) throw new Error('The native Gmail watcher used an unexpected Google Cloud project.')
    // The setup pull may already contain new mail. Keep these facts for the
    // normal event path rather than dropping them when setup completes.
    return { ...resources, initialMessages: stdout.trim() ? stdout.trim().split('\n').map(line => JSON.parse(line)) : [] }
  }

  await ctx.host.authorization.register({
    key: 'gmail-events', title: 'Gmail notifications',
    methods: [{ id: 'pubsub', label: 'Enable Gmail new-mail events' }],
    async inspect({ signal } = {}) {
      const resources = await config()
      if (!resources || listenerFailed) return { configured: false }
      const { stdout } = await run('gws', ['auth', 'status'], { signal })
      let status
      try { status = JSON.parse(stdout) } catch { throw new Error('Could not read native Google authorization status.') }
      return { configured: status.auth_method === 'oauth2' && status.has_refresh_token === true && status.token_valid !== false && status.encryption_valid !== false }
    },
    async run(session) {
      if (session.method !== 'pubsub') throw new Error('Select Enable Gmail new-mail events.')
      if (typeof ctx.host.proactive?.notify !== 'function') throw new Error('Update the Go Bot Host to enable structured plugin event notifications.')
      await stop()
      await session.notify({message:'Enable Gmail API and Cloud Pub/Sub API in your OAuth app project. Gmail notifications require Gmail read/modify and Pub/Sub access. After authorization the plugin will create a dedicated topic and pull subscription and grant Gmail publisher access; your Google account needs Pub/Sub resource management permission. Received events contain inbox metadata. This optional setup does not affect ordinary Workspace use.'})
      await authorize(session, directory, { extraScopes: gmailEventScopes })
      const client = JSON.parse(await readFile(path.join(directory, 'client_secret.json'), 'utf8'))
      const project = client.installed?.project_id
      if (typeof project !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(project)) throw new Error('The Desktop OAuth client JSON must include its Google Cloud project_id. Reconnect with the original downloaded JSON.')
      const signal = AbortSignal.any([session.signal, AbortSignal.timeout(120_000)])
      try {
        const resources = await provision(project, signal)
        await watch(resources, signal)
        const { initialMessages = [], ...references } = resources
        await privateJSON(file, references)
        listenerFailed = false
        for (const message of initialMessages) {
          try { await receive(message) } catch { ctx.logger.warn('A Gmail setup event could not be submitted to background research.') }
        }
      } catch {
        throw new Error('Gmail notifications could not be enabled. Enable Gmail/Pub/Sub APIs and allow this Google account to create Pub/Sub topics/subscriptions, manage topic IAM and consume subscriptions. Ordinary Workspace access remains available.')
      }
    },
    async disconnect({ signal }) {
      await stop()
      const resources = await config()
      if (resources) {
        await privateJSON(file, { ...resources, enabled: false })
        await run('gws', ['gmail', 'users', 'stop', '--params', JSON.stringify({ userId: 'me' })], { signal })
      }
    },
  })
  const { instanceId } = await ctx.host.info()
  ctx.on('host/authorization-changed', event => {
    if (event.instanceId !== instanceId || !['account', 'gmail-events'].includes(event.key)) return
    if (event.phase === 'authorized') void refresh().catch(() => ctx.logger.warn('Gmail notifications could not start. Check the configured topic/subscription and Pub/Sub permissions.'))
    else void stop().catch(() => {})
  })
  void refresh().catch(() => { if (!lifetime.signal.aborted) ctx.logger.warn('Gmail notifications could not start. Reconnect Gmail notifications after checking Pub/Sub configuration and permissions.') })
  return { stop }
}

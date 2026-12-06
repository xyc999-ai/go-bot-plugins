import { readdir, readFile, lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { run } from './cli.mjs'

export const browserRoot = '/tmp/agent-browser'
const validName = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value)

// Directory ownership, discovery, daemon sockets and cleanup belong to the plugin.
export class BrowserSessions {
  constructor(stream, { directory = browserRoot, WebSocketClass = WebSocket, configure = true, interval = 500, execute = run } = {}) {
    Object.assign(this, { stream, directory, WebSocketClass, configure, interval, execute })
    this.sessions = new Map()
    this.directories = new Set()
    this.closed = false
  }
  emit(entry, type, extra = {}, options) {
    this.stream.publish({ type, agentSessionId: entry.agentSessionId, browserSession: entry.browserSession, ...extra }, options)
  }
  publish(entry, event) {
    this.emit(entry, 'session.event', { event }, event.type === 'frame' ? { replaceKey: `frame/${entry.key}` } : undefined)
  }
  async start() {
    await this.scan()
    this.timer = setInterval(() => { void this.scan().catch(() => {}) }, this.interval)
    this.timer.unref?.()
  }
  async scan() {
    if (this.closed || this.scanning) return
    this.scanning = true
    try {
      const folders = await readdir(this.directory, { withFileTypes: true }).catch(error => { if (error.code === 'ENOENT') return []; throw error })
      const found = new Set()
      for (const folder of folders) {
        if (!folder.isDirectory() || !/^[a-f0-9]{16}$/.test(folder.name)) continue
        const directory = join(this.directory, folder.name)
        let owner
        try {
          if (!(await lstat(join(directory, 'owner.json'))).isFile()) continue
          owner = JSON.parse(await readFile(join(directory, 'owner.json'), 'utf8'))
        } catch { continue }
        if (!validName(owner.agentSessionId)) continue
        this.directories.add(directory)
        const files = await readdir(directory).catch(() => [])
        for (const file of files) {
          if (!file.endsWith('.stream')) continue
          const browserSession = file.slice(0, -7)
          if (!validName(browserSession)) continue
          const key = `${owner.agentSessionId}/${browserSession}`
          // Incomplete file writes are retried without removing a known instance.
          found.add(key)
          const port = Number((await readFile(join(directory, file), 'utf8').catch(() => '')).trim())
          const pid = Number((await readFile(join(directory, `${browserSession}.pid`), 'utf8').catch(() => '')).trim())
          if (!Number.isInteger(port) || port < 1 || port > 65535 || !Number.isInteger(pid) || pid < 1) continue
          try { process.kill(pid, 0) } catch { found.delete(key); continue }
          if (this.closed) return
          let entry = this.sessions.get(key)
          if (entry && (entry.port !== port || entry.pid !== pid)) { this.remove(key); entry = undefined }
          if (!entry) {
            entry = { key, agentSessionId: owner.agentSessionId, browserSession, directory, port, pid, socket: null, configured: false, tabs: [] }
            this.sessions.set(key, entry)
            this.emit(entry, 'session.added')
          }
          if (!entry.socket) this.connect(entry)
        }
      }
      if (!this.closed) for (const key of this.sessions.keys()) if (!found.has(key)) this.remove(key)
    } finally { this.scanning = false }
  }
  cli(entry, args, options = {}) {
    return this.execute('agent-browser', ['--session', entry.browserSession, ...args], { env: { ...process.env, AGENT_BROWSER_SOCKET_DIR: entry.directory, AGENT_BROWSER_NAMESPACE: '' }, timeout: 10000, ...options })
  }
  connect(entry) {
    const socket = new this.WebSocketClass(`ws://127.0.0.1:${entry.port}`)
    entry.socket = socket
    socket.addEventListener('open', () => {
      if (this.closed || this.sessions.get(entry.key) !== entry) { socket.close(); return }
      socket.send(JSON.stringify({ type: 'config', maxFps: 4 }))
      // Re-announcement is idempotent; clients never need an initial sessions RPC.
      this.emit(entry, 'session.added')
      if (this.configure && !entry.configured) {
        entry.configured = true
        void this.cli(entry, ['--idle-timeout', '30m', 'stream', 'status']).catch(() => { entry.configured = false })
      }
    })
    socket.addEventListener('message', message => {
      if (this.closed || this.sessions.get(entry.key) !== entry) return
      try {
        const event = JSON.parse(String(message.data))
        if (event.type === 'tabs' && Array.isArray(event.tabs)) entry.tabs = event.tabs
        if (['command', 'result', 'frame', 'frame_clear', 'status', 'tabs', 'url', 'error'].includes(event.type)) this.publish(entry, event)
      } catch { /* Unsupported upstream messages are not UI events. */ }
    })
    socket.addEventListener('error', () => socket.close())
    socket.addEventListener('close', () => {
      if (entry.socket !== socket) return
      entry.socket = null
      if (!this.closed && this.sessions.get(entry.key) === entry) this.publish(entry, { type: 'connection', connected: false })
    })
  }
  async request(input, { signal } = {}) {
    if (this.closed || input?.action !== 'select-tab' || !validName(input.agentSessionId) || !validName(input.browserSession)) throw Error('Invalid browser request')
    const entry = this.sessions.get(`${input.agentSessionId}/${input.browserSession}`)
    if (!entry || !entry.tabs.some(tab => tab.tabId === input.tabId)) throw Error('Browser tab is no longer available')
    await this.cli(entry, ['tab', input.tabId], { signal })
    return { accepted: true }
  }
  remove(key) {
    const entry = this.sessions.get(key)
    if (!entry) return
    this.sessions.delete(key)
    entry.socket?.close()
    this.emit(entry, 'session.removed')
  }
  async stop({ closeBrowsers = true } = {}) {
    this.closed = true
    clearInterval(this.timer)
    while (this.scanning) await new Promise(resolve => setTimeout(resolve, 10))
    for (const key of [...this.sessions.keys()]) this.remove(key)
    if (closeBrowsers) for (const directory of this.directories) {
      try {
        await this.execute('agent-browser', ['close', '--all'], { env: { ...process.env, AGENT_BROWSER_SOCKET_DIR: directory, AGENT_BROWSER_NAMESPACE: '' }, timeout: 8000 })
      } catch { /* Leave failed shutdowns for the daemon's native idle timer. */ }
    }
  }
}

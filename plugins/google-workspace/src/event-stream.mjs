import { spawn } from 'node:child_process'

// The upstream CLI owns event reception/reconnection. This adapter only reads
// bounded NDJSON, applies backpressure and ties the process to Cordis disposal.
export function eventStream(command, args, { env, signal, receive }) {
  signal.throwIfAborted()
  const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'ignore'] })
  let failure, force
  const stop = () => {
    if (child.exitCode !== null || child.signalCode !== null) return
    child.kill('SIGTERM')
    force ??= setTimeout(() => child.kill('SIGKILL'), 2000)
    force.unref()
  }
  const exited = new Promise(resolve => {
    child.once('error', () => { failure = new Error('Could not start the native event listener.'); resolve() })
    child.once('close', code => {
      if (code !== 0 && !signal.aborted) failure ??= new Error('The native event listener stopped. Check its permissions and configuration.')
      resolve()
    })
  })
  const started = new Promise((resolve, reject) => {
    child.once('spawn', resolve)
    child.once('error', () => reject(new Error('Could not start the native event listener.')))
  })
  const done = (async () => {
    try {
      let pending = ''
      child.stdout.setEncoding('utf8')
      for await (const chunk of child.stdout) {
        pending += chunk
        for (;;) {
          const end = pending.indexOf('\n')
          if (end < 0) break
          const line = pending.slice(0, end).trim(); pending = pending.slice(end + 1)
          if (Buffer.byteLength(line) > 128 << 10) throw new Error('Native event exceeds the supported size.')
          if (line) await receive(JSON.parse(line))
        }
        if (Buffer.byteLength(pending) > 128 << 10) throw new Error('Native event exceeds the supported size.')
      }
      if (pending.trim()) await receive(JSON.parse(pending))
      await exited
      if (failure) throw failure
    } catch {
      if (!signal.aborted) throw new Error('The native event listener could not process its event stream.')
    } finally {
      stop(); await exited
      clearTimeout(force)
      signal.removeEventListener('abort', stop)
    }
  })()
  done.catch(() => {})
  started.catch(() => {})
  signal.addEventListener('abort', stop, { once: true })
  if (signal.aborted) stop()
  return { started, done }
}

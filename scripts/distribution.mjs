import { execFileSync } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { mkdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'

export function publicationTag(kind, commit) {
  const run = process.env.GITHUB_RUN_ID
  if (run && !/^\d+$/.test(run)) throw Error('Invalid publication run ID')
  // One run owns one Release; rerunning it resumes the same draft. A later run
  // may publish another selection from the same source commit independently.
  return kind + '-' + commit.slice(0, 12) + (run ? '-' + run : '')
}

export function selectIDs(ids, selection) {
  const id = selection?.trim() || 'all'
  if (id === 'all') return ids
  if (!ids.includes(id)) throw Error('Unknown project: ' + id)
  return [id]
}

export async function previousCatalog(repository, fallback) {
  const res = await fetch(`https://github.com/${repository}/releases/latest/download/catalog.json`, { signal: AbortSignal.timeout(60000) })
  if (res.ok) return res.json()
  // The first publication imports the repository's pre-batch release index.
  if (res.status === 404) return JSON.parse(await readFile(fallback, 'utf8'))
  throw Error('Previous catalog unavailable: HTTP ' + res.status)
}

export async function download(url, destination, limit = 1024 * 1024 * 1024) {
  const res = await fetch(url, { signal: AbortSignal.timeout(180000) })
  if (!res.ok || Number(res.headers.get('content-length')) > limit) throw Error('Published file unavailable or too large: ' + url)
  await mkdir(path.dirname(destination), { recursive: true })
  let size = 0
  await pipeline(Readable.fromWeb(res.body), new Transform({ transform(chunk, encoding, done) {
    size += chunk.length
    done(size > limit ? Error('Published file exceeds size limit') : null, chunk)
  } }), createWriteStream(destination))
  if (!size) throw Error('Empty published file: ' + url)
  return destination
}

export class Resources {
  constructor(directory, fetchFile = download) {
    this.directory = directory
    this.fetchFile = fetchFile
    this.archives = new Map()
  }
  async copy(entry, id, names, dest) {
    await mkdir(dest, { recursive: true })
    if (entry.assetsUrl) {
      if (!this.archives.has(entry.assetsUrl)) {
        const archive = path.join(this.directory, 'assets-' + this.archives.size + '.zip')
        this.archives.set(entry.assetsUrl, this.fetchFile(entry.assetsUrl, archive, 128 << 20))
      }
      const archive = await this.archives.get(entry.assetsUrl)
      execFileSync('python3', [fileURLToPath(new URL('./extract-assets.py', import.meta.url)), archive, id, dest, ...names])
    } else {
      // One-time import of existing Release attachments, never used by clients.
      for (const name of names) await this.fetchFile(entry.assetBase + encodeURIComponent(name), path.join(dest, name), 128 << 20)
    }
  }
}

export async function copyPackage(url, dest, expectedSize, fetchFile = download) {
  await fetchFile(url, dest)
  if (expectedSize !== undefined && (await stat(dest)).size !== expectedSize) throw Error('Previous package size does not match catalog')
}

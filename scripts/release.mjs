import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import path from 'node:path'

export const runGh = args => execFileSync('gh', args, { stdio: 'inherit' })
export function lookupRelease(repository, tag) {
  try {
    return JSON.parse(execFileSync('gh', ['api', `repos/${repository}/releases/tags/${tag}`], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    }))
  } catch (err) {
    if (/\(HTTP 404\)/.test(String(err.stderr))) return undefined
    throw err
  }
}

// A draft is made public/latest only after every package, the shared resources
// and the catalog have uploaded. Retries finish drafts without replacing assets.
export async function publishRelease({ repository, tag, commit, title, files }, {
  lookup = lookupRelease, gh = runGh,
} = {}) {
  const existing = await lookup(repository, tag)
  if (existing && existing.target_commitish !== commit) throw Error('Release points to another source commit: ' + tag)
  const missing = []
  for (const file of files) {
    const asset = existing?.assets?.find(a => a.name === path.basename(file))
    if (!asset) { missing.push(file); continue }
    const digest = 'sha256:' + createHash('sha256').update(await readFile(file)).digest('hex')
    if (asset.state !== 'uploaded' || asset.size !== (await stat(file)).size || asset.digest && asset.digest !== digest) {
      throw Error('Existing Release asset differs: ' + asset.name)
    }
  }
  if (existing && !existing.draft && missing.length) throw Error('Published Release is incomplete: ' + tag)
  if (!existing) await gh(['release', 'create', tag, '--repo', repository, '--target', commit, '--title', title,
    '--notes', `Complete Go Bot publication from ${commit}. Packages, catalog and shared assets are published together.`, '--draft'])
  if (missing.length) await gh(['release', 'upload', tag, '--repo', repository, ...missing])
  await gh(['release', 'edit', tag, '--repo', repository, '--draft=false', '--latest'])
}

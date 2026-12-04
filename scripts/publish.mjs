import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises'
import { join, basename, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { root, repository, pluginIds, readJSON, sourceCommit } from './catalog.mjs'
import { publishRelease } from './release.mjs'
import { publicationTag } from './distribution.mjs'

export async function prepareBatch(output = join(root, 'out')) {
  const entries = await Promise.all(pluginIds.map(id => readJSON(join(output, id, 'release.json'))))
  const commit = sourceCommit(), tag = publicationTag('plugins', commit)
  const directory = join(output, 'release')
  await rm(directory, { recursive: true, force: true })
  const stage = join(directory, 'assets')
  await mkdir(stage, { recursive: true })
  const files = []
  for (const entry of entries) {
    const resources = [entry.icon, ...(entry.tutorials ?? []).flatMap(t => [t.video, ...(t.poster ? [t.poster] : [])])]
    const dest = join(stage, entry.pluginId)
    await mkdir(dest, { recursive: true })
    for (const resource of resources) await copyFile(join(output, entry.pluginId, basename(resource)), join(dest, basename(resource)))
    files.push(join(output, entry.pluginId, basename(entry.source.spec)))
  }
  const archive = join(directory, 'assets.zip'), catalog = join(directory, 'catalog.json')
  execFileSync('python3', [join(root, 'scripts', 'zip.py'), stage, archive])
  await rm(stage, { recursive: true })
  await writeFile(catalog, JSON.stringify(entries, null, 2) + '\n')
  return { repository, tag, commit, title: 'Go Bot plugins · ' + commit.slice(0, 12), files: [...files, archive, catalog] }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length > 2) throw Error('Publication always includes all plugins; no plugin ID is accepted')
  await publishRelease(await prepareBatch())
}

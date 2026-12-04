import { readFile, writeFile, mkdir, copyFile, stat } from 'node:fs/promises'
import { resolve, join, basename } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { previousCatalog, selectIDs, Resources, copyPackage, publicationTag, download as downloadFile } from './distribution.mjs'

export const root = fileURLToPath(new URL('../', import.meta.url))
export const repository = 'xyc999-ai/go-bot-plugins'
export const pluginIds = ['agent-browser', 'officecli', 'x', 'google-workspace', 'gemini-api', 'github']
export const readJSON = async path => JSON.parse(await readFile(path, 'utf8'))

export async function metadata(id, directory = join(root, 'plugins', id)) {
  if (!/^[a-z][a-z0-9-]*$/.test(id)) throw new Error('Invalid plugin ID')
  const pkg = await readJSON(join(directory, 'package.json')), display = await readJSON(join(directory, 'plugin.json'))
  if (pkg.name !== '@go-bot/plugin-' + id || display.version !== pkg.version || display.license !== pkg.license || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(pkg.version)) throw new Error(id + ': inconsistent package identity/version/license')
  if (!display.name || !display.description?.en || !display.description?.['zh-CN'] || !display.maintainer || pkg.goBot?.api !== '1') throw new Error(id + ': missing display or API metadata')
  for (const framework of ['@deepseek-ai/cordis', '@go-bot/plugin-sdk']) if (pkg.dependencies?.[framework]) throw new Error(id + ': framework modules must be optional peers, not production dependencies')
  const resources = [display.icon, ...(display.tutorials ?? []).flatMap(t => [t.video, ...(t.poster ? [t.poster] : [])])]
  const prefix = '/assets/plugins/' + id + '/'
  for (const resource of resources) {
    if (!resource.startsWith(prefix) || !/^[\w.-]+$/.test(resource.slice(prefix.length))) throw new Error(id + ': invalid asset path')
    if (!(await stat(join(directory, 'assets', resource.slice(prefix.length)))).isFile()) throw new Error(id + ': missing resource')
  }
  for (const name of ['LICENSE', 'UPSTREAM_LICENSE', 'THIRD_PARTY_NOTICES.md']) await stat(join(directory, name))
  const base = `https://github.com/${repository}/releases/download/${publicationTag('plugins', sourceCommit())}/`
  const archive = pkg.name.replace(/^@/, '').replace('/', '-') + '-' + pkg.version + '.tgz'
  return {
    pluginId: id, package: pkg.name, ...display,
    source: { type: 'tarball', spec: base + archive }, assetsUrl: base + 'assets.zip',
    builds: [pkg.name], ...(['agent-browser', 'officecli'].includes(id) ? { defaultEnabled: true } : {}),
  }
}

export function sourceCommit() {
  return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim()
}

// Moving identical bytes into a batch Release does not change a plugin version.
// All actual display/package metadata must still match that published version.
export function sameReleaseMetadata(left, right) {
  // Sort recursively, including localized copy and package source fields.
  const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value
  const normalized = entry => {
    const copy = structuredClone(entry)
    delete copy.assetBase; delete copy.assetsUrl
    if (copy.source?.type === 'tarball' && /^https:\/\/github\.com\//.test(copy.source.spec)) copy.source.spec = basename(copy.source.spec)
    return JSON.stringify(canonical(copy))
  }
  return normalized(left) === normalized(right)
}

export function checkPublished(previous, entries) {
  for (const entry of entries) {
    const old = previous.find(e => e.pluginId === entry.pluginId && e.version === entry.version)
    if (old && !sameReleaseMetadata(old, entry)) throw Error('Published plugin metadata changed; bump its version: ' + entry.pluginId)
  }
}

export async function pack(id, out = join(root, 'out'), { previous = [], download = downloadFile } = {}) {
  const entry = await metadata(id), directory = join(root, 'plugins', id)
  checkPublished(previous, [entry])
  const destination = join(out, id)
  await mkdir(destination, { recursive: true })
  const existing = previous.find(e => e.pluginId === id && e.version === entry.version)
  if (existing) {
    // Reuse the original published tarball byte-for-byte; upstream Skills may
    // have changed since that version was released and must not be repackaged.
    await download(existing.source.spec, join(destination, basename(entry.source.spec)))
  } else {
    if (['agent-browser', 'officecli', 'google-workspace', 'gemini-api', 'github'].includes(id)) {
      const skill = { 'agent-browser': 'agent-browser', officecli: 'officecli', 'google-workspace': 'gws-shared', 'gemini-api': 'gemini-api-cli', github: 'gh' }[id]
      await stat(join(directory, 'skills', skill, 'SKILL.md'))
    }
    const output = JSON.parse(execFileSync('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', destination], { cwd: directory, encoding: 'utf8', maxBuffer: 4 << 20 }))
    if (output.length !== 1 || output[0].filename !== basename(entry.source.spec)) throw Error('Unexpected package archive')
  }
  const resources = [entry.icon, ...(entry.tutorials ?? []).flatMap(t => [t.video, ...(t.poster ? [t.poster] : [])])]
  for (const resource of resources) await copyFile(join(directory, 'assets', basename(resource)), join(destination, basename(resource)))
  await writeFile(join(destination, 'release.json'), JSON.stringify(entry, null, 2) + '\n')
  return entry
}

export async function packAll(selection = 'all', out = join(root, 'out'), {
  loadPrevious = () => previousCatalog(repository, join(root, 'catalog.json')),
  build = pack,
  reuse = reusePlugin,
} = {}) {
  const selected = selectIDs(pluginIds, selection), previous = await loadPrevious()
  const latest = [...new Map(previous.map(e => [e.pluginId, e])).values()]
  if (selected.length !== pluginIds.length && pluginIds.some(id => !selected.includes(id) && !latest.some(e => e.pluginId === id))) {
    throw Error('No previous complete publication; publish all first')
  }
  const resources = new Resources(join(out, 'previous'))
  for (const id of pluginIds) {
    if (selected.includes(id)) await build(id, out, { previous })
    else await reuse(latest.find(e => e.pluginId === id), out, resources)
  }
}

async function reusePlugin(entry, out, resources) {
  const dest = join(out, entry.pluginId)
  await mkdir(dest, { recursive: true })
  await copyPackage(entry.source.spec, join(dest, basename(entry.source.spec)))
  const names = [entry.icon, ...(entry.tutorials ?? []).flatMap(t => [t.video, ...(t.poster ? [t.poster] : [])])].map(resource => basename(resource))
  await resources.copy(entry, entry.pluginId, names, dest)
  const base = `https://github.com/${repository}/releases/download/${publicationTag('plugins', sourceCommit())}/`
  const { assetBase, ...metadata } = entry
  const next = { ...metadata, source: { ...entry.source, spec: base + basename(entry.source.spec) }, assetsUrl: base + 'assets.zip' }
  await writeFile(join(dest, 'release.json'), JSON.stringify(next, null, 2) + '\n')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command = 'check', selected = 'all'] = process.argv.slice(2)
  if (process.argv.length > 4) throw Error('Usage: node scripts/catalog.mjs check|prepare|pack [all|plugin-id]')
  if (command === 'check') {
    checkPublished(await readJSON(join(root, 'catalog.json')), await Promise.all(pluginIds.map(id => metadata(id))))
    console.log('Plugin manifests, assets, licenses and release identities: OK')
  } else if (command === 'prepare') {
    const previous = await previousCatalog(repository, join(root, 'catalog.json'))
    for (const id of selectIDs(pluginIds, selected)) {
      const entry = await metadata(id)
      checkPublished(previous, [entry])
      if (!previous.some(e => e.pluginId === id && e.version === entry.version)) {
        execFileSync('bash', [join(root, 'scripts', 'prepare-upstream.sh'), id], { cwd: root, stdio: 'inherit' })
      }
    }
  } else if (command === 'pack') await packAll(selected)
  else throw Error('Usage: node scripts/catalog.mjs check|prepare|pack [all|plugin-id]')
}

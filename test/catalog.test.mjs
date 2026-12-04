import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, basename } from 'node:path'
import { metadata, pluginIds, checkPublished, sameReleaseMetadata, pack, packAll } from '../scripts/catalog.mjs'
import { prepareBatch } from '../scripts/publish.mjs'

test('all plugins use one batch Release and one shared resource bundle', async () => {
  const entries = await Promise.all(pluginIds.map(id => metadata(id)))
  assert.equal(new Set(entries.map(e => e.assetsUrl)).size, 1)
  for (const entry of entries) {
    assert.equal(entry.source.type, 'tarball')
    assert.match(entry.source.spec, /\/plugins-[0-9a-f]{12}(?:-[0-9]+)?\//)
    assert.equal(entry.assetBase, undefined)
    assert.equal(entry.defaultEnabled === true, ['officecli', 'agent-browser'].includes(entry.pluginId))
  }
})

test('relocation preserves published package identity; functional metadata changes need a new version', async () => {
  const current = await metadata('x'), old = structuredClone(current)
  delete old.assetsUrl
  old.assetBase = 'https://github.com/fixture/previous/releases/download/x-v' + old.version + '/'
  old.source.spec = old.assetBase + basename(current.source.spec)
  assert.equal(sameReleaseMetadata(old, current), true)
  assert.doesNotThrow(() => checkPublished([old], [current]))
  assert.throws(() => checkPublished([old], [{ ...current, name: 'Changed name' }]), /bump/)
  assert.equal(sameReleaseMetadata({ ...old, source: { ...old.source, spec: old.source.spec.replace('.tgz', '-different.tgz') } }, current), false)
})

test('an already released plugin tarball is copied byte-for-byte rather than repacked', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'plugin-immutable-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const old = await metadata('x'), original = Buffer.from('previous immutable tarball')
  let fetched
  await pack('x', dir, { previous: [old], download: async (url, dest) => { fetched = url; await writeFile(dest, original) } })
  assert.equal(fetched, old.source.spec)
  assert.deepEqual(await readFile(join(dir, 'x', basename(old.source.spec))), original)
})

test('single-plugin publication packs only that plugin and reuses all others', async () => {
  const events = []
  await packAll('x', '/unused', {
    loadPrevious: async () => pluginIds.map(pluginId => ({ pluginId })),
    build: async id => events.push('build:' + id),
    reuse: async e => events.push('reuse:' + e.pluginId),
  })
  assert.deepEqual(events, pluginIds.map(id => (id === 'x' ? 'build:' : 'reuse:') + id))
  await assert.rejects(packAll('typo'), /Unknown project/)
  await assert.rejects(packAll('x', '/unused', { loadPrevious: async () => [] }), /publish all first/)
})

test('one Release contains all tarballs, assets.zip and a current-only catalog', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'plugin-publication-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  for (const id of pluginIds) {
    const entry = await metadata(id), dest = join(dir, id)
    await mkdir(dest)
    await writeFile(join(dest, basename(entry.source.spec)), 'package')
    await writeFile(join(dest, 'release.json'), JSON.stringify(entry))
    for (const resource of [entry.icon, ...(entry.tutorials ?? []).flatMap(t => [t.video, ...(t.poster ? [t.poster] : [])])]) {
      await writeFile(join(dest, basename(resource)), 'display resource')
    }
  }
  const batch = await prepareBatch(dir)
  assert.equal(batch.files.length, pluginIds.length + 2)
  assert.equal(batch.files.filter(f => f.endsWith('assets.zip')).length, 1)
  const catalog = JSON.parse(await readFile(batch.files.at(-1), 'utf8'))
  assert.deepEqual(catalog.map(e => e.pluginId), pluginIds)
  assert.equal(new Set(catalog.map(e => e.pluginId)).size, catalog.length)
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { publishRelease } from '../scripts/release.mjs'

async function fixture(t) {
  const dir = await mkdtemp(path.join(tmpdir(), 'release-batch-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const files = ['one.zip', 'two.zip', 'assets.zip', 'catalog.json'].map(name => path.join(dir, name))
  for (const file of files) await writeFile(file, path.basename(file))
  const assets = await Promise.all(files.map(async file => {
    const data = await readFile(file)
    return { name: path.basename(file), state: 'uploaded', size: data.length, digest: 'sha256:' + createHash('sha256').update(data).digest('hex') }
  }))
  return { batch: { repository: 'fixture/repo', tag: 'batch-source', commit: 'source', title: 'Batch', files }, assets }
}

test('all files upload to one draft before it becomes public and latest', async t => {
  const { batch } = await fixture(t), calls = []
  await publishRelease(batch, { lookup: async () => undefined, gh: async args => calls.push(args) })
  assert.deepEqual(calls.map(args => args.slice(0, 2)), [['release', 'create'], ['release', 'upload'], ['release', 'edit']])
  assert.ok(calls[0].includes('--draft'))
  assert.deepEqual(calls[1].slice(-4), batch.files)
  assert.ok(calls[2].includes('--latest'))
})

test('an interrupted draft resumes missing uploads without overwriting existing assets', async t => {
  const { batch, assets } = await fixture(t), calls = []
  await publishRelease(batch, { lookup: async () => ({ target_commitish: 'source', draft: true, assets: assets.slice(0, 2) }), gh: async args => calls.push(args) })
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0].slice(-2), batch.files.slice(-2))
  assert.ok(!calls.flat().includes('--clobber'))
})

test('a complete publication is reused, while changed or incomplete public assets fail', async t => {
  const { batch, assets } = await fixture(t), calls = []
  const release = { target_commitish: 'source', draft: false, assets }
  await publishRelease(batch, { lookup: async () => release, gh: async args => calls.push(args) })
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].slice(0, 2), ['release', 'edit'])
  for (const bad of [{ ...release, target_commitish: 'other' }, { ...release, assets: assets.slice(0, 1) },
    { ...release, assets: [{ ...assets[0], digest: 'sha256:different' }, ...assets.slice(1)] }]) {
    const attempts = []
    await assert.rejects(publishRelease(batch, { lookup: async () => bad, gh: async args => attempts.push(args) }), /Release|release/)
    assert.deepEqual(attempts, [])
  }
})

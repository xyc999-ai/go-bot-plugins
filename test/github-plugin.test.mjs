import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, readlink, lstat, rm } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { apply, authorize } from '../plugins/github/src/index.mjs'
import { prepareCredentials, nativeDirectory } from '../plugins/github/src/credentials-directory.mjs'
import { inspectAccount, login, verifyCLI } from '../plugins/github/src/native-cli.mjs'

const fakeCLI = `
const fs=require('node:fs'),path=require('node:path');const args=process.argv.slice(2);
if(args[0]==='--version'){console.log('gh version 99.8.7');process.exit(0)}
if(args.includes('--help'))process.exit(0);
if(process.env.GH_TOKEN||process.env.GITHUB_TOKEN||process.env.GH_ENTERPRISE_TOKEN||process.env.GH_DEBUG)process.exit(9);
const dir=process.env.GH_CONFIG_DIR,file=path.join(dir,'hosts.yml');
if(dir!==path.join(process.env.HOME,'.config','gh'))process.exit(8);
if(args[0]!=='auth')process.exit(7);
if(args[1]==='status'){
 if(process.env.GH_TEST_MODE==='broken-status'){console.log('not-json');process.exit(0)}
 const grant=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):{};
 console.log(JSON.stringify({hosts:grant.login?{'github.com':[{active:true,host:'github.com',login:grant.login,state:process.env.GH_TEST_STATUS||'success',tokenSource:file}]}:{}}));
}else if(args[1]==='logout'){
 fs.rmSync(file,{force:true});
}else if(args[1]==='login'){
 if(!args.includes('--web')||!args.includes('--insecure-storage')||!args.includes('--skip-ssh-key')||args[args.indexOf('--hostname')+1]!=='github.com')process.exit(6);
 if(process.env.GH_TEST_MODE==='fail'){console.error('private-cli-secret invalid-client');process.exit(1)}
 const url=process.env.GH_TEST_MODE==='wrong-url'?'https://evil.invalid/login/device':'https://github.com/login/device';
 process.stderr.write('! First copy your one-time co');
 setTimeout(()=>process.stderr.write('de: AB12-CD34\\nOpen this URL to continue in your web browser: '+url+'\\n'),15);
 if(process.env.GH_TEST_MODE==='wrong-url')setTimeout(()=>process.exit(0),30);
 const timer=setInterval(()=>{
  if(!fs.existsSync(process.env.GH_TEST_APPROVAL))return;
  if(process.env.GH_TEST_MODE!=='no-grant')fs.writeFileSync(file,JSON.stringify({login:'octocat',token:'private-native-token'}),{mode:0o600});
  clearInterval(timer);
 },15);
}else process.exit(5);
`

async function fixture(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'go-bot-github-test-'))
  const previous = { ...process.env }
  process.env.HOME = path.join(directory, 'home')
  process.env.DSH_HOME = path.join(directory, 'account-data')
  process.env.GH_TEST_APPROVAL = path.join(directory, 'approved')
  delete process.env.GH_TEST_MODE; delete process.env.GH_TEST_STATUS
  const bin = path.join(directory, 'bin'); await mkdir(bin)
  process.env.PATH = bin + path.delimiter + process.env.PATH
  await writeFile(path.join(bin, 'gh'), '#!' + process.execPath + '\n' + fakeCLI, { mode: 0o755 })
  t.after(async () => {
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key]
    Object.assign(process.env, previous)
    await rm(directory, { recursive: true, force: true })
  })
  return directory
}
function context() {
  const flows = [], skills = [], tools = [], effects = []
  return { flows, skills, tools, effects, ctx: { effect: fn => effects.push(fn()), on: () => {}, logger:{warn:()=>{}}, host: {
    info: async()=>({instanceId:'github'}),
    tools: {register: async tool=>tools.push(tool)},
    authorization: { register: async flow => flows.push(flow) },
    skills: { registerDirectory: async directory => skills.push(directory) },
  } } }
}
function session(notify, signal = new AbortController().signal) { return { method: 'oauth', signal, notify } }

test('GitHub uses the official CLI device flow, registers its original Skill and persists only native credentials', async t => {
  await fixture(t)
  process.env.GH_TOKEN = 'unrelated-token'; process.env.GITHUB_TOKEN = 'another-token'; process.env.GH_DEBUG = 'api'
  process.env.GH_CONFIG_DIR = '/unrelated/config'
  const { ctx, flows, skills } = context(); await apply(ctx)
  assert.deepEqual(skills, ['skills'])
  assert.deepEqual(flows[0].methods, [{ id: 'oauth', label: 'Connect GitHub account' }])
  assert.deepEqual(await flows[0].inspect({}), { configured: false })
  const notices = []
  await flows[0].run(session(async notice => {
    notices.push(notice)
    assert.equal(notice.url, 'https://github.com/login/device'); assert.equal(notice.code, 'AB12-CD34')
    await writeFile(process.env.GH_TEST_APPROVAL, 'approved')
  }))
  assert.equal(notices.length, 1)
  assert.deepEqual(await flows[0].inspect({}), { configured: true, accountLabel: 'octocat' })
  const root = path.join(process.env.DSH_HOME, 'credentials', 'github')
  assert.equal(await readlink(nativeDirectory()), root)
  assert.equal((await lstat(path.join(root, 'hosts.yml'))).mode & 0o777, 0o600)
  assert.equal((await lstat(root)).mode & 0o777, 0o700)
  assert.equal(process.env.GH_TOKEN, 'unrelated-token')
  assert.equal(process.env.GH_CONFIG_DIR, '/unrelated/config')
  await flows[0].disconnect({ signal: new AbortController().signal })
  assert.deepEqual(await inspectAccount(), { configured: false })
})

test('GitHub restores the native path on a new Host without changing the CLI grant', async t => {
  const directory = await fixture(t)
  const root = await prepareCredentials()
  const grant = 'CLI-private-format-retained-verbatim'
  await writeFile(path.join(root, 'hosts.yml'), grant)
  await rm(process.env.HOME, { recursive: true })
  process.env.HOME = path.join(directory, 'replacement-home')
  const { ctx } = context(); await apply(ctx)
  assert.equal(await readlink(nativeDirectory()), root)
  assert.equal(await readFile(path.join(nativeDirectory(), 'hosts.yml'), 'utf8'), grant)
  await prepareCredentials()
  assert.equal(await readFile(path.join(root, 'hosts.yml'), 'utf8'), grant)
})

test('GitHub does not overwrite an unknown native directory or follow an unrelated link', async t => {
  await fixture(t)
  await mkdir(nativeDirectory(), { recursive: true })
  await writeFile(path.join(nativeDirectory(), 'hosts.yml'), 'existing-private-config')
  await assert.rejects(prepareCredentials(), /Refusing/)
  assert.equal(await readFile(path.join(nativeDirectory(), 'hosts.yml'), 'utf8'), 'existing-private-config')
  await rm(nativeDirectory(), { recursive: true })
  const { symlink } = await import('node:fs/promises')
  await symlink('/unrelated/config', nativeDirectory(), 'dir')
  await assert.rejects(prepareCredentials(), /unrelated/)
})

test('GitHub cancellation and timeout stop CLI polling without persisting a grant', async t => {
  await fixture(t); await prepareCredentials()
  const controller = new AbortController()
  const cli = login(controller.signal)
  assert.equal((await cli.challenge).code, 'AB12-CD34')
  controller.abort(new Error('user cancelled'))
  await assert.rejects(cli.done, /user cancelled/)
  const expired = login(undefined, { timeoutMs: 150 })
  await expired.challenge
  await assert.rejects(expired.done, /timed out/)
  assert.deepEqual(await inspectAccount(), { configured: false })
})

test('GitHub rejects unexpected login URLs, raw CLI failures and completion without a saved grant', async t => {
  await fixture(t); await prepareCredentials()
  for (const mode of ['fail', 'wrong-url', 'no-grant']) {
    process.env.GH_TEST_MODE = mode
    const notices = []
    await assert.rejects(authorize(session(async notice => {
      notices.push(notice); await writeFile(process.env.GH_TEST_APPROVAL, 'approved')
    })), error => !error.message.includes('private-cli-secret'))
    assert.equal(notices.length, mode === 'no-grant' ? 1 : 0)
  }
  await assert.rejects(authorize({ ...session(async () => {}), method: 'pat' }), /Connect GitHub account/)
})

test('GitHub status distinguishes missing, invalid and unreachable grants without exposing CLI output', async t => {
  await fixture(t); const root = await prepareCredentials()
  await verifyCLI()
  await writeFile(path.join(root, 'hosts.yml'), JSON.stringify({ login: 'octocat', token: 'private' }))
  process.env.GH_TEST_STATUS = 'refresh_expired'
  assert.deepEqual(await inspectAccount(), { configured: false })
  process.env.GH_TEST_STATUS = 'error'
  assert.deepEqual(await inspectAccount(), { configured: false })
  process.env.GH_TEST_STATUS = 'timeout'
  await assert.rejects(inspectAccount(), /Could not reach GitHub/)
  process.env.GH_TEST_MODE = 'broken-status'
  await assert.rejects(inspectAccount(), /Could not read/)
})

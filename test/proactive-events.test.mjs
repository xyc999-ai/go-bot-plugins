import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { registerPullRequestEvents, pullRequestURL } from '../plugins/github/src/events.mjs'
import { registerGmailEvents, gmailResources, gmailEvent, gmailEventScopes } from '../plugins/google-workspace/src/gmail-events.mjs'
import { eventStream } from '../plugins/github/src/event-stream.mjs'
import { run as runGoogle } from '../plugins/google-workspace/src/native-cli.mjs'

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'go-bot-events-')), previous = { ...process.env }
  const effects = [], tools = [], flows = [], events = new Map(), warnings = [], notifications = []
  const received = Promise.withResolvers()
  process.env.HOME = path.join(root, 'home'); process.env.DSH_HOME = path.join(root, 'data')
  process.env.EVENT_TEST_LOG = path.join(root, 'calls.jsonl')
  const bin = path.join(root, 'bin'); await mkdir(bin); await mkdir(process.env.HOME)
  process.env.PATH = bin + path.delimiter + process.env.PATH
  const ctx = {
    effect: fn => effects.push(fn()), on: (name, callback) => events.set(name, callback), logger: { warn: text => warnings.push(text) },
    host: {
      info: async () => ({ instanceId: 'test' }), tools: { register: async tool => tools.push(tool) },
      authorization: { register: async flow => flows.push(flow) },
      proactive: { notify: async event => { notifications.push(event); if (notifications.length === 2) received.resolve(); return { accepted: true } } },
    },
  }
  t.after(async () => {
    for (const dispose of effects.reverse()) await dispose()
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key]
    Object.assign(process.env, previous)
    await rm(root, { recursive: true, force: true })
  })
  return { root, ctx, tools, flows, events, warnings, notifications, received: received.promise,
    async binary(name, script) { await writeFile(path.join(bin, name), '#!' + process.execPath + '\n' + script, { mode: 0o755 }) },
    async calls() { return (await readFile(process.env.EVENT_TEST_LOG, 'utf8')).trim().split('\n').map(JSON.parse) },
  }
}

const fakeGitHub = `
const fs=require('node:fs');const args=process.argv.slice(2);
fs.appendFileSync(process.env.EVENT_TEST_LOG,JSON.stringify(args)+'\\n');
if(process.env.GH_TOKEN)process.exit(8);
if(args.includes('--help'))process.exit(0);
if(args[0]==='auth'){console.log(JSON.stringify({hosts:{'github.com':[{active:true,state:'success',login:'alice'}]}}));process.exit(0)}
if(args[0]!=='event'||args[1]!=='listen'||!args.includes('--follow'))process.exit(9);
const first={id:'one',type:'com.github.pull_request.review.submitted.v1',time:'2026-12-03T10:00:00Z',data:{api_url:'https://api.github.com/repos/a/b/pulls/1/reviews/2'}};
console.log(JSON.stringify(first));console.log(JSON.stringify(first));console.log(JSON.stringify({...first,id:'two'}));
setInterval(()=>{},1000);
`

test('GitHub native PR stream forwards structured events, deduplicates IDs and stops on unwatch', { timeout: 10_000 }, async t => {
  const f = await fixture(t); await f.binary('gh', fakeGitHub)
  process.env.GH_TOKEN = 'unrelated-account-token'
  await registerPullRequestEvents(f.ctx)
  const execute = args => f.tools[0].execute(args, { signal: new AbortController().signal })
  const url = 'https://github.com/a/b/pull/1'
  await execute({ action: 'watch', url }); await f.received
  assert.equal(f.notifications.length, 2)
  assert.equal(f.notifications[0].type, 'com.github.pull_request.review.submitted.v1')
  assert.equal(f.notifications[0].data.pullRequestUrl, url)
  assert.equal(f.notifications[0].data.eventId, 'one')
  assert.equal(f.notifications[0].occurredAt, '2026-12-03T10:00:00Z')
  await execute({ action: 'watch', url })
  assert.equal((await f.calls()).filter(args => args.includes('--follow')).length, 1)
  assert.deepEqual((await execute({ action: 'unwatch', url })).data, { watching: [] })
  await assert.rejects(execute({ action: 'watch', url: 'https://evil.invalid/a/b/pull/1' }), /github.com/)
  assert.ok((await f.calls()).every(args => !args.includes('api')), 'no custom business polling')
  assert.deepEqual(f.warnings, [])
})

test('native stream failures are bounded, redacted and terminate the child', { timeout: 10_000 }, async t => {
  const f = await fixture(t)
  await f.binary('bad-stream', `console.error('private-credential');console.log('not JSON');setInterval(()=>{},1000)`)
  const stream = eventStream('bad-stream', [], { env: process.env, signal: new AbortController().signal, receive: () => assert.fail('malformed event reached Host') })
  await stream.started
  await assert.rejects(stream.done, error => !error.message.includes('private-credential') && /event stream/.test(error.message))
  assert.throws(() => pullRequestURL('https://github.com/a/b/pull/1?token=private'), /github.com/)
})

const fakeGoogle = `
const fs=require('node:fs');const args=process.argv.slice(2);fs.appendFileSync(process.env.EVENT_TEST_LOG,JSON.stringify(args)+'\\n');
if(args.includes('--help'))process.exit(0);
if(args[0]==='--version'){console.log('gws test');process.exit(0)}
if(args[0]==='auth'){console.log(process.env.EVENT_TEST_AUTH||JSON.stringify({auth_method:'oauth2',has_refresh_token:true,token_valid:true,user:'alice@example.com',scopes:["https://www.googleapis.com/auth/gmail.modify", "https://www.googleapis.com/auth/pubsub"]}));process.exit(0)}
if(args[1]==='+watch'&&args.includes('--once')){
 if(process.env.EVENT_TEST_SETUP_FAILURE){console.error('private-provider-diagnostic');process.exit(1)}
 console.error('Creating Pub/Sub topic: projects/test-project/topics/gws-gmail-watch-test');
 console.error('Creating Pub/Sub subscription: projects/test-project/subscriptions/gws-gmail-watch-test');
 console.error('Gmail watch active (historyId: 123, expires: '+String(Date.now()+7*86400000)+')');process.exit(0);
}
if(args[1]==='users'&&args[2]==='watch'){console.log(JSON.stringify({historyId:'123',expiration:String(Date.now()+7*86400000)}));process.exit(0)}
if(args[1]==='users'&&args[2]==='stop')process.exit(0);
if(args[1]!=='+watch'||!args.includes('--subscription')||args[args.indexOf('--msg-format')+1]!=='metadata')process.exit(9);
const message={id:'mail-one',threadId:'thread-1',internalDate:'1796284800000',labelIds:['INBOX'],snippet:'a new mail',payload:{headers:[{name:'Subject',value:'Review request'}],body:{data:'private-email-body'}}};
console.log(JSON.stringify(message));console.log(JSON.stringify(message));console.log(JSON.stringify({...message,id:'sent-mail',labelIds:['SENT']}));console.log(JSON.stringify({...message,id:'mail-two'}));
setInterval(()=>{},1000);
`

async function googleDirectory(f,project='test-project') {
 const directory=path.join(f.root,'native-gws');await mkdir(directory)
 await writeFile(path.join(directory,'client_secret.json'),JSON.stringify({installed:{project_id:project}}))
 return directory
}
async function waitForCalls(f,predicate) {
 for(let i=0;i<100;i++){
  const calls=await f.calls()
  if(predicate(calls))return calls
  await new Promise(resolve=>setTimeout(resolve,20))
 }
 assert.fail('Native event command did not start')
}

test('Gmail notifications reuse account authorization without exposing a separate flow', { timeout: 10_000 }, async t => {
 const f=await fixture(t);await f.binary('gws',fakeGoogle)
 const directory=await googleDirectory(f),service=await registerGmailEvents(f.ctx,directory)
 await service.ready;await f.received
 assert.deepEqual(f.flows,[],'there is no Gmail notifications authorization entry')
 const config=JSON.parse(await readFile(path.join(directory,'gmail-events.json'),'utf8'))
 assert.match(config.topic,/^projects\/test-project\/topics\/gws-gmail-watch-/)
 assert.match(config.subscription,/^projects\/test-project\/subscriptions\/gws-gmail-watch-/)
 assert.equal(f.notifications.length,2)
 assert.equal(f.notifications[0].type,'gmail.message_added')
 assert.equal(f.notifications[0].data.headers.subject,'Review request')
 assert.equal(JSON.stringify(f.notifications).includes('private-email-body'),false)
 await service.stop()
 f.events.get('host/authorization-changed')({instanceId:'other',key:'account',phase:'authorized'})
 assert.equal((await f.calls()).filter(args=>args.includes('--project')).length,1)
 f.events.get('host/authorization-changed')({instanceId:'test',key:'account',phase:'authorized'})
 await service.ready
 const calls=await waitForCalls(f,rows=>rows.filter(args=>args.includes('--subscription')).length===2)
 assert.equal(calls.filter(args=>args.includes('--project')).length,1,'reconnecting reuses its saved topic and subscription')
 assert.ok(!calls.some(args=>args[0]==='auth'&&args[1]==='login'),'notifications must never launch OAuth')
 assert.ok(!calls.some(args=>args[0].startsWith('pubsub')),'native gws owns Pub/Sub setup')
 process.env.EVENT_TEST_AUTH=JSON.stringify({auth_method:'oauth2',has_refresh_token:true,token_valid:true,scopes:['https://www.googleapis.com/auth/gmail.readonly']})
 f.events.get('host/authorization-changed')({instanceId:'test',key:'account',phase:'authorized'})
 await service.ready
 assert.equal((await f.calls()).filter(args=>args.includes('--subscription')).length,2,'switching to read-only stops rather than reauthorizes the listener')
 assert.deepEqual(f.warnings,[])
})

for(const [name,status] of [
 ['disconnected',{auth_method:'none',has_refresh_token:false}],
 ['read-only',{auth_method:'oauth2',has_refresh_token:true,scopes:['https://www.googleapis.com/auth/gmail.readonly']}],
 ['legacy read-write',{auth_method:'oauth2',has_refresh_token:true,scopes:[gmailEventScopes[0]]}],
 ['revoked',{auth_method:'oauth2',has_refresh_token:true,token_valid:false,scopes:gmailEventScopes}],
])test(`Gmail notifications leave ${name} accounts alone without extra OAuth`,async t=>{
 const f=await fixture(t);await f.binary('gws',fakeGoogle)
 process.env.EVENT_TEST_AUTH=JSON.stringify(status)
 const directory=await googleDirectory(f),service=await registerGmailEvents(f.ctx,directory)
 await service.ready
 const calls=await f.calls()
 assert.ok(calls.every(args=>args[0]==='auth'&&args[1]==='status'))
 assert.deepEqual(f.flows,[]);assert.deepEqual(f.notifications,[])
 await assert.rejects(readFile(path.join(directory,'gmail-events.json')), {code:'ENOENT'})
 if(name==='legacy read-write')assert.match(f.warnings[0],/Authorize the Google account again with Read and write/)
 else assert.deepEqual(f.warnings,[])
})

test('Gmail resumes saved resources and preserves a legacy opt-out until account reauthorization', {timeout:10_000},async t=>{
 const f=await fixture(t);await f.binary('gws',fakeGoogle)
 const directory=await googleDirectory(f),file=path.join(directory,'gmail-events.json')
 await writeFile(file,JSON.stringify({topic:'projects/test-project/topics/saved-topic',subscription:'projects/test-project/subscriptions/saved-pull',enabled:false}))
 const service=await registerGmailEvents(f.ctx,directory);await service.ready
 assert.ok((await f.calls()).every(args=>args[0]==='auth'))
 f.events.get('host/authorization-changed')({instanceId:'test',key:'account',phase:'authorized'})
 await service.ready;await f.received
 const calls=await f.calls()
 assert.ok(!calls.some(args=>args.includes('--project')),'reuse old resources instead of creating duplicates')
 assert.ok(calls.some(args=>args.includes('projects/test-project/subscriptions/saved-pull')))
 assert.notEqual(JSON.parse(await readFile(file,'utf8')).enabled,false)
})

test('Gmail missing project affects notifications only and metadata remains bounded',async t=>{
 const f=await fixture(t);await f.binary('gws',fakeGoogle)
 const directory=await googleDirectory(f,undefined)
 await writeFile(path.join(directory,'client_secret.json'),JSON.stringify({installed:{}}))
 const service=await registerGmailEvents(f.ctx,directory)
 await assert.rejects(service.ready,/project_id/)
 assert.equal(f.notifications.length,0);assert.deepEqual(f.flows,[])
 assert.match((await runGoogle('gws',['--version'])).stdout,/gws test/)
 assert.throws(()=>gmailResources('projects/project-a/topics/mail','projects/project-b/subscriptions/mail'),/same Google Cloud project/)
 assert.throws(()=>gmailResources('https://evil.invalid','anything'),/full Pub\/Sub/)
 const event=gmailEvent({id:'1',labelIds:['INBOX'],snippet:'x'.repeat(2000),payload:{headers:[{name:'Subject',value:'x'.repeat(1000)}]}})
 assert.equal(event.data.snippet.length,1000);assert.equal(event.data.snippetTruncated,true)
 assert.equal(event.data.headers.subject.length,500)
 assert.equal(gmailEvent({id:'1',labelIds:['SENT']}),null)
})

test('Gmail setup failures are redacted and do not block the account or start extra authorization', {timeout:10_000},async t=>{
 const f=await fixture(t);await f.binary('gws',fakeGoogle)
 process.env.EVENT_TEST_SETUP_FAILURE='1'
 const directory=await googleDirectory(f),service=await registerGmailEvents(f.ctx,directory)
 await assert.rejects(service.ready,error=>!error.message.includes('private-provider-diagnostic'))
 assert.equal(f.notifications.length,0);assert.deepEqual(f.flows,[])
 assert.ok(f.warnings.every(text=>!text.includes('private-provider-diagnostic')))
 assert.match((await runGoogle('gws',['--version'])).stdout,/gws test/)
 assert.ok(!(await f.calls()).some(args=>args[1]==='login'||args[1]==='logout'||args.includes('--subscription')))
})

test('stopping Gmail during startup cancels queued setup and never starts a listener',async t=>{
 const f=await fixture(t);await f.binary('gws',fakeGoogle)
 const directory=await googleDirectory(f),service=await registerGmailEvents(f.ctx,directory)
 await service.stop();await service.ready
 let raw='';try{raw=await readFile(process.env.EVENT_TEST_LOG,'utf8')}catch(error){if(error.code!=='ENOENT')throw error}
 const calls=raw.trim()?raw.trim().split('\n').map(JSON.parse):[]
 assert.ok(calls.every(args=>args[0]==='auth'))
 assert.deepEqual(f.notifications,[]);assert.deepEqual(f.warnings,[])
 await assert.rejects(readFile(path.join(directory,'gmail-events.json')),{code:'ENOENT'})
})

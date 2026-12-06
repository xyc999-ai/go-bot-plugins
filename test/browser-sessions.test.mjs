import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { BrowserSessions } from '../plugins/agent-browser/src/browser-sessions.mjs'
class FakeSocket extends EventTarget {
 static sockets=[]
 constructor(url){super();this.url=url;FakeSocket.sockets.push(this)}
 send(text){this.sent=JSON.parse(text)}
 close(){this.dispatchEvent(new Event('close'))}
 message(data){this.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(data)}))}
}
async function daemon(root,folder,owner,port){const directory=join(root,folder);await mkdir(directory);await writeFile(join(directory,'owner.json'),JSON.stringify({agentSessionId:owner}));await writeFile(join(directory,'default.stream'),String(port));await writeFile(join(directory,'default.pid'),String(process.pid));return directory}
test('discovers isolated directories, forwards ownership, re-announces and reconnects without initial sessions',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'browser-discovery-')),messages=[],calls=[]
 const manager=new BrowserSessions({publish:(message,options)=>messages.push({message,options})},{directory,WebSocketClass:FakeSocket,configure:false,execute:async(...args)=>{calls.push(args)}})
 t.after(async()=>{await manager.stop({closeBrowsers:false});await rm(directory,{recursive:true,force:true})})
 const first=await daemon(directory,'aaaaaaaaaaaaaaaa','chat-a',12345)
 await daemon(directory,'bbbbbbbbbbbbbbbb','chat-b',12346)
 await manager.scan()
 assert.equal(manager.sessions.size,2);assert.equal(typeof manager.initial,'undefined')
 assert.deepEqual(messages.map(x=>x.message),[{type:'session.added',agentSessionId:'chat-a',browserSession:'default'},{type:'session.added',agentSessionId:'chat-b',browserSession:'default'}])
 const socket=FakeSocket.sockets.find(s=>s.url.endsWith(':12345'))
 socket.dispatchEvent(new Event('open'));assert.equal(socket.sent.maxFps,4)
 assert.equal(messages.at(-1).message.type,'session.added')
 socket.message({type:'frame',data:'frame'});assert.equal(messages.at(-1).options.replaceKey,'frame/chat-a/default')
 socket.message({type:'tabs',tabs:[{tabId:'t1',url:'https://example.com'}]})
 await manager.request({action:'select-tab',agentSessionId:'chat-a',browserSession:'default',tabId:'t1'})
 assert.deepEqual(calls[0][1],['--session','default','tab','t1']);assert.equal(calls[0][2].env.AGENT_BROWSER_SOCKET_DIR,first)
 await assert.rejects(manager.request({action:'select-tab',agentSessionId:'chat-b',browserSession:'default',tabId:'t1'}))
 await assert.rejects(manager.request({action:'execute',command:'anything'}))
 socket.close();await manager.scan();assert.notEqual(FakeSocket.sockets.at(-1),socket)
 await rm(join(first,'default.stream'));await manager.scan()
 assert.deepEqual(messages.at(-1).message,{type:'session.removed',agentSessionId:'chat-a',browserSession:'default'})
})

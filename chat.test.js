import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {validEndpoint,vapid,push} from './push.js'
import {lifetime,diagnosis,databaseName,atlasUri} from './database.js'
import {generate,publicKey,channel,pack,restore} from './crypto.js'
const origin='http://localhost:3100'
Object.assign(process.env,{NODE_ENV:'test',ORIGIN:origin,SECRET:'test',GOOGLE_CLIENT_ID:'test',GOOGLE_CLIENT_SECRET:'test'})
const {server,db}=await import('./server.js')
test('two clients, access controls and retention',async t=>{
 const base=origin
 const original=fetch
 async function request(url,{method='GET',headers={},body}={}){
 const req=Object.assign((await import('node:stream')).Readable.from(body?[Buffer.from(await new Response(body).arrayBuffer())]:[]),{method,headers,url:url.slice(base.length)})
 const out=new Headers()
 const res={
 setHeader:(k,v)=>out.set(k,v),appendHeader:(k,v)=>out.append(k,v),
 writeHead(status,h){this.status=status;for(const k in h)out.set(k,h[k]);return this},
 end(data){return new Response(data,{status:this.status||200,headers:out})}
 }
 return server.listeners('request')[0](req,res)
 }
 t.after(async()=>{global.fetch=original;server.close();await db.close()})
 async function join(name,device=randomBytes(32).toString('hex'),existing=false){
 const keys=await generate()
 const login=await request(base+'/login',{redirect:'manual'})
 const cookie=login.headers.get('set-cookie').split(';')[0]
 global.fetch=async url=>Response.json(url.includes('userinfo')?{sub:name}:{access_token:'ok'})
 const cb=await request(base+'/callback?code=test&state='+cookie.split('=')[1],{redirect:'manual',headers:{cookie}})
 assert.equal(cb.status,302)
 const sid=cb.headers.get('set-cookie').split(';')[0]
 const post=(route,body={})=>request(base+'/'+route,{method:'POST',headers:{origin,cookie:sid},body:body instanceof Blob?body:JSON.stringify(body)})
 const pub=await publicKey(keys)
 const response=await post('pin',{name,pub,pic:'',pin:'0345',device,label:'QA browser'})
 assert.equal(response.status,200)
 assert.equal((await response.json()).pending,existing)
 return {post,pub,keys,device}
 }
 for(const [path,type] of [['manifest.webmanifest','application/manifest+json'],['sw.js','text/javascript'],['icon-192.png','image/png'],['icon-512.png','image/png']]){const r=await request(base+'/'+path);assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),type);if(path==='manifest.webmanifest')assert.equal((await r.json()).display,'standalone')}
 const a=await join('alice'),b=await join('bob'),c=await join('eve')
 const x=await channel(a.keys,b.pub),y=await channel(b.keys,a.pub)
 assert.equal(x.fingerprint,y.fingerprint)
 const packet=await x.seal(new TextEncoder().encode('hello'))
 const {code,id,box}=await pack(b.keys,[a.pub])
 assert.equal((await b.post('link',{id,box})).status,200)
 assert.equal((await c.post('claim',{id})).status,403)
 const linked=await restore(code,async id=>(await b.post('claim',{id})).json(),b.pub)
 assert.equal((await b.post('claim',{id})).status,403)
 const companion=await channel(linked,a.pub)
 assert.equal(new TextDecoder().decode(await companion.open(await packet.arrayBuffer(),false)),'hello')
 await assert.rejects(channel(linked,c.pub))
 const send=()=>a.post('send?name=bob',packet)
 assert.equal((await send()).status,403)
 assert.equal((await a.post('invite',{name:'bob'})).status,200)
 assert.equal((await send()).status,403)
 assert.equal((await a.post('accept',{name:'bob'})).status,403)
 assert.equal((await b.post('accept',{name:'alice'})).status,200)
 const sent=await send()
 assert.equal(sent.status,200)
 const receipt=await sent.json()
 const [row]=await (await b.post('timeline',{name:'alice',after:0})).json()
 assert.deepEqual(receipt,{id:row.id,t:row.t})
 const unread=async client=>(await (await client.post('list')).json()).contacts[0].unread
 assert.equal(await unread(a),0)
 assert.equal(await unread(b),1)
 await b.post('typing',{name:'alice',active:true})
 assert.equal((await (await a.post('list')).json()).contacts[0].typing,true)
 await b.post('typing',{name:'alice',active:false})
 assert.equal((await (await a.post('list')).json()).contacts[0].typing,false)
 await b.post('delivered',{name:'alice',id:row.id})
 assert.equal((await (await a.post('list')).json()).contacts[0].delivered,row.id)
 assert.equal((await (await a.post('list')).json()).contacts[0].read,0)
 await b.post('seen',{name:'alice',id:row.id})
 assert.equal((await (await a.post('list')).json()).contacts[0].read,row.id)
 const query={name:'alice',id:row.id}
 assert.equal((await c.post('seen',query)).status,403)
 assert.equal((await b.post('seen',{name:'alice',id:999})).status,403)
 assert.equal((await c.post('get',query)).status,403)
 const buf=await (await b.post('get',query)).arrayBuffer()
 assert.equal(new TextDecoder().decode(await y.open(buf,row.mine)),'hello')
 new Uint8Array(buf)[12]^=1
 await assert.rejects(y.open(buf,false))
 assert.equal((await b.post('get',{name:'alice',id:{$gt:0}})).status,403)
 const message=await db.messages.findOne({id:row.id})
 assert.equal(message.expires.getTime()-message.t,lifetime)
 const chunk=await db.parts.findOne({_id:message._id+':0'})
 assert.equal(+chunk.expires,+message.expires)
 await db.messages.updateOne({_id:message._id},{$set:{expires:new Date(0)}})
 assert.equal((await b.post('get',query)).status,403)
 assert.deepEqual(await (await b.post('timeline',{name:'alice',after:0})).json(),[])
 assert.equal(await unread(b),0)
 const big=await x.seal(new Uint8Array(16*1024*1024))
 assert.equal((await a.post('send?name=bob',big)).status,200)
 const [media]=await (await b.post('timeline',{name:'alice',after:row.id})).json()
 assert.deepEqual(await (await b.post('get',{name:'alice',id:media.id})).arrayBuffer(),await big.arrayBuffer())
 const list=await (await a.post('list')).json()
 assert.deepEqual(Object.keys(list.contacts[0]).sort(),['delivered','latest','name','ok','outgoing','pic','pub','read','start','typing','unread'])
 assert.equal((await send()).status,200)
 assert.equal(await unread(b),2)
 await a.post('seen',{name:'bob',id:media.id})
 assert.equal(await unread(b),2)
 await b.post('seen',{name:'alice',id:media.id})
 assert.equal(await unread(b),1)
 await b.post('seen',{name:'alice',id:media.id+1})
 assert.equal(await unread(b),0)
 for(const c of [db.messages,db.parts,db.sessions]){
  const indexes=Array.isArray(c.indexes)?c.indexes:await c.indexes()
  assert.ok(indexes.some(i=>(i.key||i.keys).expires===1&&(i.options||i).expireAfterSeconds===0))
 }
 // A new browser must claim a code before accessing contacts.
 const b2=await join('bob',undefined,true)
 assert.deepEqual((await (await b2.post('list')).json()).contacts,[])
 assert.ok((await (await b2.post('devices')).json()).locked)
 const transfer=await pack(b.keys,[a.pub])
 assert.equal((await b.post('link',{id:transfer.id,box:transfer.box})).status,200)
 await restore(transfer.code,async id=>(await b2.post('claim',{id})).json(),b.pub)
 const devices=(await (await b.post('devices')).json()).devices
 assert.equal(devices.length,2)
 const other=devices.find(d=>!d.current)
 assert.equal((await a.post('revoke',{id:other.id})).status,403)
 assert.equal((await b.post('revoke',{id:other.id})).status,200)
 assert.ok((await (await b2.post('list')).json()).locked)
 assert.equal((await b2.post('pin',{pin:'0345',device:b2.device})).status,403)
 assert.equal((await b.post('push-subscribe',{endpoint:'https://evil.example/push'})).status,403)
 assert.equal((await b.post('push-subscribe',{endpoint:'https://fcm.googleapis.com/fcm/send/test'})).status,200)
 assert.equal((await (await b.post('devices')).json()).devices[0].push,true)
 assert.equal((await b.post('block',{name:'alice'})).status,200)
 assert.equal((await send()).status,403)
 assert.deepEqual((await (await b.post('blocked')).json()).names,['alice'])
 assert.equal((await a.post('invite',{name:'bob'})).status,403)
 assert.equal((await b.post('unblock',{name:'alice'})).status,200)
 assert.equal((await a.post('invite',{name:'bob'})).status,200)
 assert.equal((await b.post('accept',{name:'alice'})).status,200)
 assert.deepEqual(await (await b.post('timeline',{name:'alice',after:0})).json(),[])
 assert.equal((await b.post('get',{name:'alice',id:media.id})).status,403)
 assert.equal((await send()).status,200)
 assert.equal((await a.post('remove',{name:'bob'})).status,200)
 assert.equal((await send()).status,403)
 await a.post('lock')
 assert.ok((await (await a.post('list')).json()).locked)
 assert.equal((await a.post('pin',{pin:'0000',device:a.device})).status,403)
 assert.ok((await (await a.post('list')).json()).locked)
 await b.post('lock')
 assert.equal((await b.post('pin',{pin:'0345',device:b.device})).status,200)
 assert.equal((await (await b.post('list')).json()).name,'bob')
})

test('Atlas diagnostics classify nested failures without leaking credentials',()=>{
 const secret='mongodb+srv://user:private-value@example.invalid/'
 for(const [error,label] of [
  [{code:'ENOTFOUND'},'DNS'],[{name:'MongoParseError'},'URI'],
  [{code:18},'AUTH'],[{code:13},'PERMISSIONS'],[{code:'CERT_HAS_EXPIRED'},'TLS'],
  [{code:8000,message:'bad auth : authentication failed'},'AUTH']
 ]){
  const nested={reason:{servers:new Map([['host',{error:{message:secret,...error}}]])}}
  const result=diagnosis(nested,'connection')
  assert.ok(result.startsWith(label+':'))
  assert.ok(!result.includes('private-value'))
 }
})

test('Atlas SRV and standard replica set URIs preserve database selection',()=>{
 assert.equal(databaseName('mongodb+srv://user:p%40ss@example.invalid/?appName=test'),'cha-cha-chats')
 const base='mongodb://user:p%2Fss@a:27017,b:27017,c:27017'
 assert.equal(databaseName(base+'/chat?ssl=true&replicaSet=test&authSource=admin'),'chat')
 assert.equal(databaseName(base+'/?tls=true'),'cha-cha-chats')
 assert.equal(databaseName(base),'cha-cha-chats')
 assert.match(diagnosis({code:'ENOTFOUND',message:'querySrv ENOTFOUND'},'connection'),/SRV ENOTFOUND/)
})

test('Render password file overrides stale URI and encodes reserved characters',()=>{
 const url=new URL(atlasUri('bad',path=>{
  if(path!=='/etc/secrets/mongo-password')throw Object.assign(Error(),{code:'ENOENT'})
  return 'example@:/?#%+!\r\n'
 }))
 assert.equal(decodeURIComponent(url.password),'example@:/?#%+!')
 assert.equal(url.pathname,'/cha-cha-chats')
 assert.equal(url.searchParams.get('authSource'),'admin')
 const missing=()=>{throw Object.assign(Error(),{code:'ENOENT'})}
 assert.equal(atlasUri('MONGODB_URI="mongodb://example.invalid/"',missing),'mongodb://example.invalid/')
 assert.throws(()=>atlasUri('bad',()=>''),/Atlas secret file/)
})

test('Atlas export, quoted URI, copied filenames and isolated credentials',()=>{
 const fake='mongodb+srv://demo:example@cluster.invalid/?retryWrites=true&w=majority'
 const text=['# Atlas export','MONGODB_USERNAME="demo"','MONGODB_PASSWORD="example"','MONGODB_URI="'+fake+'"','COVE_TEST_ONLY=ignored'].join('\r\n')
 const reader=(name,value)=>path=>{
  if(path==='/etc/secrets/'+name)return value
  throw Object.assign(Error(),{code:'ENOENT'})
 }
 for(const name of ['atlas-credentials.env','atlas-credentials (1)(1).env','atlas-credentials (1).env','mongo-password']){
  assert.equal(atlasUri('stale',reader(name,text)),fake)
 }
 assert.equal(process.env.COVE_TEST_ONLY,undefined)
 const pair='MONGODB_USERNAME="demo"\nMONGODB_PASSWORD="a@b#c"'
 assert.equal(new URL(atlasUri(null,reader('atlas-credentials.env',pair))).password,'a%40b%23c')
 assert.equal(new URL(atlasUri(null,reader('none',''),{MONGODB_USERNAME:'demo',MONGODB_PASSWORD:'example'})).username,'demo')
 assert.throws(()=>atlasUri('stale',reader('atlas-credentials.env','OTHER=private')),/Atlas secret file needs/)
})


 test('privacy-preserving push and VAPID signing',async()=>{
 const v=vapid('qa-secret','https://example.com');assert.equal(v.publicKey,vapid('qa-secret','https://example.com').publicKey);assert.ok(validEndpoint('https://fcm.googleapis.com/fcm/send/test'));assert.ok(!validEndpoint('https://fcm.googleapis.com.evil.example/test'));assert.ok(!validEndpoint('https://127.0.0.1/test'));assert.equal(await push('https://fcm.googleapis.com/fcm/send/test',v,{request:async(url,opt)=>{assert.equal(opt.redirect,'error');assert.ok(opt.headers.Authorization.startsWith('vapid t='));assert.equal(opt.body,undefined);return {status:410}}}),false)
 })

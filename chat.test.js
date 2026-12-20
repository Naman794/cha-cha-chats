import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {generate,publicKey,channel} from './crypto.js'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
const dir=mkdtempSync(tmpdir()+'/cove-')
const origin='http://localhost:3100'
Object.assign(process.env,{NODE_ENV:'test',ORIGIN:origin,SECRET:'test',GOOGLE_CLIENT_ID:'test',GOOGLE_CLIENT_SECRET:'test',DATA:dir+'/test.db'})
const {server}=await import('./server.js')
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
 const db=new DatabaseSync(process.env.DATA)
 t.after(()=>{global.fetch=original;server.close();db.close();rmSync(dir,{recursive:true})})
 async function join(name){
 const keys=await generate()
 const login=await request(base+'/login',{redirect:'manual'})
 const cookie=login.headers.get('set-cookie').split(';')[0]
 global.fetch=async url=>Response.json(url.includes('userinfo')?{sub:name}:{access_token:'ok'})
 const cb=await request(base+'/callback?code=test&state='+cookie.split('=')[1],{redirect:'manual',headers:{cookie}})
 assert.equal(cb.status,302)
 const sid=cb.headers.get('set-cookie').split(';')[0]
 const post=(route,body={})=>request(base+'/'+route,{method:'POST',headers:{origin,cookie:sid},body:body instanceof Blob?body:JSON.stringify(body)})
 const pub=await publicKey(keys)
 assert.equal((await post('pin',{name,pub,pic:'',pin:'0345'})).status,200)
 return {post,pub,keys}
 }
 const a=await join('alice'),b=await join('bob'),c=await join('eve')
 const x=await channel(a.keys,b.pub),y=await channel(b.keys,a.pub)
 assert.equal(x.fingerprint,y.fingerprint)
 const packet=await x.seal(new TextEncoder().encode('hello'))
 const send=()=>a.post('send?name=bob',packet)
 assert.equal((await send()).status,403)
 assert.equal((await a.post('invite',{name:'bob'})).status,200)
 assert.equal((await send()).status,403)
 assert.equal((await a.post('accept',{name:'bob'})).status,403)
 assert.equal((await b.post('accept',{name:'alice'})).status,200)
 assert.equal((await send()).status,200)
 const [row]=await (await b.post('timeline',{name:'alice',after:0})).json()
 const query={name:'alice',id:row.id}
 assert.equal((await c.post('get',query)).status,403)
 const buf=await (await b.post('get',query)).arrayBuffer()
 assert.equal(new TextDecoder().decode(await y.open(buf,row.mine)),'hello')
 new Uint8Array(buf)[12]^=1
 await assert.rejects(y.open(buf,false))
 db.exec('update msgs set t=1')
 assert.equal((await b.post('get',query)).status,403)
 await a.post('lock')
 assert.ok((await (await a.post('list')).json()).locked)
 assert.equal((await a.post('pin',{pin:'0000'})).status,403)
})

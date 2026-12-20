import {connect} from './database.js'
import {createServer} from 'node:http'
import {createHmac,randomBytes,createECDH,scrypt,timingSafeEqual} from 'node:crypto'
import {promisify} from 'node:util'
import {readFileSync} from 'node:fs'
const {PORT=3000,DATA='cove.db',SECRET,GOOGLE_CLIENT_ID:client_id,GOOGLE_CLIENT_SECRET:client_secret,RENDER_EXTERNAL_URL,ORIGIN}=process.env
const origin=ORIGIN||RENDER_EXTERNAL_URL||'http://localhost:'+PORT
const redirect_uri=origin+'/callback', secure=origin.startsWith('https:')
if(!SECRET||!client_id||!client_secret||(!secure&&!origin.startsWith('http://localhost:')))throw Error('Check configuration')
const url=process.env.NODE_ENV==='test'?process.env.TEST_DATABASE_URL:process.env.DATABASE_URL
if(!url && process.env.NODE_ENV!=='test' && (process.env.RENDER||RENDER_EXTERNAL_URL))
 throw Error('Set DATABASE_URL in Render Environment to your Neon PostgreSQL connection string')
export const {one,run,all,close}=await connect(url,DATA,process.env.NODE_ENV==='test')
const ttl=72*3600000, cutoff=()=>Date.now()-ttl
export async function clean(){
 await run('delete from msgs where t<=?',cutoff())
 await run('delete from sessions where until<=?',Date.now())
}
await clean()
if(process.env.NODE_ENV!=='test'){
 let cleaning=false
 setInterval(async()=>{
  if(cleaning)return
  cleaning=true
  try{await clean()}catch(e){console.error('Expiry cleanup failed',e.code)}
  finally{cleaning=false}
 },60000).unref()
}
const hash=x=>createHmac('sha256',SECRET).update(x).digest('hex')
const rand=()=>randomBytes(32).toString('hex')
function check(v,msg='Access denied'){if(!v)throw Error(msg,{cause:403})}
const assets={'/':'index.html','/app.js':'app.js','/crypto.js':'crypto.js','/style.css':'style.css'}
const busy=new Set()
export const server=createServer(async(req,res)=>{
 const url=new URL(req.url,origin), path=url.pathname
 const cookie=n=>req.headers.cookie?.split('; ').find(x=>x.startsWith(n+'='))?.slice(n.length+1)
 const set=(n,v,s)=>res.setHeader('Set-Cookie',n+'='+v+'; HttpOnly; SameSite=Lax; Path=/; Max-Age='+s+(secure?'; Secure':''))
 const redirect=u=>res.writeHead(302,{Location:u}).end()
 const json=x=>res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(x))
 res.setHeader('Cache-Control','no-store')
 res.setHeader('Referrer-Policy','no-referrer')
 res.setHeader('X-Content-Type-Options','nosniff')
 res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; img-src 'self' data: blob:; media-src blob:")
 try{
 if(path==='/health')return res.end('ok')
 if(Object.hasOwn(assets,path)){
 res.setHeader('Content-Type',path==='/'?'text/html; charset=utf-8':path.endsWith('js')?'text/javascript':'text/css')
 return res.end(readFileSync(assets[path]))
 }
 if(path==='/login'){
 const state=rand()
 set('oauth',state,600)
 return redirect('https://accounts.google.com/o/oauth2/v2/auth?'+new URLSearchParams({state,client_id,redirect_uri,response_type:'code',scope:'openid',prompt:'select_account'}))
 }
 if(path==='/callback'){
 check(cookie('oauth')&&cookie('oauth')===url.searchParams.get('state'))
 const token=await fetch('https://oauth2.googleapis.com/token',{method:'POST',body:new URLSearchParams({client_id,client_secret,redirect_uri,code:url.searchParams.get('code'),grant_type:'authorization_code'})})
 check(token.ok,'Sign-in failed. Retry from home.')
 const info=await fetch('https://openidconnect.googleapis.com/v1/userinfo',{headers:{Authorization:'Bearer '+(await token.json()).access_token}})
 const {sub}=await info.json()
 check(info.ok&&sub)
 const sid=rand()
 await run('insert into sessions(token,u,until) values(?,?,?)',hash(sid),hash('google:'+sub),Date.now()+86400000)
 set('sid',sid,86400)
 res.appendHeader('Set-Cookie','oauth=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax')
 return redirect('/')
 }
 check(req.method==='POST'&&req.headers.origin===origin)
 const token=hash(cookie('sid')||'')
 const session=()=>one('select * from sessions where token=? and until>?',token,Date.now())
 const initial=await session()
 if(!initial)return json({login:true})
 const u=initial.u
 if(path==='/logout'){await run('delete from sessions where token=?',token);return json({})}
 if(path==='/lock'){await run('update sessions set access=0 where token=?',token);return json({})}
 const chunks=[]
 let size=0
 for await(const chunk of req){size+=chunk.length;check(size<=(path==='/send'?17*1024*1024:65000),'Too large');chunks.push(chunk)}
 const raw=Buffer.concat(chunks),data=path==='/send'?{}:JSON.parse(raw.toString())
 const me=await one('select * from users where id=?',u)
 const s=await session()
 check(s)
 if(path==='/status')return json({u,setup:!me,locked:s.access<=Date.now()})
 if(path==='/pin'){
 const {pin,name,pic,pub}=data
 check(typeof pin==='string'&&/^\d{4}$/.test(pin)&&!busy.has(u)&&!(me?.retry>Date.now()),'Use four digits or wait before retrying')
 busy.add(u)
 try{
 const salt=me?.salt||rand()
 const key=await promisify(scrypt)(hash(u+':'+pin),salt,32)
 if(!me){
 check(typeof name==='string'&&/^[a-z0-9_]{3,24}$/.test(name),'Use 3–24 lowercase letters, digits or underscores')
 check(typeof pic==='string'&&(!pic||/^data:image\/jpeg;base64,[a-zA-Z0-9+/=]+$/.test(pic)))
 createECDH('prime256v1').setPublicKey(Buffer.from(pub,'base64'))
 check(await run('insert into users(id,name,pic,pub,salt,pin) values(?,?,?,?,?,?) on conflict do nothing',u,name,pic,pub,salt,key),'Username unavailable')
 }else if(!timingSafeEqual(key,me.pin)){
 await run('update users set fail=fail+1,retry=? where id=?',Date.now()+Math.min(3600000,1000*2**me.fail),u)
 check(false,'Incorrect PIN. Retry delay increases with each attempt.')
 }
 await run('update users set fail=0,retry=0 where id=?',u)
 await run('update sessions set access=? where token=?',Date.now()+300000,token)
 return json({})
 }finally{busy.delete(u)}
 }
 if(!me||s.access<=Date.now())return json({locked:true})
 if(path==='/touch')await run('update sessions set access=? where token=?',Date.now()+300000,token)
 const name=path==='/send'?url.searchParams.get('name'):data.name
 const peer=typeof name==='string'?await one('select id,pub from users where name=?',name):null
 if(path==='/invite'){
 check(peer&&peer.id!==u,'Check the username')
 check(await run('insert into pairs(k,a,b) values(?,?,?) on conflict do nothing',[u,peer.id].sort().join('-'),u,peer.id),'Already invited')
 }
 if(path==='/list'||path==='/invite'||path==='/touch'){
 const contacts=await all('select name,pic,pub,ok,a=? outgoing from pairs join users on users.id=case when a=? then b else a end where a=? or b=?',u,u,u,u)
 return json({name:me.name,pic:me.pic,pub:me.pub,contacts})
 }
 const k=[u,peer?.id].sort().join('-')
 const pair=await one('select * from pairs where k=?',k)
 check(pair)
 if(path==='/accept'||path==='/decline'){
 check(pair.b===u&&!pair.ok)
 await run(path==='/accept'?'update pairs set ok=1 where k=? and ok=0 and b=?':'delete from pairs where k=? and ok=0 and b=?',k,u)
 return json({})
 }
 check(pair.ok)
 if(path==='/timeline')return json(await all('select id,a=? mine,t,length(body) bytes from msgs where k=? and t>? and id>? order by id limit 50',u,k,cutoff(),data.after))
 if(path==='/get'){
 const msg=await one('select body from msgs where k=? and id=? and t>?',k,data.id,cutoff())
 check(msg,'Message expired')
 return res.writeHead(200,{'Content-Type':'application/octet-stream'}).end(msg.body)
 }
 check(path==='/send'&&size>=28)
 check((await one('select coalesce(sum(length(body)),0) n from msgs where a=? and t>?',u,cutoff())).n+size<=128*1024*1024,'72-hour upload quota reached')
 await run('insert into msgs(k,a,t,body) values(?,?,?,?)',k,u,Date.now(),raw)
 return json({})
 }catch(e){if(e.code)console.error('Request failed',e.code);return res.writeHead(e.cause===403?403:400,{'Content-Type':'text/plain'}).end(e.cause===403?e.message:'Request failed')}
})
if(process.env.NODE_ENV!=='test')server.listen(+PORT,secure?'0.0.0.0':'127.0.0.1')

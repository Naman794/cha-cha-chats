import {connect,create,contacts,send,timeline,read} from './database.js'
import {createServer} from 'node:http'
import {createHmac,randomBytes,createECDH,scrypt,timingSafeEqual} from 'node:crypto'
import {promisify} from 'node:util'
import {vapid,validEndpoint,push} from './push.js'
import {readFileSync} from 'node:fs'
const {PORT=3000,SECRET,GOOGLE_CLIENT_ID:client_id,GOOGLE_CLIENT_SECRET:client_secret,RENDER_EXTERNAL_URL,ORIGIN}=process.env
const origin=ORIGIN||RENDER_EXTERNAL_URL||'http://localhost:'+PORT
const redirect_uri=origin+'/callback', secure=origin.startsWith('https:')
if(!SECRET||!client_id||!client_secret||(!secure&&!origin.startsWith('http://localhost:')))throw Error('Check configuration')
const testing=process.env.NODE_ENV==='test'
export const db=testing&&!process.env.TEST_MONGODB_URI
 ?await (await import('./mock.js')).memory()
 :await connect(testing?process.env.TEST_MONGODB_URI:process.env.MONGODB_URI,testing)
const {users,sessions,pairs,devices,blocks}=db
const webPush=vapid(SECRET,origin),pushTimes=new Map()
async function notifyUser(u){
 const now=Date.now()
 for(const [k,t] of pushTimes)if(now-t>60000)pushTimes.delete(k)
 if(now-(pushTimes.get(u)||0)<10000)return
 pushTimes.set(u,now)
 for(const d of await devices.find({u,revoked:{$ne:true}}).toArray())if(d.endpoint){
  try{if(!await push(d.endpoint,webPush))await devices.updateOne({_id:d._id,endpoint:d.endpoint},{$set:{endpoint:null}})}catch{}
 }
}
const deviceKey=(u,token)=>hash('device:'+u+':'+token)
const deviceToken=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const allowedLabel=v=>typeof v==='string'?v.slice(0,60):'Browser'
async function registerDevice(u,id,label){
 await create(devices,{_id:id,u,label,created:Date.now(),last:Date.now(),revoked:false})
 await devices.updateOne({_id:id,u},{$set:{last:Date.now()}})
}
const blocked=async(u,v)=>Boolean(await blocks.findOne({_id:u+':'+v})||await blocks.findOne({_id:v+':'+u}))

const hash=x=>createHmac('sha256',SECRET).update(x).digest('hex')
const rand=()=>randomBytes(32).toString('hex')
function check(v,msg='Access denied'){if(!v)throw Error(msg,{cause:403})}
const assets={'/qr.js':'qr.js','/':'index.html','/app.js':'app.js','/crypto.js':'crypto.js','/style.css':'style.css','/manifest.webmanifest':'manifest.webmanifest','/sw.js':'sw.js','/icon.svg':'icon.svg','/icon-192.png':'icon-192.png','/icon-512.png':'icon-512.png'}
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
 res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; img-src 'self' data: blob:; media-src blob:; worker-src 'self'; manifest-src 'self'")
 try{
 if(path==='/health')return res.end('ok')
 if(Object.hasOwn(assets,path)){
 res.setHeader('Content-Type',path==='/'?'text/html; charset=utf-8':path.endsWith('js')?'text/javascript':path.endsWith('webmanifest')?'application/manifest+json':path.endsWith('svg')?'image/svg+xml':path.endsWith('png')?'image/png':'text/css')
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
 await sessions.insertOne({_id:hash(sid),u:hash('google:'+sub),expires:new Date(Date.now()+86400000),access:0})
 set('sid',sid,86400)
 res.appendHeader('Set-Cookie','oauth=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax')
 return redirect('/')
 }
 check(req.method==='POST'&&req.headers.origin===origin)
 const token=hash(cookie('sid')||'')
 const session=()=>sessions.findOne({_id:token,expires:{$gt:new Date()}})
 const initial=await session()
 if(!initial)return json({login:true})
 const u=initial.u
 if(path==='/logout'){set('sid','',0);if(initial.device)await devices.updateOne({_id:initial.device,u},{$set:{endpoint:null}});await sessions.deleteOne({_id:token});return json({})}
 if(path==='/lock'){await sessions.updateOne({_id:token},{$set:{access:0}});return json({})}
 const chunks=[]
 let size=0
 for await(const chunk of req){size+=chunk.length;check(size<=(path==='/send'?17*1024*1024:65000),'Too large');chunks.push(chunk)}
 const raw=Buffer.concat(chunks),data=path==='/send'?{}:JSON.parse(raw.toString())
 const me=await users.findOne({_id:u})
 const s=await session()
 check(s)
 const activeDevice=s.device?await devices.findOne({_id:s.device,u,revoked:{$ne:true}}):null
 if(path==='/status')return json({u,setup:!me,locked:s.access<=Date.now()||!activeDevice})
 if(path==='/pin'){
 const {pin,name,pic,pub,device,label}=data
 check(deviceToken(device),'Reload to register this browser')
 const did=deviceKey(u,device)
 const existing=await devices.findOne({_id:did,u})
 check(!existing?.revoked,'This device was revoked. Clear its site data and link again.')
 check(typeof pin==='string'&&/^\d{4}$/.test(pin)&&!busy.has(u)&&!(me?.retry>Date.now()),'Use four digits or wait before retrying')
 busy.add(u)
 try{
 const salt=me?.salt||rand()
 const key=await promisify(scrypt)(hash(u+':'+pin),salt,32)
 if(!me){
 check(typeof name==='string'&&/^[a-z0-9_]{3,24}$/.test(name),'Use 3–24 lowercase letters, digits or underscores')
 check(typeof pic==='string'&&(!pic||/^data:image\/jpeg;base64,[a-zA-Z0-9+/=]+$/.test(pic)))
 check(typeof pub==='string'&&pub.length===88)
 createECDH('prime256v1').setPublicKey(Buffer.from(pub,'base64'))
 check(await create(users,{_id:u,name,pic,pub,salt,pin:key,fail:0,retry:0}),'Username unavailable')
 }else if(!timingSafeEqual(key,me.pin)){
 await users.updateOne({_id:u},{$inc:{fail:1},$set:{retry:Date.now()+Math.min(3600000,1000*2**me.fail)}})
 check(false,'Incorrect PIN. Retry delay increases with each attempt.')
 }
 await users.updateOne({_id:u},{$set:{fail:0,retry:0}})
 const known=await devices.findOne({u})
 const pending=Boolean(known&&!existing)
 if(!pending)await registerDevice(u,did,allowedLabel(label))
 await sessions.updateOne({_id:token},{$set:{access:Date.now()+300000,device:did,pending,label:allowedLabel(label)}})
 return json({pending})
 }finally{busy.delete(u)}
 }
 if(!me||s.access<=Date.now()||!s.device)return json({locked:true})
 if(!activeDevice&&!s.pending)return json({locked:true})
 if(s.pending&&path==='/list')return json({name:me.name,pub:me.pub,pic:me.pic,contacts:[]})
 if(s.pending&&path!=='/claim')return json({locked:true})
 if(path==='/devices'){
  const rows=await devices.find({u,revoked:{$ne:true}}).toArray()
  return json({devices:rows.map(d=>({id:d._id,label:d.label,last:d.last,current:d._id===s.device,push:!!d.endpoint}))})
 }
 if(path==='/revoke'){
  check(typeof data.id==='string'&&data.id!==s.device)
  check((await devices.updateOne({_id:data.id,u,revoked:{$ne:true}},{$set:{revoked:true,endpoint:null}})).modifiedCount)
  await sessions.updateMany({u,device:data.id},{$set:{access:0,pending:false}})
  return json({})
 }
 if(path==='/push-key')return json({key:webPush.publicKey})
 if(path==='/push-subscribe'){
  check(data.endpoint===null||validEndpoint(data.endpoint),'Unsupported push provider')
  await devices.updateOne({_id:s.device,u,revoked:{$ne:true}},{$set:{endpoint:data.endpoint}})
  return json({})
 }
 if(path==='/blocked'){
  const rows=await blocks.find({u}).toArray()
  return json({names:rows.map(x=>x.name)})
 }
 if(path==='/link'||path==='/claim'){
  check(typeof data.id==='string'&&/^[A-Za-z0-9+/]{43}=$/.test(data.id))
  const _id='link:'+hash(u+':'+data.id)
  if(path==='/link'){
   check(typeof data.box==='string'&&data.box.length<60000&&/^[A-Za-z0-9+/]+=*$/.test(data.box),'Too many chats to link')
   await sessions.insertOne({_id,u,box:data.box,expires:new Date(Date.now()+300000)})
   return json({})
  }
  const filter={_id,u,expires:{$gt:new Date()}}
  const item=await sessions.findOne(filter)
  check(item&&(await sessions.deleteOne(filter)).deletedCount===1,'Invalid or expired device code.')
  if(s.pending){
   check(!(await devices.findOne({_id:s.device,u}))?.revoked,'Device revoked')
   await registerDevice(u,s.device,s.label)
   await sessions.updateOne({_id:token},{$set:{pending:false}})
  }
  return json({box:item.box})
 }
 if(path==='/touch'){await sessions.updateOne({_id:token},{$set:{access:Date.now()+300000}});await devices.updateOne({_id:s.device,u},{$set:{last:Date.now()}})}
 const name=path==='/send'?url.searchParams.get('name'):data.name
 const peer=typeof name==='string'?await users.findOne({name},{projection:{_id:1}}):null
 if(path==='/invite'){
 check(peer&&peer._id!==u,'Check the username')
 check(!await blocked(u,peer._id),'Invitation unavailable')
 const id=[u,peer._id].sort().join('-')
 const old=await pairs.findOne({_id:id})
 if(old?.removed){check((await pairs.updateOne({_id:id,removed:true},{$set:{a:u,b:peer._id,ok:false,removed:false,start:old.sequence,aTyping:0,bTyping:0,aDelivered:0,bDelivered:0,aRead:0,bRead:0}})).modifiedCount,'Already invited')}
 else check(await create(pairs,{_id:id,a:u,b:peer._id,ok:false,sequence:0}),'Already invited')
 }
 if(path==='/list'||path==='/invite'||path==='/touch'){
 const list=await contacts(db,u)
 return json({name:me.name,pic:me.pic,pub:me.pub,contacts:list})
 }
 check(peer)
 const k=[u,peer._id].sort().join('-')
 const pair=await pairs.findOne({_id:k})
 if(path==='/block'||path==='/unblock'||path==='/remove'){
  check(peer._id!==u)
  if(path==='/unblock'){await blocks.deleteOne({_id:u+':'+peer._id});return json({})}
  if(path==='/block')await create(blocks,{_id:u+':'+peer._id,u,v:peer._id,name})
  if(pair)await pairs.updateOne({_id:k},{$set:{removed:true,ok:false,aTyping:0,bTyping:0}})
  return json({})
 }
 check(pair&&!pair.removed&&!await blocked(u,peer._id))
 if(path==='/accept'||path==='/decline'){
 check(pair.b===u&&!pair.ok)
 const pending={_id:k,b:u,ok:false}
 if(path==='/accept')check((await pairs.updateOne(pending,{$set:{ok:true}})).modifiedCount)
 else check((await pairs.updateOne(pending,{$set:{removed:true,ok:false}})).modifiedCount)
 return json({})
 }
 check(pair.ok)
 const side=pair.a===u?'a':'b'
 if(path==='/typing'){
  check(typeof data.active==='boolean')
  await pairs.updateOne({_id:k,ok:true},{$set:{[side+'Typing']:data.active?Date.now()+5000:0}})
  return json({})
 }
 if(path==='/delivered'||path==='/seen'){
  check(Number.isSafeInteger(data.id)&&data.id>(pair.start||0)&&data.id<=pair.sequence)
  await pairs.updateOne({_id:k,ok:true},{$max:{[side+'Delivered']:data.id,...(path==='/seen'?{[side+'Read']:data.id}:{})}})
  if(path==='/seen')await db.messages.updateMany({k,a:peer._id,id:{$lte:data.id},seen:{$ne:true}},{$set:{seen:true}})
  return json({})
 }
 if(path==='/timeline'){
  check(Number.isSafeInteger(data.after)&&data.after>=0)
  return json(await timeline(db,k,u,Math.max(data.after,pair.start||0)))
 }
 if(path==='/get'){
 check(Number.isSafeInteger(data.id)&&data.id>(pair.start||0))
 const msg=await read(db,k,data.id)
 check(msg,'Message expired')
 return res.writeHead(200,{'Content-Type':'application/octet-stream'}).end(msg)
 }
 check(path==='/send'&&size>=28)
 const receipt=await send(db,k,u,raw)
 check(receipt,'72-hour upload quota reached')
 if(!testing)void notifyUser(peer._id).catch(()=>{})
 return json(receipt)
 }catch(e){if(e.code)console.error('Request failed',e.code);return res.writeHead(e.cause===403?403:400,{'Content-Type':'text/plain'}).end(e.cause===403?e.message:'Request failed')}
})
if(process.env.NODE_ENV!=='test')server.listen(+PORT,secure?'0.0.0.0':'127.0.0.1')


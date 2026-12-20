import {parseEnv} from 'node:util'
import {readFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
export const lifetime=72*3600000
export const chunkSize=8*1024*1024

// MongoClient validates the authority, including comma-separated replica hosts.
export function databaseName(uri){
 const authorityAndPath=uri.slice(uri.indexOf('://')+3).split('?')[0]
 const slash=authorityAndPath.indexOf('/')
 return slash<0?'cha-cha-chats':decodeURIComponent(authorityAndPath.slice(slash+1))||'cha-cha-chats'
}

function readSecret(name,read){
 try{return read('/etc/secrets/'+name,'utf8')}
 catch(e){
  if(e.code!=='ENOENT')throw Error('Cannot read Render secret file '+name)
 }
}

function fromPassword(user,password){
 if(!user||!password||/[\r\n]/.test(password)||/^mongodb(\+srv)?:\/\//.test(password))
  throw Error('Check mongo-password or Atlas username and password')
 const host='chachats.dpp0jj8.mongodb.net'
 return 'mongodb+srv://'+encodeURIComponent(user)+':'+encodeURIComponent(password)+'@'+host+'/cha-cha-chats?authSource=admin'
}

function fromExport(text){
 let env
 try{env=parseEnv(text.replace(/^\uFEFF/,''))}
 catch{throw Error('Invalid Atlas secret file format')}
 if(env.MONGODB_URI?.trim())return env.MONGODB_URI.trim()
 if(env.MONGODB_USERNAME&&env.MONGODB_PASSWORD)return fromPassword(env.MONGODB_USERNAME,env.MONGODB_PASSWORD)
 throw Error('Atlas secret file needs MONGODB_URI or MONGODB_USERNAME and MONGODB_PASSWORD')
}

export function atlasUri(fallback,read=readFileSync,env=process.env){
 // Read only known Atlas filenames. Do not inject the export into process.env.
 for(const name of ['atlas-credentials.env','atlas-credentials (1)(1).env','atlas-credentials (1).env']){
  const text=readSecret(name,read)
  if(text!==undefined)return fromExport(text)
 }
 const password=readSecret('mongo-password',read)
 if(password!==undefined){
  if(/^\s*MONGODB_(URI|USERNAME|PASSWORD)\s*=/m.test(password))return fromExport(password)
  return fromPassword('n26617837_db_user',password.replace(/\r?\n$/,''))
 }
 if(fallback?.trim())return fallback.trim().replace(/^MONGODB_URI\s*=\s*/,'').replace(/^(['"])(.*)\1$/,'$2')
 if(env.MONGODB_PASSWORD)return fromPassword(env.MONGODB_USERNAME||'n26617837_db_user',env.MONGODB_PASSWORD)
}

export async function connect(uri,testing=false){
 if(!testing)uri=atlasUri(uri)
 if(!uri)throw Error('Add atlas-credentials.env under Render Secret Files or set MONGODB_URI')
 const {MongoClient}=await import('mongodb')
 let client,stage='URI'
 try{
  uri=uri.trim()
  if(!/^mongodb(\+srv)?:\/\//.test(uri)||/[<>\s]/.test(uri))
   throw Error('Invalid URI')
  client=new MongoClient(uri,{maxPoolSize:8,promoteBuffers:true,serverSelectionTimeoutMS:20000,tls:true})
  stage='connection'
  await client.connect()
  stage='database selection'
  const db=client.db(databaseName(uri))
  const prefix=testing?'test_'+randomUUID()+'_':'cove_'
  stage='index setup'
  const tables=await collections(name=>db.collection(prefix+name))
  return {...tables,close:async()=>{
   try{if(testing)for(const c of Object.values(tables))await c.drop()}
   finally{await client.close()}
  }}
 }catch(e){
  await client?.close().catch(()=>{})
  throw Error('Atlas '+stage+' failed ['+diagnosis(e,stage)+']')
 }
}
// Never log the raw driver message, URI, stack of the original error or server addresses.
export function diagnosis(error,stage){
 const seen=new Set(),queue=[error]
 while(queue.length&&seen.size<32){
  const e=queue.shift()
  if(!e||seen.has(e))continue
  seen.add(e)
  const detail=[e.name,e.code,e.message].join(' ')
  if(e.code===18||/authentication failed|bad auth|auth failed/i.test(detail))return 'AUTH: check database user, encoded password and authSource'
  if(e.code===13||/not authorized/i.test(detail))return 'PERMISSIONS: grant readWrite on the selected database'
  if(/ENOTFOUND|ENODATA|EAI_AGAIN|querySrv|queryTxt/i.test(detail)){
   const kind=/querySrv/i.test(detail)?'SRV':/queryTxt/i.test(detail)?'TXT':'host'
   const code=['ENOTFOUND','ENODATA','EAI_AGAIN','ETIMEOUT','ECONNREFUSED'].find(x=>x===e.code)
   return 'DNS: '+kind+' '+(code||'lookup failed')+' - check the Atlas URI and cluster status'
  }
  if(/TLS|SSL|CERT_|certificate/i.test(detail))return 'TLS: check certificate and secure connection'
  if(/MongoParseError|ERR_INVALID_URL|URIError|MongoInvalidArgumentError/i.test(detail))return 'URI: copy the driver URI and encode credentials'
  if(e.code===85||e.code===86)return 'INDEX: conflicting index definition'
  queue.push(e.cause,e.originalError)
  if(e.reason?.servers instanceof Map)for(const server of e.reason.servers.values())queue.push(server.error)
 }
 if(stage==='URI')return 'URI: remove quotes, spaces and placeholders'
 if(Number.isSafeInteger(error.code))return 'MongoDB code '+error.code
 if(stage==='connection')return 'NETWORK: check cluster availability and Render outbound access'
 return 'CONFIG: verify database name and index privileges'
}
export async function collections(get){
 const users=get('users'),sessions=get('sessions'),pairs=get('pairs'),messages=get('messages'),parts=get('parts'),devices=get('devices'),blocks=get('blocks')
 await users.createIndex({name:1},{unique:true})
 await pairs.createIndex({a:1})
 await pairs.createIndex({b:1})
 await messages.createIndex({k:1,id:1},{unique:true})
 await messages.createIndex({a:1,expires:1})
 for(const c of [sessions,messages,parts])await c.createIndex({expires:1},{expireAfterSeconds:0})
 await devices.createIndex({u:1})
 await blocks.createIndex({u:1})
 return {users,sessions,pairs,messages,parts,devices,blocks}
}
export async function create(c,doc){
 try{await c.insertOne(doc);return true}
 catch(e){if(e.code===11000)return false;throw e}
}
export async function contacts({users,pairs,messages},u){
 const links=(await pairs.find({$or:[{a:u},{b:u}]}).toArray()).filter(p=>!p.removed)
 const byId=new Map(links.map(p=>[p.a===u?p.b:p.a,p]))
 const counts=new Map()
 const keys=links.filter(p=>p.ok).map(p=>p._id)
 if(keys.length){
  const unread=await messages.find({k:{$in:keys},a:{$ne:u},seen:{$ne:true},expires:{$gt:new Date()}},{projection:{_id:0,k:1,id:1}}).toArray()
  const starts=new Map(links.map(p=>[p._id,p.start||0]))
  for(const {k,id} of unread)if(id>starts.get(k))counts.set(k,(counts.get(k)||0)+1)
 }
 const profiles=await users.find({_id:{$in:[...byId.keys()]}},{projection:{name:1,pic:1,pub:1}}).toArray()
 return profiles.map(({_id,name,pic,pub})=>{
  const p=byId.get(_id)
  return {name,pic,pub,ok:p.ok,outgoing:p.a===u,latest:p.sequence,unread:counts.get(p._id)||0,start:p.start||0,delivered:(p.a===u?p.bDelivered:p.aDelivered)||0,read:(p.a===u?p.bRead:p.aRead)||0,typing:((p.a===u?p.bTyping:p.aTyping)||0)>Date.now()}
 })
}
// One Render instance. Serialize final writes so polling never skips a late lower id.
let tail=Promise.resolve()
export function send(db,k,a,body){
 const pending=tail.then(()=>save(db,k,a,body))
 tail=pending.catch(()=>{})
 return pending
}
async function save({messages,parts,pairs},k,a,body){
 const [usage]=await messages.aggregate([
  {$match:{a,expires:{$gt:new Date()}}},{$group:{_id:null,total:{$sum:'$bytes'}}}
 ]).toArray()
 if((usage?.total||0)+body.length>128*1024*1024)return false
 const pair=await pairs.findOneAndUpdate({_id:k,ok:true,removed:{$ne:true}},{$inc:{sequence:1}},{returnDocument:'after',includeResultMetadata:false})
 if(!pair)throw Error('Unknown pair')
 const t=Date.now(),expires=new Date(t+lifetime),_id=randomUUID()
 // Publish metadata last. Interrupted uploads expire even without their parent.
 let count=0
 for(let offset=0;offset<body.length;offset+=chunkSize){
  await parts.insertOne({_id:_id+':'+count++,expires,body:body.subarray(offset,offset+chunkSize)})
 }
 await messages.insertOne({_id,k,a,id:pair.sequence,t,expires,bytes:body.length,count})
 return {id:pair.sequence,t}
}
export async function timeline({messages},k,u,after){
 const rows=await messages.find({k,id:{$gt:after},expires:{$gt:new Date()}}).sort({id:1}).limit(50).toArray()
 return rows.map(({id,a,t,bytes})=>({id,mine:a===u,t,bytes}))
}
export async function read({messages,parts},k,id){
 const msg=await messages.findOne({k,id,expires:{$gt:new Date()}})
 if(!msg)return null
 const chunks=[]
 for(let i=0;i<msg.count;i++){
  const part=await parts.findOne({_id:msg._id+':'+i,expires:{$gt:new Date()}})
  if(!part)return null
  chunks.push(part.body)
 }
 return msg.expires>Date.now()?Buffer.concat(chunks):null
}


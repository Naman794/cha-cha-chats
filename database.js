import {randomUUID} from 'node:crypto'
export const lifetime=72*3600000
export const chunkSize=8*1024*1024

export async function connect(uri,testing=false){
 if(!uri)throw Error('Set MONGODB_URI in the Render service environment')
 const {MongoClient}=await import('mongodb')
 let client
 try{
  client=new MongoClient(uri,{maxPoolSize:8,promoteBuffers:true,serverSelectionTimeoutMS:20000,tls:true})
  await client.connect()
  const db=client.db(new URL(uri).pathname.slice(1)||'cha-cha-chats')
  const prefix=testing?'test_'+randomUUID()+'_':'cove_'
  const tables=await collections(name=>db.collection(prefix+name))
  return {...tables,close:async()=>{
   try{if(testing)for(const c of Object.values(tables))await c.drop()}
   finally{await client.close()}
  }}
 }catch(e){
  await client?.close()
  throw Error('Atlas setup failed. Check MONGODB_URI, database permissions and IP access list. Code '+(Number(e.code)||'connection'))
 }
}
export async function collections(get){
 const users=get('users'),sessions=get('sessions'),pairs=get('pairs'),messages=get('messages'),parts=get('parts')
 await users.createIndex({name:1},{unique:true})
 await pairs.createIndex({a:1})
 await pairs.createIndex({b:1})
 await messages.createIndex({k:1,id:1},{unique:true})
 await messages.createIndex({a:1,expires:1})
 for(const c of [sessions,messages,parts])await c.createIndex({expires:1},{expireAfterSeconds:0})
 return {users,sessions,pairs,messages,parts}
}
export async function create(c,doc){
 try{await c.insertOne(doc);return true}
 catch(e){if(e.code===11000)return false;throw e}
}
export async function contacts({users,pairs},u){
 const links=await pairs.find({$or:[{a:u},{b:u}]}).toArray()
 const byId=new Map(links.map(p=>[p.a===u?p.b:p.a,p]))
 const profiles=await users.find({_id:{$in:[...byId.keys()]}},{projection:{name:1,pic:1,pub:1}}).toArray()
 return profiles.map(({_id,name,pic,pub})=>{
  const p=byId.get(_id)
  return {name,pic,pub,ok:p.ok,outgoing:p.a===u}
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
 const pair=await pairs.findOneAndUpdate({_id:k,ok:true},{$inc:{sequence:1}},{returnDocument:'after',includeResultMetadata:false})
 if(!pair)throw Error('Unknown pair')
 const t=Date.now(),expires=new Date(t+lifetime),_id=randomUUID()
 // Publish metadata last. Interrupted uploads expire even without their parent.
 let count=0
 for(let offset=0;offset<body.length;offset+=chunkSize){
  await parts.insertOne({_id:_id+':'+count++,expires,body:body.subarray(offset,offset+chunkSize)})
 }
 await messages.insertOne({_id,k,a,id:pair.sequence,t,expires,bytes:body.length,count})
 return true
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

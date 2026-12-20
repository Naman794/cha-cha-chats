const c=crypto.subtle,enc=new TextEncoder()
export const generate=()=>c.generateKey({name:'ECDH',namedCurve:'P-256'},false,['deriveBits'])
export async function publicKey(keys){
 if(keys.linked)return keys.own
 return btoa(String.fromCharCode(...new Uint8Array(await c.exportKey('raw',keys.publicKey))))
}
export async function channel(keys,peer){
 const own=await publicKey(keys)
 const base=keys.linked?keys.linked.get(peer):await c.importKey('raw',await shared(keys,peer),'HKDF',false,['deriveKey'])
 if(!base)throw Error('Link this browser again to include this chat.')
 const salt=await c.digest('SHA-256',enc.encode([own,peer].sort().join(':')))
 const derive=id=>c.deriveKey({name:'HKDF',salt,hash:'SHA-256',info:enc.encode('cove-v1:'+id)},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt'])
 const send=await derive(own),receive=await derive(peer)
 return {
 fingerprint:Array.from(new Uint8Array(salt),x=>x.toString(16).padStart(2,'0')).join('').match(/.{4}/g).join(' '),
 async seal(bytes){
 const iv=crypto.getRandomValues(new Uint8Array(12))
 return new Blob([iv,await c.encrypt({name:'AES-GCM',iv},send,bytes)])
 },
 open(buf,mine){return c.decrypt({name:'AES-GCM',iv:buf.slice(0,12)},mine?send:receive,buf.slice(12))}
 }
}

const encode=bytes=>btoa(Array.from(new Uint8Array(bytes),v=>String.fromCharCode(v)).join(''))
const decode=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0))
async function shared(keys,peer){
 const pub=await c.importKey('raw',decode(peer),{name:'ECDH',namedCurve:'P-256'},false,[])
 return c.deriveBits({name:'ECDH',public:pub},keys.privateKey,256)
}
async function transferKey(code){
 const bytes=Uint8Array.from(code.match(/../g),v=>parseInt(v,16))
 const id=encode(await c.digest('SHA-256',bytes))
 const key=await c.importKey('raw',bytes,'AES-GCM',false,['encrypt','decrypt'])
 return {id,key}
}
export async function pack(keys,peers){
 const code=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
 const {id,key}=await transferKey(code)
 const entries=[]
 for(const peer of peers)entries.push([peer,encode(await shared(keys,peer))])
 const iv=crypto.getRandomValues(new Uint8Array(12))
 const data=enc.encode(JSON.stringify({own:await publicKey(keys),entries}))
 return {code,id,box:encode(iv)+encode(await c.encrypt({name:'AES-GCM',iv},key,data))}
}
export async function restore(code,fetchBox,own){
 code=code.toLowerCase().replace(/[\s-]/g,'')
 if(!/^[a-f0-9]{32}$/.test(code))throw Error('Enter the full device code.')
 const {id,key}=await transferKey(code)
 const {box}=await fetchBox(id)
 const decoded=await c.decrypt({name:'AES-GCM',iv:decode(box.slice(0,16))},key,decode(box.slice(16)))
 const data=JSON.parse(new TextDecoder().decode(decoded))
 if(data.own!==own)throw Error('Account mismatch')
 const linked=new Map()
 for(const [peer,raw] of data.entries)linked.set(peer,await c.importKey('raw',decode(raw),'HKDF',false,['deriveKey']))
 return {own,linked}
}

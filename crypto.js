const c=crypto.subtle,enc=new TextEncoder()
export const generate=()=>c.generateKey({name:'ECDH',namedCurve:'P-256'},false,['deriveBits'])
export async function publicKey(keys){
 return btoa(String.fromCharCode(...new Uint8Array(await c.exportKey('raw',keys.publicKey))))
}
export async function channel(keys,peer){
 const own=await publicKey(keys)
 const pub=await c.importKey('raw',Uint8Array.from(atob(peer),x=>x.charCodeAt(0)),{name:'ECDH',namedCurve:'P-256'},false,[])
 const bits=await c.deriveBits({name:'ECDH',public:pub},keys.privateKey,256)
 const base=await c.importKey('raw',bits,'HKDF',false,['deriveKey'])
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

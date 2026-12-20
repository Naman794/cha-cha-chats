import {createECDH,createHmac,createPrivateKey,sign} from 'node:crypto'
const b64=b=>Buffer.from(b).toString('base64url')
export function vapid(secret,origin){
 const e=createECDH('prime256v1'); let n=0
 for(;;){try{e.setPrivateKey(createHmac('sha256',secret).update('cove-push-v1:'+n++).digest());break}catch{}}
 const pub=e.getPublicKey(),key=createPrivateKey({format:'jwk',key:{kty:'EC',crv:'P-256',x:b64(pub.subarray(1,33)),y:b64(pub.subarray(33)),d:b64(Buffer.concat([Buffer.alloc(32-e.getPrivateKey().length),e.getPrivateKey()]))}})
 return {publicKey:b64(pub),authorization(endpoint){
 const head=b64(JSON.stringify({typ:'JWT',alg:'ES256'})),payload=b64(JSON.stringify({aud:new URL(endpoint).origin,exp:Math.floor(Date.now()/1000)+3600,sub:origin}))
 const input=head+'.'+payload
 return 'vapid t='+input+'.'+b64(sign('sha256',Buffer.from(input),{key,dsaEncoding:'ieee-p1363'}))+', k='+b64(pub)
 }}
}
export function validEndpoint(value){
 if(typeof value!=='string'||value.length>2048)return false
 try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&!u.hash&&['fcm.googleapis.com','updates.push.services.mozilla.com','web.push.apple.com','notify.windows.com'].some(h=>u.hostname===h||h==='notify.windows.com'&&u.hostname.endsWith('.'+h))}catch{return false}
}
export async function push(endpoint,v,{request=fetch}={}){
 if(!validEndpoint(endpoint))return false
 const response=await request(endpoint,{method:'POST',redirect:'error',headers:{Authorization:v.authorization(endpoint),TTL:'60',Urgency:'normal'},signal:AbortSignal.timeout(5000)})
 return response.status!==404&&response.status!==410
}

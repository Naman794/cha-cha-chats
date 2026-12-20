import {generate,publicKey,channel} from './crypto.js'
const $=id=>document.getElementById(id)
let timer,keys,current,user,last=Date.now(),touch=last,listing=''
function notify(msg){
 $('notice').textContent=msg
 $('notice').hidden=false
 clearTimeout(timer)
 timer=setTimeout(()=>$('notice').hidden=true,5000)
}
window.onunhandledrejection=e=>notify(e.reason.message||'Please retry')
function node(type,text,parent){
 const el=document.createElement(type)
 el.textContent=text
 parent.append(el)
 return el
}
function button(parent,text,fn){
 const b=node('button',text,parent)
 b.type='button'
 b.onclick=fn
 return b
}
async function api(path,data={},binary=false){
 const r=await fetch('/'+path,{method:'POST',body:data instanceof Blob?data:JSON.stringify(data)})
 if(!r.ok)throw Error(await r.text())
 if(binary&&r.headers.get('content-type')==='application/octet-stream')return r.arrayBuffer()
 const result=await r.json()
 if(path!=='status'&&(result.login||result.locked)){
 location.replace('/')
 throw Error('Session locked')
 }
 return result
}
const storage=new Promise((resolve,reject)=>{
 const req=indexedDB.open('cove',1)
 req.onupgradeneeded=()=>req.result.createObjectStore('keys')
 req.onsuccess=()=>resolve(req.result)
 req.onerror=()=>reject(req.error)
})
async function store(id,value){
 const tx=(await storage).transaction('keys','readwrite'),os=tx.objectStore('keys')
 const req=value?os.add(value,id):os.get(id)
 return new Promise((resolve,reject)=>{
 tx.oncomplete=()=>resolve(req.result)
 tx.onabort=()=>reject(Error('Storage conflict. Reload this tab.'))
 })
}
async function portrait(file){
 if(!file)return ''
 const image=await createImageBitmap(file)
 const canvas=document.createElement('canvas')
 canvas.width=canvas.height=160
 const side=Math.min(image.width,image.height)
 canvas.getContext('2d').drawImage(image,(image.width-side)/2,(image.height-side)/2,side,side,0,0,160,160)
 image.close()
 return canvas.toDataURL('image/jpeg',.8)
}
const status=await api('status')
$('logout').onclick=async()=>{await api('logout');location.replace('/')}
if(!status.login){
 $('welcome').hidden=true
 $('auth').hidden=false
 $('title').textContent=status.setup?'Your profile':'Welcome back'
 $('profile').hidden=!status.setup
 $('handle').required=status.setup
 keys=await store(status.u)
 if(!keys&&status.setup){
 keys=await generate()
 await store(status.u,keys)
 }
 if(!keys)notify('Open Cove in the original browser. Your device key is missing.')
 $('auth').onsubmit=async e=>{
 e.preventDefault()
 if(!keys)return notify('Use your original browser profile.')
 await api('pin',{name:$('handle').value,pin:$('pin').value,pub:await publicKey(keys),pic:await portrait($('photo').files[0])})
 location.replace('/')
 }
 if(!status.locked&&!status.setup&&keys)await start()
}
function avatar(parent,p){
 if(p.pic){const img=node('img','',parent);img.className='avatar';img.src=p.pic}
}
async function list(){
 const info=await api('list')
 if(info.pub!==await publicKey(keys))throw Error('Device key mismatch')
 user=info.name
 const cache=JSON.stringify(info)
 if(cache===listing)return
 listing=cache
 $('self').replaceChildren()
 avatar($('self'),info)
 node('strong','@'+user,$('self'))
 $('people').replaceChildren()
 if(!info.contacts.length)node('p','No conversations yet.',$('people'))
 for(const p of info.contacts){
 const row=node('div','',$('people'))
 row.className='person'
 avatar(row,p)
 if(p.ok)button(row,'@'+p.name,()=>openChat(p))
 else{
 node('strong','@'+p.name,row)
 if(p.outgoing)node('small','SENT',row)
 else for(const action of ['Accept','Decline'])button(row,action,async()=>{
 await api(action.toLowerCase(),{name:p.name});await list()
 })
 }
 }
}
async function start(){
 await list()
 $('gate').hidden=true
 $('home').hidden=false
 $('lock').onclick=async()=>{
 document.body.hidden=true
 try{await api('lock');location.replace('/')}catch{document.body.hidden=false;notify('Lock failed. Close this tab.')}
 }
 for(const ev of ['keydown','pointerdown','scroll'])addEventListener(ev,()=>last=Date.now(),true)
 $('invite').onsubmit=async e=>{
 e.preventDefault()
 await api('invite',{name:$('target').value.trim().replace(/^@/,'').toLowerCase()})
 $('target').value=''
 await list()
 }
 let ticks=0
 async function poll(){
 try{
 if(Date.now()-last>=300000)return $('lock').click()
 if(last>touch&&Date.now()-touch>30000){await api('touch');touch=Date.now()}
 if(++ticks%3===0)await list()
 if(current)await refresh(current)
 }finally{setTimeout(poll,1700)}
 }
 poll()
}
function closeChat(){
 current=null
 for(const el of $('feed').children)URL.revokeObjectURL(el.url||'')
 $('feed').replaceChildren()
 $('msg').value=''
 $('file').value='';$('selected').hidden=true
 $('home').className=''
 $('empty').hidden=false
 $('thread').hidden=true
 $('tray').hidden=true
}
$('back').onclick=closeChat
async function openChat(p){
 const key=status.u+':'+p.name
 const known=await store(key)
 if(known&&known!==p.pub)return notify('Contact key changed. Chat blocked.')
 if(!known)await store(key,p.pub)
 const cipher=await channel(keys,p.pub)
 closeChat()
 current={name:p.name,cipher,after:0}
 $('home').className='active'
 $('empty').hidden=true
 $('thread').hidden=false
 $('who').textContent='@'+p.name
 $('verify').onclick=()=>{$('code').textContent=cipher.fingerprint;$('dialog').showModal()}
 await refresh(current)
}
const max=16*1024*1024
async function unpack(bytes){
 const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
 const chunks=[]
 let length=0
 while(true){
 const {value,done}=await reader.read()
 if(done)break
 if((length+=value.length)>max){await reader.cancel();throw Error('File too large')}
 chunks.push(value)
 }
 return new Blob(chunks)
}
async function display(chat,m,el){
 const buf=await api('get',{name:chat.name,id:m.id},true)
 const bytes=new Uint8Array(await chat.cipher.open(buf,m.mine))
 const split=bytes.indexOf(10)
 if(split<0||split>32768)throw Error('Invalid message')
 const h=JSON.parse(new TextDecoder().decode(bytes.slice(0,split)))
 const payload=bytes.slice(split+1)
 const body=h.zip?await unpack(payload):new Blob([payload])
 if(current!==chat||!el.isConnected)return
 el.replaceChildren()
 if(h.text)node('div',h.text,el)
 if(h.file){
 const type=/^(image\/(png|jpeg|webp|gif)|video\/(mp4|webm|quicktime))$/.test(h.type)?h.type:'application/octet-stream'
 el.url=URL.createObjectURL(new Blob([body],{type}))
 if(type.startsWith('image')||type.startsWith('video')){
 const media=node(type.startsWith('image')?'img':'video','',el)
 media.controls=true
 media.src=el.url
 }
 const a=node('a','↓ '+h.file,el)
 a.download=h.file
 a.href=el.url
 }
 const stamp=node('time',new Date(m.t).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'}),el)
 stamp.title='Expires '+new Date(m.t+259200000).toLocaleString()
}
async function refresh(chat){
 if(chat.busy)return
 chat.busy=true
 try{
 for(const el of [...$('feed').children])if(+el.dataset.until<=Date.now()){
 URL.revokeObjectURL(el.url||'');el.remove()
 }
 const rows=await api('timeline',{name:chat.name,after:chat.after})
 const feed=$('feed'),bottom=feed.scrollHeight-feed.scrollTop-feed.clientHeight<80
 for(const m of rows){
 if(current!==chat)return
 const el=node('article','',feed)
 el.dataset.until=m.t+259200000
 if(m.mine)el.className='mine'
 const load=async()=>{
 el.textContent='Opening…'
 try{await display(chat,m,el)}catch{el.replaceChildren();button(el,'Unable to open · Retry',load)}
 }
 if(m.bytes>256000)button(el,'Open encrypted file · '+(m.bytes/1048576).toFixed(1)+' MiB',load)
 else await load()
 chat.after=m.id
 if(bottom)feed.scrollTop=feed.scrollHeight
 }
 }finally{chat.busy=false}
}
$('emoji').onclick=()=>$('tray').hidden=!$('tray').hidden
for(const emoji of ['😀','😂','❤️','🥹','🔥','👍','🎉','😍','🙌','✨'])button($('tray'),emoji,()=>{$('msg').value+=emoji;$('msg').focus()})
$('file').onchange=()=>{
 const file=$('file').files[0]
 $('selected').hidden=!file
 $('selected').textContent=file?'×  '+file.name:''
}
$('selected').onclick=()=>{$('file').value='';$('file').onchange()}
$('compose').onsubmit=async e=>{
 e.preventDefault()
 const chat=current,text=$('msg').value.trim(),file=$('file').files[0]
 if(!chat||chat.sending||(!text&&!file))return
 if(file?.size>max){$('selected').click();return notify('Choose a file up to 16 MiB')}
 chat.sending=true
 const send=$('compose').lastElementChild
 send.disabled=true
 send.textContent='…'
 try{
 const header={text}
 let body=file||new Blob()
 if(file){
 header.file=file.name
 header.type=file.type
 if(window.CompressionStream){
 const zip=await new Response(file.stream().pipeThrough(new CompressionStream('gzip'))).blob()
 if(zip.size<file.size){header.zip=true;body=zip}
 }
 }
 const packet=await new Blob([JSON.stringify(header)+'\n',body]).arrayBuffer()
 await api('send?name='+chat.name,await chat.cipher.seal(packet))
 if(current===chat){
 if($('msg').value.trim()===text)$('msg').value=''
 $('file').value='';$('selected').hidden=true
 $('tray').hidden=true
 await refresh(chat)
 $('feed').scrollTop=$('feed').scrollHeight
 }
 }finally{chat.sending=false;send.disabled=false;send.textContent='Send'}
}

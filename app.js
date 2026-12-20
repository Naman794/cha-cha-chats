import {generate,publicKey,channel,pack,restore} from './crypto.js'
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
 const r=await fetch('/'+path,{method:'POST',credentials:'same-origin',body:data instanceof Blob?data:JSON.stringify(data)})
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
 const req=value?(value.linked?os.put(value,id):os.add(value,id)):os.get(id)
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
const paths={
 back:'M20 12H4m7-7-7 7 7 7',
 verify:'M12 2 3.5 5.5V11Q4 18 12 22Q20 18 20.5 11V5.5ZM8 12l3 3 5-6',
 attach:'M20 11 11 20a6 6 0 0 1-8-9l8-8a4.3 4.3 0 0 1 6 6l-8 8a2 2 0 0 1-3-3l8-8',
 emoji:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M8 14q4 5 8 0M9 9v.5m6-.5v.5',
 send:'M3 3 22 12 3 21l3-9Zm3 9h15',
 lock:'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3m-4 5v2',
 logout:'M10 3H4v18h6m-1-9h12m-5-5 5 5-5 5',
 inviteBtn:'M14 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 21v-2a7 5 0 0 1 14 0v2m3-13v6m-3-3h6',
 check:'M4 12l5 5L20 6',clock:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 6v6l4 2',
 decline:'M6 6l12 12M18 6 6 18'
}
function icon(name){
 const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
 svg.setAttribute('viewBox','0 0 24 24')
 svg.setAttribute('aria-hidden','true')
 const path=document.createElementNS(svg.namespaceURI,'path')
 path.setAttribute('d',paths[name])
 svg.append(path)
 return svg
}
for(const [id,label] of Object.entries({back:'Back to chats',verify:'Verify keys',attach:'Attach file (16 MiB max)',emoji:'Emoji',send:'Send',logout:'Sign out',inviteBtn:'Invite',lock:'Lock'})){
 const b=$(id)
 b.title=label
 b.setAttribute('aria-label',label)
 b.replaceChildren(icon(id))
 if(['logout','lock','inviteBtn','verify'].includes(id))node('span',label,b)
}
$('privacy').prepend(icon('lock'))
$('attach').onclick=()=>$('file').click()
let listVersion=0,counts=new Map()
const compact=n=>n>99?'99+':String(n)
function atBottom(){
 const feed=$('feed')
 return feed.scrollHeight-feed.scrollTop-feed.clientHeight<24
}
function visibleChat(){
 return current&&!document.hidden&&document.hasFocus()&&!$('dialog').open&&!$('pairing').open&&!document.body.hidden
}
function updateIndicators(){
 let total=0
 for(const n of counts.values())total+=n
 document.title=(total?'('+total+') ':'')+'Cove · Private chat'
 const here=counts.get(current?.name)||0
 const other=total-here
 $('backCount').hidden=!other
 $('backCount').textContent=compact(other)
 $('back').setAttribute('aria-label',other?'Back to chats, '+other+' unread':'Back to chats')
 $('jump').hidden=!here||atBottom()
 $('jump').textContent=here+' new message'+(here===1?'':'s')+' ↓'
}
node('span','',$('back')).id='backCount'
const jump=button($('thread'),'',()=>{
 $('feed').scrollTop=$('feed').scrollHeight
 markSeen()
})
jump.id='jump'
jump.hidden=true
async function markSeen(){
 const chat=current
 if(!visibleChat()||!atBottom()||!chat.incoming||chat.marking||chat.incoming<=chat.seen)return
 const id=chat.incoming
 chat.marking=true
 try{
  await api('seen',{name:chat.name,id})
  chat.seen=id
  await list()
 }finally{chat.marking=false}
}
$('feed').onscroll=()=>{updateIndicators();markSeen()}
$('dialog').onclose=()=>markSeen()
const max=16*1024*1024
let accepted=[],pairTimer
const histories=new Map(),packets=new Map()
function packet(name,m){
 const key=name+':'+m.id
 if(packets.has(key))return packets.get(key).request
 const request=api('get',{name,id:m.id},true)
 if(m.bytes<=32768){
  if(packets.size>=256)packets.delete(packets.keys().next().value)
  packets.set(key,{request,until:m.t+259200000})
  request.catch(()=>packets.delete(key))
 }
 return request
}
function sync(name){
 let h=histories.get(name)
 if(!h){h={rows:[],after:0};histories.set(name,h)}
 if(h.loading)return h.loading
 h.loading=(async()=>{
  const page=await api('timeline',{name,after:h.after})
  h.rows.push(...page)
  if(page.length)h.after=page.at(-1).id
  return h
 })().finally(()=>h.loading=null)
 return h.loading
}
let warming=false
async function warm(){
 if(warming)return
 warming=true
 try{
  const now=Date.now()
  for(const [key,item] of packets)if(item.until<=now)packets.delete(key)
  const queue=[]
  for(const p of accepted){
   const h=histories.get(p.name)
   if(h)h.rows=h.rows.filter(m=>m.t+259200000>now)
   if(current?.name!==p.name&&(!h||h.after<p.latest))queue.push(p.name)
  }
  async function worker(){
   while(queue.length){
    const name=queue.shift()
    const h=await sync(name)
    for(const m of h.rows.slice(-12)){
     if(m.bytes<=32768&&!packets.has(name+':'+m.id))await packet(name,m).catch(()=>{})
    }
   }
  }
  await Promise.allSettled([worker(),worker(),worker()])
 }finally{warming=false}
}
$('linkDevice').onclick=async()=>{
 if(keys.linked){location.reload();return}
 const peers=[]
 for(const p of accepted){
  const known=await store(status.u+':'+p.name)
  if(known&&known!==p.pub)throw Error('Contact key changed. Linking blocked.')
  peers.push(p.pub)
 }
 if(!peers.length)return notify('Accept a chat first.')
 const {code,id,box}=await pack(keys,peers)
 await api('link',{id,box})
 const canvas=$('pairQR')
 canvas.hidden=true
 $('pairCode').hidden=true
 $('pairCode').textContent=code.match(/.{4}/g).join('-')
 $('copyPair').textContent='Copy code'
 $('copyPair').onclick=async()=>{
  try{
   await navigator.clipboard.writeText($('pairCode').textContent)
   $('copyPair').textContent='Copied'
  }catch{$('pairCode').hidden=false}
 }
 try{
  const {matrix}=await import('./qr.js')
  const cells=matrix(location.origin+'/#link='+code)
  const scale=8
  canvas.width=canvas.height=(cells.length+8)*scale
  const ctx=canvas.getContext('2d')
  ctx.fillStyle='#fff'
  ctx.fillRect(0,0,canvas.width,canvas.height)
  ctx.fillStyle='#000'
  cells.forEach((row,y)=>row.forEach((dark,x)=>{
   if(dark)ctx.fillRect((x+4)*scale,(y+4)*scale,scale,scale)
  }))
  canvas.hidden=false
 }catch{$('pairCode').hidden=false}
 $('pairing').showModal()
 clearTimeout(pairTimer)
 pairTimer=setTimeout(()=>$('pairing').close(),300000)
}
$('pairing').onclose=()=>{
 clearTimeout(pairTimer)
 $('pairQR').width=0
 $('pairCode').textContent=''
 $('copyPair').onclick=null
}
// Retain the fragment only across the same tab's Google redirect.
const scanned=window.location?.hash.match(/^#link=([a-f0-9]{32})$/)
if(scanned){
 history.replaceState(null,'','/')
 sessionStorage.setItem('pair',scanned[1]+':'+Date.now())
}
function takeScan(){
 const [code,at]=(window.sessionStorage?.getItem('pair')||'').split(':')
 window.sessionStorage?.removeItem('pair')
 return Date.now()-Number(at)<300000?code:''
}
const status=await api('status').catch(()=>{node('p','Connection unavailable.',document.querySelector('.panel'));button(document.querySelector('.panel'),'Retry',()=>location.reload());return null})
$('logout').onclick=async()=>{await api('logout');location.replace('/')}
if(status?.login)$('welcome').hidden=false
else if(status){
 const pin=$('pin'),form=$('auth')
 $('title').textContent=status.setup?'Your profile':'Welcome back'
 $('profile').hidden=!status.setup
 $('handle').required=status.setup
 keys=await store(status.u)
 const scan=takeScan()
 if(!keys&&status.setup){
 keys=await generate()
 await store(status.u,keys)
 }
 let checking=false
 async function unlock(){
  if(checking||pin.value.length!==4)return
  if(!form.reportValidity()){pin.value='';return}
  if(!keys&&!$('deviceCode').value)return notify('Enter your device code first.')
  checking=true
  pin.readOnly=true
  pin.setAttribute('aria-busy','true')
  try{
   const data={pin:pin.value}
   if(status.setup)Object.assign(data,{name:$('handle').value,pub:await publicKey(keys),pic:await portrait($('photo').files[0])})
   await api('pin',data)
   if(!keys||$('deviceCode').value){
    const profile=await api('list')
    const linked=await restore($('deviceCode').value,id=>api('claim',{id}),profile.pub)
    await store(status.u,linked)
    keys=linked
    $('deviceCode').value=''
   }
   pin.value=''
   await start()
  }catch(e){
   pin.value=''
   if(scan&&!e.message.startsWith('Incorrect PIN')){
    $('scanHint').hidden=true
    $('deviceCode').value=''
    $('linkLabel').hidden=false
   }
   pin.setAttribute('aria-invalid','true')
   $('pinError').textContent=e.message.startsWith('Incorrect PIN')?'Incorrect passcode. Try again.':e.message
   if(!matchMedia('(prefers-reduced-motion: reduce)').matches)
    pin.animate([0,-8,7,-5,4,0].map(x=>({transform:'translateX('+x+'px)'})),300)
  }finally{
   checking=false
   pin.readOnly=false
   pin.removeAttribute('aria-busy')
   if(!$('gate').hidden)pin.focus()
  }
 }
 pin.oninput=()=>{
  pin.value=pin.value.replace(/\D/g,'').slice(0,4)
  pin.removeAttribute('aria-invalid')
  $('pinError').textContent=''
  unlock()
 }
 form.onsubmit=e=>{e.preventDefault();unlock()}
 if(!keys||keys.linked||status.locked||status.setup){
  form.hidden=false
  if(!keys||keys.linked){
   if(scan){
    $('deviceCode').value=scan
    $('scanHint').hidden=false
    pin.focus()
   }else{
   $('linkLabel').hidden=false
   if(keys)$('linkLabel').querySelector('small').textContent='Leave blank unless adding new chats.'
   else $('deviceCode').focus()
   }
  }
  else if(!status.setup)pin.focus()
 }else await start()
}
function avatar(parent,p){
 if(!p.pic){node('span',p.name[0].toUpperCase(),parent).className='avatar';return}
 if(p.pic){const img=node('img','',parent);img.className='avatar';img.src=p.pic}
}
async function list(){
 const version=++listVersion
 const info=await api('list')
 const own=await publicKey(keys)
 if(version!==listVersion)return
 if(info.pub!==own)throw Error('Device key mismatch')
 user=info.name
 accepted=info.contacts.filter(p=>p.ok)
 warm()
 $('linkDevice').textContent=keys.linked?'Update linked chats':'Link device'
 const cache=JSON.stringify(info)
 if(cache===listing)return
 const previous=counts
 counts=new Map(info.contacts.map(p=>[p.name,p.unread||0]))
 if(listing&&document.hasFocus()&&!document.hidden){
  const fresh=info.contacts.find(p=>p.unread>(previous.get(p.name)||0)&&p.name!==current?.name)
  if(fresh)notify('New message from @'+fresh.name)
 }
 updateIndicators()
 info.contacts.sort((a,b)=>Number(!!b.unread)-Number(!!a.unread))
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
 if(p.ok){
  const chatButton=button(row,'',()=>openChat(p))
  chatButton.className='contact'
  node('strong','@'+p.name,chatButton)
  if(p.unread){
   node('span',compact(p.unread),chatButton).className='count'
   chatButton.setAttribute('aria-label','@'+p.name+', '+p.unread+' unread')
  }
 }
 else{
 node('strong','@'+p.name,row)
 if(p.outgoing)node('small','SENT',row)
 else for(const action of ['Accept','Decline'])button(row,action,async()=>{
 await api(action.toLowerCase(),{name:p.name});await list()
 }).prepend(icon(action==='Accept'?'check':'decline'))
 }
 }
}
async function start(){
 await list()
 last=touch=Date.now()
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
 addEventListener('focus',()=>{markSeen();list()})
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){markSeen();list()}})
 async function poll(){
 try{
 if(Date.now()-last>=300000)return $('lock').click()
 if(last>touch&&Date.now()-touch>30000){await api('touch');touch=Date.now()}
 await Promise.all([list(),current&&refresh(current)])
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
 current={name:p.name,cipher,after:0,seen:0,incoming:0,queue:Promise.resolve(),pending:0,sent:new Map()}
 $('home').className='active'
 updateIndicators()
 $('empty').hidden=true
 $('thread').hidden=false
 $('who').replaceChildren()
 avatar($('who'),p)
 node('strong','@'+p.name,$('who'))
 $('verify').onclick=()=>{$('code').textContent=cipher.fingerprint;$('dialog').showModal()}
 await refresh(current)
}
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
 const buf=await packet(chat.name,m)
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
 const cached=histories.get(chat.name)
 const h=cached?.after>chat.after?cached:await sync(chat.name)
 const rows=h.rows.filter(m=>m.id>chat.after&&m.t+259200000>Date.now())
 const feed=$('feed')
 for(const m of rows){
 if(current!==chat)return
 if(m.mine&&chat.pending)await chat.queue
 if(current!==chat)return
 const bottom=atBottom()
 const firstLocal=feed.querySelector('article:not([data-id])')
 const sent=chat.sent.get(m.id)
 const el=sent||document.createElement('article')
 el.dataset.id=m.id
 feed.insertBefore(el,firstLocal)
 if(sent){
  chat.sent.delete(m.id)
  chat.after=m.id
  continue
 }
 el.dataset.until=m.t+259200000
 if(m.mine)el.className='mine'
 const load=async()=>{
 el.hidden=!el.childElementCount
 el.setAttribute('aria-busy','true')
 if(el.firstElementChild)el.firstElementChild.disabled=true
 try{await display(chat,m,el)}catch{el.replaceChildren();button(el,'Unable to open · Retry',load)}
 finally{el.hidden=false;el.removeAttribute('aria-busy')}
 }
 if(m.bytes>256000)button(el,'View file · '+(m.bytes/1048576).toFixed(1)+' MiB',load).prepend(icon('attach'))
 else await load()
 chat.after=m.id
 if(current!==chat)return
 if(!m.mine)chat.incoming=m.id
 if(bottom)feed.scrollTop=feed.scrollHeight
 }
 if(current===chat){updateIndicators();await markSeen()}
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
$('compose').onsubmit=e=>{
 e.preventDefault()
 const chat=current,text=$('msg').value.trim(),file=$('file').files[0]
 if(!chat||(!text&&!file))return
 if(file?.size>max){$('selected').click();return notify('Choose a file up to 16 MiB')}
 if(chat.pending>=8)return notify('Wait for the current messages to send.')
 $('msg').value=''
 $('selected').click()
 $('tray').hidden=true
 $('msg').focus()
 const el=node('article','',$('feed'))
 el.className='mine'
 el.dataset.until=Date.now()+259200000
 if(text)node('div',text,el)
 if(file){
  const a=node('a',file.name,el)
  a.download=file.name
  a.href=el.url=URL.createObjectURL(file)
 }
 const state=node('time','',el)
 function enqueue(){
  state.replaceChildren(icon('clock'))
  state.title='Sending'
  $('feed').append(el)
  $('feed').scrollTop=$('feed').scrollHeight
  chat.pending++
  chat.queue=chat.queue.then(async()=>{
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
    const receipt=await api('send?name='+chat.name,await chat.cipher.seal(packet))
    if(chat!==current)return
    el.dataset.until=receipt.t+259200000
    chat.sent.set(receipt.id,el)
    state.textContent=new Date(receipt.t).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})
    state.append(icon('check'))
    state.title='Sent'
   }catch(e){
    if(chat!==current)return notify('Send failed in @'+chat.name)
    state.replaceChildren()
    state.title=e.message
    button(state,'Send failed · Retry',enqueue)
   }finally{chat.pending--}
  })
 }
 enqueue()
}

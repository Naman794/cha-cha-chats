// No offline cache: decrypted content and API responses must never be persisted here.
self.addEventListener('install',event=>event.waitUntil(self.skipWaiting()))
self.addEventListener('activate',event=>event.waitUntil(self.clients.claim()))
self.addEventListener('push',event=>event.waitUntil((async()=>{
 await self.registration.showNotification('Cove',{body:'You have a new message.',icon:'/icon-192.png',tag:'cove-message',data:{url:'/'}})
})()))
self.addEventListener('notificationclick',event=>{event.notification.close();event.waitUntil((async()=>{
 const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true})
 const existing=windows.find(client=>new URL(client.url).origin===self.location.origin)
 if(existing)return existing.focus()
 return self.clients.openWindow('/')
})())})

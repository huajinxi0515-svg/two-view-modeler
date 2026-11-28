import {defineConfig} from 'vite';
import {createHash} from 'node:crypto';

const offline={
  name:'local-offline-assets',
  apply:'build',
  enforce:'post',
  generateBundle(_options,bundle){
    const files=Object.keys(bundle).sort();
    const version=createHash('sha256').update(files.join('\n')).digest('hex').slice(0,16);
    const source=`
const prefix = 'two-view-assets:' + self.registration.scope + ':';
const key = prefix + ${JSON.stringify(version)};
const files = ${JSON.stringify(files.map(file=>'./'+file))};
self.addEventListener('install',event=>{
  event.waitUntil(caches.open(key).then(cache=>cache.addAll(files)).then(()=>self.skipWaiting()));
});
self.addEventListener('activate',event=>{
  event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(name=>name.startsWith(prefix)&&name!==key).map(name=>caches.delete(name)))).then(()=>self.clients.claim()));
});
self.addEventListener('fetch',event=>{
  const request=event.request;
  if(request.method!=='GET'||!request.url.startsWith(self.registration.scope))return;
  if(request.mode==='navigate'){
    event.respondWith(fetch(request,{cache:"no-store"}).catch(()=>caches.open(key).then(cache=>cache.match('./index.html'))));
    return;
  }
  event.respondWith(caches.open(key).then(cache=>cache.match(request).then(response=>response||fetch(request))));
});
`;
    this.emitFile({type:'asset',fileName:'offline.js',source});
  }
};
export default defineConfig({base:'./',plugins:[offline]});

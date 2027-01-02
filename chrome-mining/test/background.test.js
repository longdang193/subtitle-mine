const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.join(__dirname,'..');
const payload={type:'mine',sentence:'Eine gute Frage.',expression:'gute',start:5,end:9};
const origin='https://www.youtube.com';
const sender={id:'fixture',frameId:0,origin,url:origin+'/',tab:{id:42},documentLifecycle:'active'};
function harness(nativeStatus='ok',translation={mode:'off'}){
  const calls=[];let listener;
  const sandbox=vm.createContext({URL,Intl,chrome:{storage:{local:{get:async()=>({subtitleMineTranslation:translation})}},runtime:{
    id:'fixture',onMessage:{addListener:fn=>listener=fn},
    sendNativeMessage:(name,message)=>{
      calls.push({name,message});
      return nativeStatus==='fail'?Promise.reject(new Error('missing')):Promise.resolve({status:nativeStatus,...(message.type==='smart_merge_context'?{fingerprint:'a'.repeat(32)}:{})});
    }
  }}});
  sandbox.importScripts=(...files)=>files.forEach(file=>vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),sandbox));
  vm.runInContext(fs.readFileSync(path.join(root,'background.js'),'utf8'),sandbox);
  return {calls,send:(m,s=sender)=>new Promise(resolve=>listener(m,s,v=>resolve(v.status)))};
}
const envelope=(v='fixture1')=>({watchUrl:origin+'/watch?v='+v,payload});
test('home -> watch and watch -> watch accept original document URL and preserve exact native protocol',async()=>{
  const h=harness();
  assert.equal(await h.send(envelope()),'ok');
  assert.equal(await h.send(envelope('fixture2'),{...sender,url:origin+'/watch?v=fixture1'}),'ok');
  assert.deepEqual(h.calls,[1,2].map(()=>({name:'io.vocabularycapture.subtitle_mine',message:payload})));
});
test('reject other origin, subframe, missing tab, extension ID and inactive document',async()=>{
  const h=harness();
  for(const s of [{...sender,id:'other'},{...sender,frameId:1},{...sender,origin:'https://example.com'},
    {...sender,url:'https://example.com/'},{...sender,tab:undefined},{...sender,documentLifecycle:'cached'}])
    assert.equal(await h.send(envelope(),s),'invalid_context');
  assert.equal(h.calls.length,0);
});
test('reject non-watch or malformed envelope, without forwarding extra fields',async()=>{
  const h=harness();
  for(const url of [origin+'/',origin+'/watch',origin+'/watch?v=',origin+'/watch?v=abc%20def','https://example.com/watch?v=x','http://www.youtube.com/watch?v=x','https://foo@www.youtube.com/watch?v=x'])
    assert.equal(await h.send({...envelope(),watchUrl:url}),'invalid_context');
  for(const message of [{...envelope(),extra:true},{...envelope(),payload:{...payload,extra:true}},{...envelope(),payload:{...payload,end:8}}])
    assert.equal(await h.send(message),'invalid');
  assert.equal(h.calls.length,0);
});
test('native status is propagated and unavailable bridge is explicit',async()=>{
  assert.equal(await harness('busy').send(envelope()),'busy');
  assert.equal(await harness('fail').send(envelope()),'bridge_missing');
});

test('supported sites accept same-origin SPA watch contexts, never cross-origin or home-only',async()=>{
  const h=harness();
  for(const [origin,path] of [['https://www.netflix.com','/watch/123456'],['https://www.disneyplus.com','/de-de/play/abc-123'],['https://www.disneyplus.com','/video/abc-123'],['https://www.tagesschau.de','/multimedia/index.html']]){
    const s={...sender,origin,url:origin+'/'};
    assert.equal(await h.send({watchUrl:origin+path,payload},s),'ok');
    assert.equal(await h.send(envelope(),s),'invalid_context');
  }
  for(const [origin,path] of [['https://www.netflix.com','/browse'],['https://www.disneyplus.com','/home'],['https://www.netflix.com','/watch/123/extra'],['https://evil.netflix.com','/watch/123']])
    assert.equal(await h.send({watchUrl:origin+path,payload},{...sender,origin,url:origin+'/'}),'invalid_context');
  assert.equal(h.calls.length,4);
  assert.ok(h.calls.every(x=>JSON.stringify(x.message)===JSON.stringify(payload)));
});

test('online payloads require explicit matching stored setting, exact envelope and bounded batch',async()=>{
  const online={type:'translate',source:'de',target:'en',texts:['Eine Frage.','Eine Antwort.']};
  const m={watchUrl:origin+'/watch?v=fixture1',payload:online};
  const disabled=harness();assert.equal(await disabled.send(m),'disabled');assert.equal(disabled.calls.length,0);
  const h=harness('ok',{mode:'online',target:'en'});
  assert.equal(await h.send(m),'ok');
  assert.deepEqual(h.calls,[{name:'io.vocabularycapture.subtitle_mine',message:online}]);
  for(const payload of [{...online,source:'untrusted'},{...online,source:'en'},{...online,texts:[]},
    {...online,texts:Array(33).fill('a')},{...online,texts:['x'.repeat(2001)]},
    {...online,texts:Array(4).fill('x'.repeat(2000))},{...online,apiKey:'not allowed'}])
    assert.equal(await h.send({...m,payload}),'invalid');
  assert.equal(await h.send({...m,payload:{...online,target:'vi'}}),'disabled');
  assert.equal(await h.send(m,{...sender,frameId:2}),'invalid_context');
  assert.equal(h.calls.length,1);
});


test('smart merge requires a current video-scoped native fingerprint session and rejects stale or ended consent',async()=>{
 const h=harness(),token='smart-merge-test',watchUrl=origin+'/watch?v=fixture1',fingerprint='a'.repeat(32);
 const context={watchUrl,smartMergeSession:token,payload:{type:'smart_merge_context'}};
 const batch={watchUrl,smartMergeSession:token,payload:{type:'smart_merge',fingerprint,language:'de',context:'',items:[{id:0,primary:'Hallo.',support:'Hallo!'}]}};
 assert.equal(await h.send(batch),'invalid_context');assert.equal(h.calls.length,0);
 assert.equal(await h.send(context),'ok');assert.equal(await h.send({...batch,smartMergeSession:'wrong-session'}),'invalid_context');assert.equal(await h.send({...batch,watchUrl:origin+'/watch?v=fixture2'}),'invalid_context');
 assert.equal(await h.send({...batch,payload:{...batch.payload,fingerprint:'b'.repeat(32)}}),'invalid_context');assert.equal(await h.send(batch),'ok');assert.equal(h.calls.length,2);
 assert.equal(await h.send({...context,payload:{type:'smart_merge_end'}}),'ok');assert.equal(await h.send(batch),'invalid_context');assert.equal(h.calls.length,2);
 assert.equal(await h.send(context,{...sender,tab:{id:42,url:origin+'/watch?v=other'}}),'invalid_context');
});


test('durable cache reads require a fresh exact native receipt; local operations never reach the provider',async()=>{
 const h=harness(),token='cached-smart-merge',watchUrl=origin+'/watch?v=fixture1',fingerprint='a'.repeat(32),key='1'.repeat(64);
 const request={watchUrl,smartMergeSession:token,payload:{type:'smart_merge_cache_get',key,fingerprint,lang:'de'}};
 assert.equal(await h.send(request),'invalid_context');assert.equal(h.calls.length,0);
 assert.equal(await h.send({...request,payload:{type:'smart_merge_context'}}),'ok');assert.equal(h.calls.length,1);
 assert.equal(await h.send({...request,payload:{...request.payload,fingerprint:'b'.repeat(32)}}),'invalid_context');
 assert.equal(await h.send(request),'miss');assert.equal(h.calls.length,1);
 assert.equal(await h.send({...request,payload:{type:'smart_merge_cache_get',key:'not-a-digest',fingerprint,lang:'de'}}),'invalid');assert.equal(h.calls.length,1);
});

test('capability probe is exact, contains no caption text, and requires online opt-in',async()=>{
  const m={watchUrl:origin+'/watch?v=fixture1',payload:{type:'translation_capabilities'}};
  const disabled=harness();assert.equal(await disabled.send(m),'disabled');assert.equal(disabled.calls.length,0);
  const h=harness('ok',{mode:'online',target:'en'});
  assert.equal(await h.send(m),'ok');
  assert.deepEqual(h.calls[0].message,m.payload);
  assert.equal(await h.send({...m,payload:{...m.payload,texts:['x']}}),'invalid');
  assert.equal(await h.send({...m,payload:{type:'translate',source:'de',target:'en',texts:Array(32).fill('x')}}),'ok');
  assert.equal(h.calls.length,2);
});

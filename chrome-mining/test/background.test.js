const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const root=path.join(__dirname,'..');
const payload={type:'mine',sentence:'Eine gute Frage.',expression:'gute',start:5,end:9};
const origin='https://www.youtube.com';
const sender={id:'fixture',frameId:0,origin,url:origin+'/',tab:{id:42},documentLifecycle:'active'};
function harness(nativeStatus='ok'){
  const calls=[];let listener;
  const sandbox=vm.createContext({URL,Intl,chrome:{runtime:{
    id:'fixture',onMessage:{addListener:fn=>listener=fn},
    sendNativeMessage:(name,message)=>{
      calls.push({name,message});
      return nativeStatus==='fail'?Promise.reject(new Error('missing')):Promise.resolve({status:nativeStatus});
    }
  }}});
  sandbox.importScripts=file=>vm.runInContext(fs.readFileSync(path.join(root,file),'utf8'),sandbox);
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

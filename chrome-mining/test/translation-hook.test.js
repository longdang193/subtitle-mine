const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const hook=fs.readFileSync(path.join(__dirname,'../../browser-extension/page/hook.js'),'utf8');
test('translated track request reuses the actual player URL, never substitutes original or requests arbitrary URL',async()=>{
  const calls=[],messages=[],listeners={};
  const location=new URL('https://www.youtube.com/watch?v=fixture1');
  const box=vm.createContext({URL,Request,Response,TextDecoder,AbortController,location,
    XMLHttpRequest:class {open(){}},
    fetch:async(input,opts)=>{calls.push({url:String(input),opts});const body=JSON.stringify({events:[{tStartMs:0,dDurationMs:1000,segs:[{utf8:new URL(input).searchParams.has('tlang')?'Hello.':'Hallo.'}]}]});const response={ok:true,text:async()=>body,clone:()=>response};return response},
    postMessage:d=>messages.push(d),addEventListener:(name,fn)=>listeners[name]=fn});
  box.window=box;vm.runInContext(hook,box);
  const spin=async fn=>{for(let i=0;i<100&&!fn();i++)await new Promise(r=>setTimeout(r,5));assert.ok(fn())};
  const original='https://www.youtube.com/api/timedtext?v=fixture1&lang=de&fmt=json3&token=fixture-only';
  box.fixtureUrl=original;const reply=await vm.runInContext('window.fetch(fixtureUrl)',box);
  assert.match(await reply.text(),/Hallo/);
  await spin(()=>messages.some(x=>x.dualsub==='track'));
  const track=messages.find(x=>x.dualsub==='track');
  const request={dualsub:'subtitle-mine-translation-request',videoId:'fixture1',trackKey:track.trackKey,target:'en'};
  box.listener=listeners.message;
  const event=d=>{box.fixtureData=d;vm.runInContext('listener({source:window,origin:location.origin,data:fixtureData})',box)};
  event({...request,videoId:'wrong'});event({...request,trackKey:'wrong'});
  assert.equal(calls.length,1);
  event({...request,url:'https://example.com/evil'});event(request);
  await spin(()=>messages.some(x=>x.dualsub==='translated-track'));
  assert.equal(calls.length,2);
  const translated=new URL(calls[1].url);
  assert.equal(translated.origin,'https://www.youtube.com');assert.equal(translated.searchParams.get('token'),'fixture-only');assert.equal(translated.searchParams.get('tlang'),'en');
  assert.equal(calls[1].opts.redirect,'error');
  assert.equal(messages.filter(x=>x.dualsub==='track').length,1);
  event(request);assert.equal(calls.length,2);
  location.search='?v=fixture2';event(request);assert.equal(calls.length,2);
});

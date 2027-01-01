const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const hook=fs.readFileSync(path.join(__dirname,'../../browser-extension/page/hook.js'),'utf8');
test('translated track request reuses the actual player URL, never substitutes original or requests arbitrary URL',async()=>{
  const calls=[],messages=[],listeners={};
  const location=new URL('https://www.youtube.com/watch?v=fixture1');
  const box=vm.createContext({URL,Request,Response,TextDecoder,AbortController,setTimeout,clearTimeout,location,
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
function scenario(fetcher){
  const calls=[],messages=[],listeners={};
  const location=new URL('https://www.youtube.com/watch?v=fixture1');
  const box=vm.createContext({URL,Request,Response,TextDecoder,AbortController,setTimeout,clearTimeout,location,
    XMLHttpRequest:class {open(){}},
    fetch:(input,opts)=>{const url=new URL(input);calls.push(url);return fetcher(url,opts)},
    postMessage:d=>messages.push(d),addEventListener:(name,fn)=>listeners[name]=fn});
  box.window=box;vm.runInContext(hook,box);box.listener=listeners.message;
  const url=lang=>'https://www.youtube.com/api/timedtext?v=fixture1&lang='+lang+'&fmt=json3';
  const fetch=lang=>{box.fixtureUrl=url(lang);return vm.runInContext('window.fetch(fixtureUrl)',box)};
  const event=(trackKey,target,kind='subtitle-mine-translation-request')=>{box.fixtureData={dualsub:kind,videoId:'fixture1',trackKey,target};vm.runInContext('listener({source:window,origin:location.origin,data:fixtureData})',box)};
  return {calls,messages,fetch,event,box};
}
const caption=text=>JSON.stringify({events:[{tStartMs:0,dDurationMs:1000,segs:[{utf8:text}]}]});
const response=(body,ok=true)=>{const r={ok,text:async()=>body,clone:()=>r};return r};
const tick=()=>new Promise(r=>setImmediate(r));
test('evicted successful translation can be fetched again; failed targets do not retry during playback',async()=>{
  const s=scenario(async u=>response(caption(u.searchParams.get('tlang')||'Hallo'),u.searchParams.get('tlang')!=='vi'));
  await s.fetch('de');await tick();
  const key=s.messages.find(m=>m.dualsub==='track').trackKey;
  for(const lang of ['en','fr','it','en']){s.event(key,lang);await tick()}
  assert.deepEqual(s.calls.map(u=>u.searchParams.get('tlang')),[null,'en','fr','it','en']);
  assert.deepEqual(s.messages.filter(m=>m.dualsub==='translated-track').map(m=>m.target),['en','fr','it','en']);
  s.event(key,'en');await tick();assert.equal(s.calls.length,5);
  s.event(key,'vi');await tick();s.event(key,'vi');await tick();assert.equal(s.calls.length,6);
  assert.equal(s.messages.filter(m=>m.dualsub==='translation-unavailable').length,2);
});
test('failed or malformed later original requests preserve the successful fallback',async()=>{
  for(const bad of [response('',false),response('not JSON'),response('{"events":[]}'),response('{"events":[null,{"tStartMs":0,"dDurationMs":1000,"segs":[{"utf8":"Bad track"}]}]}')]){
    const pending=new Map(),s=scenario(u=>new Promise(resolve=>pending.set(u.searchParams.get('lang'),resolve)));
    const de=s.fetch('de'),en=s.fetch('en');
    pending.get('de')(response(caption('Hallo')));await de;await tick();
    pending.get('en')(bad);await en;await tick();
    const tracks=s.messages.filter(m=>m.dualsub==='track');
    assert.equal(tracks.length,1);assert.equal(tracks[0].lang,'de');
  }
});
test('only latest successful original request supersedes earlier usable results',async()=>{
  const pending=new Map(),s=scenario(u=>new Promise(resolve=>pending.set(u.searchParams.get('lang'),resolve)));
  const de=s.fetch('de'),en=s.fetch('en');
  pending.get('en')(response(caption('Hello')));await en;await tick();
  pending.get('de')(response(caption('Hallo')));await de;await tick();
  const tracks=s.messages.filter(m=>m.dualsub==='track');
  assert.equal(tracks.length,1);assert.equal(tracks[0].lang,'en');
});
test('rapid target changes queue only latest; superseded admission is retryable',async()=>{
  const pending=new Map(),s=scenario(u=>{
    const target=u.searchParams.get('tlang');
    if(!target)return Promise.resolve(response(caption('Hallo')));
    return new Promise(resolve=>pending.set(target,resolve));
  });
  await s.fetch('de');await tick();
  const key=s.messages.find(m=>m.dualsub==='track').trackKey;
  for(const lang of ['en','fr','it','vi'])s.event(key,lang);
  assert.deepEqual(s.calls.map(u=>u.searchParams.get('tlang')),[null,'en','fr']);
  assert.ok(s.messages.some(m=>m.dualsub==='translation-deferred'&&m.target==='it'));
  assert.ok(!s.messages.some(m=>m.dualsub==='translation-unavailable'));
  pending.get('en')(response(caption('Hello')));await tick();
  assert.ok(pending.has('vi'));
  pending.get('fr')(response(caption('Bonjour')));await tick();
  s.event(key,'it');assert.ok(pending.has('it'));
  pending.get('vi')(response(caption('Xin chào')));pending.get('it')(response(caption('Ciao')));await tick();
  assert.ok(s.messages.some(m=>m.dualsub==='translated-track'&&m.target==='it'));
});
test('turning translation off cancels an unstarted queued target',async()=>{
  const pending=new Map(),s=scenario(u=>{
    const target=u.searchParams.get('tlang');
    if(!target)return Promise.resolve(response(caption('Hallo')));
    return new Promise(resolve=>pending.set(target,resolve));
  });
  await s.fetch('de');await tick();
  const key=s.messages.find(m=>m.dualsub==='track').trackKey;
  for(const lang of ['en','fr','it'])s.event(key,lang);
  s.event(key,'it','subtitle-mine-translation-cancel');
  pending.get('en')(response(caption('Hello')));pending.get('fr')(response(caption('Bonjour')));await tick();
  assert.deepEqual(s.calls.map(u=>u.searchParams.get('tlang')),[null,'en','fr']);
  assert.ok(s.messages.some(m=>m.dualsub==='translation-deferred'&&m.target==='it'));
});


test('original caption provenance belongs to dispatch and response, not merely current audio',async()=>{
 let resolve;const s=scenario(()=>new Promise(r=>resolve=r));let audio='A';s.box.SubtitleMineCaptionProvenance=()=>({audioKey:'de.'+audio,trackKey:'manual'});
 const old=s.fetch('de');audio='B';resolve(response(caption('Old A')));await old;await tick();const stale=s.messages.filter(m=>m.dualsub==='track').at(-1);assert.equal(stale.audioProof,null);
 const fresh=s.fetch('de');resolve(response(caption('Fresh B')));await fresh;await tick();const observed=s.messages.filter(m=>m.dualsub==='track').at(-1);assert.equal(observed.audioProof.audioKey,'de.B');assert.equal(observed.audioProof.trackKey,'manual');assert.notEqual(observed.trackKey,stale.trackKey);
});


test('XHR provenance agrees at open, dispatch and response; changed audio cannot bless an old URL',()=>{
 let audio='A';const messages=[];class XHR{open(){}send(){}addEventListener(_,fn){this.load=fn}finish(text){this.status=200;this.responseType='text';this.responseText=caption(text);this.load()}}
 const box=vm.createContext({URL,Request,Response,TextDecoder,AbortController,setTimeout,clearTimeout,location:new URL('https://www.youtube.com/watch?v=fixture1'),XMLHttpRequest:XHR,fetch:async()=>response(''),postMessage:d=>messages.push(d),addEventListener(){},SubtitleMineCaptionProvenance:()=>({audioKey:'de.'+audio,trackKey:'manual'})});box.window=box;vm.runInContext(hook,box);
 const xhr=new XHR(),url='https://www.youtube.com/api/timedtext?v=fixture1&lang=de&fmt=json3';xhr.open('GET',url);audio='B';xhr.send();audio='A';xhr.finish('B response');assert.equal(messages.at(-1).audioProof,null);
 xhr.open('GET',url);audio='B';xhr.send();xhr.finish('old request dispatched under B');assert.equal(messages.at(-1).audioProof,null);
 xhr.open('GET',url);xhr.send();xhr.finish('B response verified');assert.equal(messages.at(-1).audioProof.audioKey,'de.B');
});


test('actual caption hook and catalog reject an A request dispatched under active B',async()=>{
 const source=fs.readFileSync(path.join(__dirname,'../page/smart-merge.js'),'utf8'),origin='https://www.youtube.com',location=new URL(origin+'/watch?v=fixture1'),address=origin+'/api/timedtext?v=fixture1&lang=de&stream=';
 let stream='A';const messages=[];
 const player={matches:()=>false,getAudioTrack:()=>({id:'de.'+stream,languageCode:'de'}),getAvailableAudioTracks:()=>[{id:'de.A'},{id:'de.B'}],getPlayerResponse:()=>({videoDetails:{videoId:'fixture1'},captions:{playerCaptionsTracklistRenderer:{audioTracks:[{audioTrackId:'de.'+stream,captionTrackIndices:[0]}],captionTracks:[{vssId:'.de',languageCode:'de',baseUrl:address+stream}]}}})};
 class XHR{open(_,url){this.url=url}addEventListener(_,fn){this.load=fn}send(){this.status=200;this.responseType='text';this.responseText=caption('Original '+new URL(this.url).searchParams.get('stream'));this.load()}}
 const box=vm.createContext({URL,Request,Response,TextDecoder,AbortController,setTimeout,clearTimeout,location,XMLHttpRequest:XHR,document:{querySelector:()=>player,addEventListener(){}},fetch:async url=>response(caption('Original '+new URL(url).searchParams.get('stream'))),postMessage:d=>messages.push(d),addEventListener(){}});
 box.window=box;vm.runInContext(source,box);vm.runInContext(hook,box);
 const xhr=new XHR();xhr.open('GET',address+'A');stream='B';xhr.send();
 assert.match(messages.at(-1).text,/Original A/);assert.equal(messages.at(-1).audioProof,null);
 await box.fetch(address+'A');await tick();assert.match(messages.at(-1).text,/Original A/);assert.equal(messages.at(-1).audioProof,null);
 xhr.open('GET',address+'B&fmt=json3&pot=fixture-token');xhr.send();
 assert.match(messages.at(-1).text,/Original B/);assert.ok(messages.at(-1).audioProof.audioKey.includes('de.B'));assert.ok(!JSON.stringify(messages.at(-1)).includes('fixture-token'));
});

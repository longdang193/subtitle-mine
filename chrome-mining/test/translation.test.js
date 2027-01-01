const test=require('node:test'),assert=require('node:assert/strict');
require('../data/translation.js');
const T=SubtitleMineTranslation;
test('settings default off and restrict language/mode',()=>{
  assert.deepEqual(T.settings(),{mode:'off',target:'en',source:''});
  assert.deepEqual(T.settings({mode:'auto',target:'vi-VN',source:'DE'}),{mode:'auto',target:'vi',source:'de'});
  assert.deepEqual(T.settings({mode:'other',target:'malicious',source:'unknown'}),{mode:'off',target:'en',source:''});
});
test('provider badges are redundant only when the selected fixed mode already identifies that source',()=>{
  assert.equal(T.showOriginBadge('online','Online AI'),false);
  assert.equal(T.showOriginBadge('local','Local AI'),false);
  assert.equal(T.showOriginBadge('site','Site captions'),false);
  assert.equal(T.showOriginBadge('auto','Site captions'),true);
  assert.equal(T.showOriginBadge('auto','Local AI'),true);
  assert.equal(T.showOriginBadge('online','Site captions'),true);
  assert.equal(T.showOriginBadge('site','Local AI'),true);
  for(const mode of ['off','auto','site','local','online'])assert.equal(T.showOriginBadge(mode,''),false);
});
test('site translation uses source interval, not current playback in a held gap',()=>{
  const rows=[{start:0,end:2,text:'First'},{start:2,end:4,text:'Second'},{start:5,end:7,text:'Third'}];
  assert.equal(T.aligned(rows,{start:1,end:3}),'First Second');
  assert.equal(T.aligned(rows,{start:2,end:4}),'Second');
  assert.equal(T.aligned(rows,{start:4.1,end:4.9}),'');
  assert.equal(T.aligned(rows,{start:4,end:7}),'Third');
});
test('local translation requires explicit model setup, reuses translator and caches pairs',async()=>{
  let ready=false,creates=0,calls=0,destroys=0;
  const api={availability:async()=>ready?'available':'downloadable',create:async()=>{ready=true;creates++;return {
    translate:async t=>{calls++;return 'Translated '+t},destroy:()=>destroys++
  }}};
  const e=T.localEngine(()=>api);
  assert.equal((await e.run('de','en','Hallo')).state,'prepare');
  assert.equal(creates,0);
  assert.deepEqual(await e.run('de','en','Hallo',{allowDownload:true}),{state:'ok',text:'Translated Hallo'});
  assert.equal((await e.run('de','en','Hallo')).state,'ok');
  assert.equal((await e.run('de','en','Guten Tag')).state,'ok');
  assert.equal(creates,1);assert.equal(calls,2);
  assert.equal((await e.run('de','vi','Hallo')).state,'ok');
  assert.equal(creates,2);assert.equal(destroys,1);
  assert.equal((await e.run('de','de','Hallo')).state,'same');
  assert.equal((await T.localEngine(()=>null).run('de','en','Hallo')).state,'unavailable');
});
test('disposing while local translation runs rejects stale output',async()=>{
  let finish,started;
  const running=new Promise(r=>started=r);
  const api={availability:async()=>'available',create:async()=>({translate:()=>{started();return new Promise(r=>finish=r)},destroy(){}})};
  const e=T.localEngine(()=>api),promise=e.run('de','en','Hallo');
  await running;e.dispose();finish('Old result');
  assert.equal((await promise).state,'cancelled');
  assert.equal(e.cached('de','en','Hallo'),null);
});
test('long earlier overlapping site cue is not erased by intervening short cue',()=>{
  const rows=[{start:0,end:10,text:'Still speaking'},{start:1,end:2,text:'Already ended'},{start:4,end:7,text:'Second speaker'}];
  assert.equal(T.aligned(rows,{start:5,end:6}),'Still speaking Second speaker');
});
test('online batches only nearby, uncached unique cues within character and item caps',()=>{
  const rows=Array.from({length:10},(_,i)=>({start:i*2,text:'caption '+i}));
  assert.deepEqual(T.batch(rows,0,t=>t==='caption 1'),['caption 0','caption 2','caption 3','caption 4','caption 5','caption 6','caption 7']);
  assert.deepEqual(T.batch([{start:0,text:'a'},{start:40,text:'b'}],0,()=>false),['a']);
  assert.deepEqual(T.batch(Array.from({length:8},(_,i)=>({start:i,text:String(i).repeat(2000)})),0,()=>false).map(t=>t.length),[2000,2000,2000]);
});


test('online failures are categorical and output failures retry only the active caption',()=>{
  const T=SubtitleMineTranslation;
  for(const status of ['provider_error','provider_auth','provider_model','provider_rejected','provider_refused','provider_server_error','invalid_response','invalid_json','translation_count_mismatch','empty_response','response_truncated','invalid_translation','response_too_large','timeout','rate_limited'])
    assert.notEqual(T.onlineErrorMessage(status),'Online translation failed.');
  for(const status of ['invalid_response','invalid_json','translation_count_mismatch','empty_response','response_truncated','invalid_translation','response_too_large'])assert.equal(T.retrySingleCaption(status),true);
  for(const status of ['provider_error','provider_auth','provider_refused','rate_limited','timeout','bridge_missing'])assert.equal(T.retrySingleCaption(status),false);
  assert.equal(T.onlineErrorMessage('__proto__'),'Online translation failed.');
  assert.equal(T.onlineErrorMessage('unexpected secret'),'Online translation failed.');
});

test('online batch prioritizes missing visible earlier fragments inside existing caps',()=>{
  const cues=Array.from({length:12},(_,i)=>({start:i,end:i+1,text:'line'+i}));
  const earlier=cues.slice(2,4);
  assert.deepEqual(SubtitleMineTranslation.batch(cues,4,t=>t==='line2',earlier),
    ['line4','line3','line5','line6','line7','line8','line9','line10']);
  const huge=earlier.map((c,i)=>({...c,text:String(i).repeat(2000)}));
  const current=[{start:4,end:5,text:'x'.repeat(2000)},...cues.slice(5)];
  const result=SubtitleMineTranslation.batch(current,0,()=>false,huge);
  assert.equal(result.length,3);assert.equal(result.join('').length,6000);
});


test('site alignment cache shares identical intervals, misses and replacements without retaining whole tracks',()=>{
  let reads=0;
  const rows=[{start:0,end:3,get text(){reads++;return 'Good   morning.'}}];
  assert.equal(T.aligned(rows,{start:1,end:2}),'Good morning.');
  const before=reads;
  for(let i=0;i<100;i++)assert.equal(T.aligned(rows,{start:1,end:2}),'Good morning.');
  assert.equal(reads,before);
  assert.equal(T.aligned(rows,{start:4,end:5}),'');
  assert.equal(T.aligned([{start:0,end:3,text:'New caption'}],{start:1,end:2}),'New caption');
  // Unique intervals above the bounded entry limit evict the first result.
  for(let i=0;i<4097;i++)T.aligned(rows,{start:4+i,end:5+i});
  assert.equal(T.aligned(rows,{start:1,end:2}),'Good morning.');
  assert.ok(reads>before);
  const large=[{start:0,end:1000,get text(){reads++;return 'x'.repeat(3999)}}];
  T.aligned(large,{start:1,end:2});const bigBefore=reads;
  for(let i=2;i<140;i++)T.aligned(large,{start:i,end:i+1});
  const afterFill=reads;assert.ok(afterFill>bigBefore);
  assert.equal(T.aligned(large,{start:1,end:2}).length,3999);
  assert.ok(reads>afterFill);
});

test('oversized transcript scans bypass result cache without evicting playback alignments',()=>{
  const length=6000,reads=new Uint32Array(length);
  const rows=Array.from({length},(_,i)=>({start:i,end:i+1,get text(){reads[i]++;return 'Line '+i;}}));
  const cue=i=>({start:i,end:i+1});
  assert.equal(T.aligned(rows,cue(length-1)), 'Line '+(length-1));
  for(let i=0;i<length;i++)assert.equal(T.aligned(rows,cue(i),length),'Line '+i);
  reads.fill(0);
  for(let i=0;i<length;i++)assert.equal(T.aligned(rows,cue(i),length),'Line '+i);
  assert.equal(reads.filter(r=>r>0).length,length,'scan bypasses result cache instead of churning it');
  reads.fill(0);
  assert.equal(T.aligned(rows,cue(length-1)), 'Line '+(length-1));
  assert.equal(reads[length-1],0,'sequential searches preserve playback cache');
  T.aligned(rows,cue(4095));reads.fill(0);
  assert.equal(T.aligned(rows,cue(4095)), 'Line 4095');
  assert.equal(reads[4095],0,'normal playback can still admit new entries');
});

test('scan also stops admission at text budget without evicting earlier results',()=>{
  let reads=0;
  const rows=[{start:0,end:500,get text(){reads++;return 'x'.repeat(3999)}}];
  const cue=i=>({start:i,end:i+1});
  T.aligned(rows,cue(0));
  for(let i=1;i<200;i++)assert.equal(T.aligned(rows,cue(i),200).length,3999);
  const before=reads;
  assert.equal(T.aligned(rows,cue(0),200).length,3999);
  assert.equal(reads,before,'text overflow did not evict first result');
  T.aligned(rows,cue(199));const after=reads;
  assert.equal(T.aligned(rows,cue(199)).length,3999);
  assert.equal(reads,after,'playback still admits a new result at character limit');
});

test('small transcript scans still reuse all cached results',()=>{
  let reads=0;
  const rows=Array.from({length:1802},(_,i)=>({start:i,end:i+1,get text(){reads++;return 'Line '+i;}}));
  for(let i=0;i<rows.length;i++)assert.equal(T.aligned(rows,{start:i,end:i+1},rows.length),'Line '+i);
  reads=0;
  for(let i=0;i<rows.length;i++)assert.equal(T.aligned(rows,{start:i,end:i+1},rows.length),'Line '+i);
  assert.equal(reads,0);
});

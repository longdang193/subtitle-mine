const test=require('node:test'),assert=require('node:assert/strict');require('../data/smart-merge.js');const M=SubtitleMineSmartMerge;
const row=(start,end,text)=>({start,end,text});
test('alignment estimates only a consistent offset and copies actual support cue into genuine primary gap',()=>{
 const raw=[row(1,2,'A matching sentence.'),row(5,6,'Another matching sentence.'),row(10,11,'Final matching sentence.'),row(12,13,'Wir sehen uns am Nordtor.')];
 const support=[row(1.15,2.15,'A matching sentence.'),row(5.15,6.15,'Another matching sentence.'),row(7.15,8.15,'Bring die Karte mit.'),row(10.15,11.15,'Final matching sentence.'),row(12.15,13.15,'Wir sehen uns am Osttor.')];
 const plan=M.plan(raw,support);assert.equal(plan.align.confident,true);assert.ok(Math.abs(plan.align.offset+.15)<1e-8);
 const missing=plan.rows.find(r=>r.reason==='gap');assert.ok(Math.abs(missing.start-7)<1e-8);assert.ok(Math.abs(missing.end-8)<1e-8);assert.equal(missing.text,'Bring die Karte mit.');
 assert.equal(M.plan(raw.slice(0,2),support).rows.some(r=>r.reason==='gap'),false);
 assert.equal(plan.rows.find(r=>r.primary?.text.includes('Nordtor')).support,'Wir sehen uns am Osttor.');
});
test('split/merged supporting cues preserve primary chunk timing and never duplicate a wider cue',()=>{
 const a=[row(1,2,'Wir lernen'),row(2,3,'heute Deutsch.'),row(4,6,'Ich bleibe hier.')];
 const b=[row(1,3,'Wir lernen heute Deutsch.'),row(4,5,'Ich bleibe'),row(5,6,'hier.')];
 const p=M.plan(a,b);assert.deepEqual(M.materialize(p.rows),a);assert.equal(p.rows[2].support,'Ich bleibe hier.');
 const changed=M.plan(a,[row(1,3,'Wir lernen heute Englisch.')]);assert.equal(changed.rows[0].support,'Wir lernen');assert.equal(changed.rows[1].support,'heute Englisch.');assert.equal(changed.rows[1].start,2);
 const ambiguous=M.plan(a,[row(1,3,'A substantially different caption.')]);assert.equal(ambiguous.rows[0].review,undefined);assert.deepEqual(M.materialize(ambiguous.rows),a);
 const duplicate=M.plan([row(1,3,'Ich warte hier.'),row(1.15,3.15,'Ich warte hier.')],[]);assert.equal(duplicate.rows.length,1);assert.equal(duplicate.rows[0].end,3);
});
test('AI decisions preserve factual differences and reject invented or malformed result without partial edits',()=>{
 const a=[row(1,2,'viel gelerent.'),row(2,3,'Wir kommen am Nordtor.'),row(3,4,'12 Freunde.'),row(4,5,'Frau Winterfeld.')];
 const b=[row(1,2,'viel gelernt.'),row(2,3,'Wir kommen am Osttor.'),row(3,4,'13 Freunde.'),row(4,5,'Frau Winterfels.')];
 const p=M.plan(a,b),batch=M.batches(p.rows)[0];assert.equal(batch.length,4);
 const response=batch.map(x=>({id:x.id,decision:'support',text:x.support}));assert.equal(M.apply(p.rows,response,batch),true);assert.equal(p.rows[0].text,a[0].text);assert.ok(p.rows[0].review);assert.equal(p.rows[1].text,a[1].text);assert.ok(p.rows[1].review);assert.equal(p.rows[2].text,a[2].text);assert.ok(p.rows[3].review);
 const q=M.plan(a,b);assert.equal(M.apply(q.rows,[...response.slice(0,3),{id:0,decision:'support',text:response[0].text}],batch),false);assert.deepEqual(M.materialize(q.rows),a);
 const z=M.plan([row(1,2,'12 Freunde.')],[]);const one=M.batches(z.rows,true)[0];assert.equal(M.apply(z.rows,[{id:0,decision:'corrected',text:'13 Freunde.'}],one),true);assert.equal(z.rows[0].text,'12 Freunde.');
});
test('single-track contextual review is explicit and native batches enforce combined context budget',async()=>{
 const rows=M.plan(Array.from({length:12},(_,i)=>row(i,i+1,'x'.repeat(1000))),[]).rows;
 assert.equal(M.batches(rows,false).length,0);const batches=M.batches(rows,true,900);assert.equal(batches[0].length,5);
 const base={type:'smart_merge',fingerprint:'a'.repeat(32),language:'de',context:'x'.repeat(900)};
 for(const items of batches)assert.ok(M.validNative({...base,items}));assert.equal(M.validNative({...base,items:[...batches[0],{id:99,primary:'x'.repeat(1000),support:''}]}),false);
 assert.notEqual(await M.digest('a'),await M.digest('b'));
});
test('SRT and VTT upload parser preserves actual timestamps; rejects unordered/invalid data',()=>{
 assert.deepEqual(M.parseUpload('1\n00:00:02,100 --> 00:00:03,005\nHallo!\n','a.srt'),[row(2.1,3.005,'Hallo!')]);
 assert.deepEqual(M.parseUpload('WEBVTT\n\n00:02.100 --> 00:03.005 align:start\nHallo!','b.vtt'),[row(2.1,3.005,'Hallo!')]);
 assert.throws(()=>M.parseUpload('1\n00:00:02,100 --> 00:00:01,000\nHallo!','a.srt'));assert.throws(()=>M.parseUpload('abc','bad.vtt'));
});


test('corrected cue retains actual word-time anchors on one-to-one mapping, never fabricates timings',()=>{
 const raw={start:1,end:5,text:'Wir haben gelerent. Weiter.',words:[{text:'Wir haben',time:1},{text:'gelerent.',time:2},{text:'Weiter.',time:4}]};
 const result=M.plan([raw],[]).rows;result[0].text='Wir haben gelernt. Weiter.';
 assert.deepEqual(M.materialize(result)[0].words,[{text:'Wir haben',time:1},{text:'gelernt.',time:2},{text:'Weiter.',time:4}]);
 result[0].text='Wir haben jetzt gelernt. Weiter.';assert.equal(M.materialize(result)[0].words,undefined);
});


test('one-letter substitutions in real words and non-Latin text are review-only, not silently rewritten',()=>{
 for(const [a,b] of [['Wir fahren morgen.','Wir fahren morden.'],['\u6211\u4eec\u53bb\u5317\u8fb9\u7684\u95e8','\u6211\u4eec\u53bb\u4e1c\u8fb9\u7684\u95e8']]){
  const p=M.plan([row(1,2,a)],[row(1,2,b)]),batch=M.batches(p.rows)[0];assert.equal(M.apply(p.rows,[{id:0,decision:'support',text:b}],batch),true);assert.equal(p.rows[0].text,a);assert.ok(p.rows[0].review);
 }
});


test('real-word insertion/deletion and signed or unit changes retain original; terminal period can be supported',()=>{
 for(const [a,b] of [['Wir wollen leben.','Wir wollen kleben.'],['Wir wollen kleben.','Wir wollen leben.'],['Temperatur −5 degrees.','Temperatur 5 degrees.'],['− 5 °C','5 °C'],['＋5 °C','-5 °C'],['5 km','5 m'],['5%','5']]){
  const p=M.plan([row(1,2,a)],[row(1,2,b)]),batch=M.batches(p.rows)[0];assert.ok(M.apply(p.rows,[{id:0,decision:'support',text:b}],batch));assert.equal(p.rows[0].text,a);assert.ok(p.rows[0].review);
  const q=M.plan([row(1,2,a)],[]),one=M.batches(q.rows,true)[0];assert.ok(M.apply(q.rows,[{id:0,decision:'corrected',text:b}],one));assert.equal(q.rows[0].text,a);
 }
 const p=M.plan([row(1,2,'Wir lernen heute')],[row(1,2,'Wir lernen heute.')]),batch=M.batches(p.rows)[0];assert.ok(M.apply(p.rows,[{id:0,decision:'support',text:'Wir lernen heute.'}],batch));assert.equal(p.rows[0].text,'Wir lernen heute.');assert.equal(p.rows[0].review,undefined);
});
test('early anchors cannot license late duplicate insertion; later locally coherent anchors can license distinct gap',()=>{
 const early=[1,5,10,15].map(t=>row(t,t+1,'Matching line '+t));
 const a=[...early,row(30,31,'Repeat this phrase.')],b=[...early,row(32,33,'Repeat this phrase.')];assert.equal(M.plan(a,b).rows.length,a.length);
 const later=[40,45,50].map(t=>row(t,t+1,'Later matching line '+t));
 const delayed=later.map(r=>row(r.start+2,r.end+2,r.text));const p=M.plan([...a,...later],[...b,...delayed.slice(0,2),row(49,50,'A distinct missing phrase.'),delayed[2]]);
 assert.equal(p.rows.filter(r=>r.reason==='gap').length,1);const gap=p.rows.find(r=>r.reason==='gap');assert.equal(gap.start,47);assert.equal(gap.end,48);assert.equal(gap.text,'A distinct missing phrase.');
});


test('YouTube multi-audio catalog requires exact active association and excludes commentary',()=>{
 const fs=require('node:fs'),vm=require('node:vm');
 const source=fs.readFileSync(require.resolve('../page/smart-merge.js'),'utf8'),origin='https://www.youtube.com',location={origin,pathname:'/watch',href:origin+'/watch?v=fixture'};
 function probe(id,groups,available){let listener,result;
  const raw=[{vssId:'.de',languageCode:'de',name:{simpleText:'German dialogue'},baseUrl:origin+'/api/timedtext?v=fixture&lang=de'},{vssId:'a.de',languageCode:'de',kind:'asr',name:{simpleText:'German auto'},baseUrl:origin+'/api/timedtext?v=fixture&lang=de&kind=asr'},{vssId:'.de2',languageCode:'de',name:{simpleText:'German commentary'},baseUrl:origin+'/api/timedtext?v=fixture&lang=de&name=commentary'}];
  const player={matches:()=>false,getAudioTrack:()=>({id,languageCode:'de'}),getAvailableAudioTracks:()=>available,getPlayerResponse:()=>({videoDetails:{videoId:'fixture'},captions:{playerCaptionsTracklistRenderer:{captionTracks:raw,audioTracks:groups}}})};
  const window={fetch(){},postMessage(x){result=x},addEventListener(_,fn){listener=fn}};vm.runInNewContext(source,{URL,window,location,document:{querySelector:()=>player,addEventListener(){}},setTimeout(){},clearTimeout(){}});listener({source:window,origin,data:{dualsub:'smart-merge-catalog',videoId:'fixture',session:'s',requestId:'r',fallback:'de'}});return result;
 }
 const groups=[{audioTrackId:'de.dialogue',captionTrackIndices:[0,1,2]},{audioTrackId:'de.commentary',captionTrackIndices:[2]}];
 const unknown=probe('de.unknown',groups);assert.equal(unknown.associationBlocked,true);assert.equal(unknown.tracks.length,0);
 const valid=probe('de.dialogue',groups);assert.equal(valid.associationBlocked,false);assert.equal(valid.tracks.length,2);assert.ok(valid.tracks.every(t=>!t.label.includes('commentary')));
 const commentary=probe('de.commentary',groups);assert.equal(commentary.associationBlocked,true);assert.equal(commentary.tracks.length,0);
 const missing=probe('de.dialogue',[],[{id:'de.dialogue'},{id:'de.commentary'}]);assert.equal(missing.associationBlocked,true);assert.equal(missing.tracks.length,0);
});


test('site JSON3 validation distinguishes empty, malformed and interleaved timed events',()=>{
 const parse=body=>body.events.flatMap(e=>e.segs.map(s=>row(e.tStartMs/1000,(e.tStartMs+e.dDurationMs)/1000,s.utf8)));
 assert.throws(()=>M.parseSite('',parse),/track_empty/);assert.throws(()=>M.parseSite('<html>denied</html>',parse),/track_format/);assert.throws(()=>M.parseSite('{}',parse),/track_format/);
 assert.deepEqual(M.parseSite(JSON.stringify({events:[{tStartMs:3000,dDurationMs:500,segs:[{utf8:'Later.'}]},{tStartMs:1000,dDurationMs:500,segs:[{utf8:'Earlier.'}]}]}),parse),[row(1,1.5,'Earlier.'),row(3,3.5,'Later.')]);
});
test('diagnostic categorizes native failure and never prints untrusted provider error text',()=>{
 require('../data/smart-merge-cache.js');require('../data/smart-merge-ui.js');const message=SubtitleMineSmartMergeUI.errorMessage;
 for(const code of ['provider_server_error','provider_error','response_truncated','invalid_json','merge_count_mismatch','invalid_merge','empty_response','provider_refused'])assert.match(message(Error(code),'AI review'),new RegExp(`AI review: ${code}`));
 assert.match(message(Object.assign(Error('track_empty'),{stage:'support'}),'primary'),/support: track_empty/);
 assert.ok(!message(Error('secret API key and text'),'bridge').includes('secret'));assert.match(message(Error('secret API key and text'),'bridge'),/bridge: unexpected/);
});


test('oversize or unsupported control caption keeps original instead of blocking valid batch',()=>{
 const p=M.plan([row(1,2,'a'.repeat(1201)),row(3,4,'Unsafe\u0080 text.'),row(5,6,'Healthy caption')],[row(1,2,'b'.repeat(1201)),row(3,4,'Safe text.'),row(5,6,'Healthy caption.')]);const batches=M.batches(p.rows,true);
 assert.equal(batches.length,1);assert.deepEqual(batches[0].map(x=>x.id),[2]);assert.equal(p.rows[0].review,undefined);assert.equal(p.rows[1].review,undefined);
});


test('observed caption provenance accepts only verified unique catalog/audio identity',()=>{
 const fs=require('node:fs'),vm=require('node:vm'),source=fs.readFileSync(require.resolve('../page/smart-merge.js'),'utf8'),origin='https://www.youtube.com',location={origin,pathname:'/watch',href:origin+'/watch?v=fixture'};
 const address=origin+'/api/timedtext?v=fixture&lang=de',url=new URL(address),one={vssId:'.de',languageCode:'de',baseUrl:address};let id='de.A',raw=[one],groups=[{audioTrackId:'de.A',captionTrackIndices:[0]}],available=[{id:'de.A'},{id:'de.B'}];
 const player={matches:()=>false,getAudioTrack:()=>id?{id,languageCode:'de'}:undefined,getAvailableAudioTracks:()=>available,getPlayerResponse:()=>({videoDetails:{videoId:'fixture'},captions:{playerCaptionsTracklistRenderer:{captionTracks:raw,audioTracks:groups}}})};const window={fetch(){},postMessage(){},addEventListener(){}};
 vm.runInNewContext(source,{URL,window,location,document:{querySelector:()=>player,addEventListener(){}},setTimeout(){},clearTimeout(){}});const proof=()=>window.SubtitleMineCaptionProvenance(url);
 const a=proof();assert.ok(a?.trackKey);id='de.B';groups=[{audioTrackId:'de.B',captionTrackIndices:[0]}];const b=proof();assert.ok(b);assert.notEqual(a.audioKey,b.audioKey);assert.equal(a.trackKey,b.trackKey);
 // Coarse identities collide across an active-only catalog. Keep every
 // query parameter except format and proof-of-origin authentication bound.
 raw=[{...one,baseUrl:address+'&stream=B&extra=1'}];
 assert.equal(window.SubtitleMineCaptionProvenance(new URL(address+'&stream=A&extra=1')),null);
 assert.equal(window.SubtitleMineCaptionProvenance(new URL(address+'&stream=B&extra=2')),null);
 assert.equal(window.SubtitleMineCaptionProvenance(new URL(address+'&stream=B&extra=1&extra=1')),null);
 assert.ok(window.SubtitleMineCaptionProvenance(new URL(origin+'/api/timedtext?extra=1&stream=B&lang=de&v=fixture&fmt=json3&pot=fixture-proof')));
 assert.ok(window.SubtitleMineCaptionProvenance(new URL(address+'&stream=B&extra=1&fmt=json3&c=WEB&cbr=Chrome&cbrver=1&cos=Windows&cosver=1&cplatform=DESKTOP&cplayer=UNIPLAYER&cver=1&pot=fixture-proof&potc=1&xobt=1&xorb=1&xovt=1')));
 assert.equal(window.SubtitleMineCaptionProvenance(new URL(address+'&stream=B&extra=1&unexpected=1&pot=fixture-proof')),null);
 assert.equal(window.SubtitleMineCaptionProvenance(new URL(address+'&stream=B&extra=1&pot=one&pot=two')),null);
 raw=[one];
 raw=[one,{...one,vssId:'.de.other',baseUrl:address+'&stream=A'}];assert.equal(proof(),null);raw=[one];id='';assert.equal(proof(),null);
 id='de.A';groups=[];available=[{id:'de.A'}];raw=[];assert.equal(proof()?.trackKey,'current');assert.equal(window.SubtitleMineCaptionProvenance(new URL('https://m.youtube.com/api/timedtext?v=fixture&lang=de')),null);
});


test('anonymous sole caption group verifies association with opaque stable audio ID but no spoken-language guess',()=>{
 const fs=require('node:fs'),vm=require('node:vm'),source=fs.readFileSync(require.resolve('../page/smart-merge.js'),'utf8'),origin='https://www.youtube.com',location={origin,pathname:'/watch',href:origin+'/watch?v=fixture'};let available=[],groups=[{captionTrackIndices:[1,0]}],audio='opaque-audio-id';const manual=origin+'/api/timedtext?v=fixture&lang=de-DE&signature=fixture',asr=origin+'/api/timedtext?v=fixture&lang=de&kind=asr&signature=fixture';const tracks=[{vssId:'a.de',languageCode:'de',kind:'asr',baseUrl:asr},{vssId:'.de-DE',languageCode:'de-DE',baseUrl:manual}];const player={matches:()=>false,getAudioTrack:()=>({id:audio}),getAvailableAudioTracks:()=>available,getPlayerResponse:()=>({videoDetails:{videoId:'fixture'},captions:{playerCaptionsTracklistRenderer:{captionTracks:tracks,audioTracks:groups}}})};const window={fetch(){},postMessage(){},addEventListener(){}};vm.runInNewContext(source,{URL,window,location,document:{querySelector:()=>player,addEventListener(){}},setTimeout(){},clearTimeout(){}});const url=new URL(manual+'&fmt=json3&c=WEB&pot=fixture-proof');const a=window.SubtitleMineCaptionProvenance(url);assert.ok(a);audio='other-audio-id';const b=window.SubtitleMineCaptionProvenance(url);assert.ok(b);assert.notEqual(a.audioKey,b.audioKey);available=[{id:'wrong-id'}];assert.equal(window.SubtitleMineCaptionProvenance(url),null);available=[];groups=[{captionTrackIndices:[0,1]},{captionTrackIndices:[1]}];assert.equal(window.SubtitleMineCaptionProvenance(url),null);groups=[{captionTrackIndices:[0]}];assert.equal(window.SubtitleMineCaptionProvenance(url),null);
});


test('late older observed response cannot replace newer cached native caption',async()=>{
 const fs=require('node:fs'),vm=require('node:vm'),source=fs.readFileSync(require.resolve('../page/smart-merge.js'),'utf8'),origin='https://www.youtube.com',location={origin,pathname:'/watch',href:origin+'/watch?v=fixture'},url=new URL(origin+'/api/timedtext?v=fixture&lang=de');const raw=[{vssId:'.de',languageCode:'de',baseUrl:url.href}];let listener;const messages=[],player={matches:()=>false,getAudioTrack:()=>({id:'de.1',languageCode:'de'}),getPlayerResponse:()=>({videoDetails:{videoId:'fixture'},captions:{playerCaptionsTracklistRenderer:{captionTracks:raw}}})},window={fetch(){assert.fail('observed cache should avoid network')},postMessage(d){messages.push(d)},addEventListener(_,fn){listener=fn}};vm.runInNewContext(source,{URL,window,location,AbortController,document:{querySelector:()=>player,addEventListener(){}},setTimeout(){},clearTimeout(){}});const proof=window.SubtitleMineCaptionProvenance(url);assert.ok(proof);window.SubtitleMineObserveCaption(url,'new validated caption',proof,2);window.SubtitleMineObserveCaption(url,'late older validated caption',proof,1);
 function send(dualsub,extra={}){listener({source:window,origin,data:{dualsub,videoId:'fixture',session:'session',requestId:dualsub,fallback:'de',...extra}})}send('smart-merge-catalog');send('smart-merge-fetch',{key:proof.trackKey,bindingRevision:messages.at(-1).tracks[0].bindingRevision});await new Promise(r=>setImmediate(r));assert.equal(messages.at(-1).text,'new validated caption');
});

test('1802 primary cues with 629 ambiguous alignments and 450 equivalent split cues are automatic-first',()=>{
 const primary=[],support=[];let t=0;
 for(let i=0;i<629;i++,t+=4){primary.push(row(t,t+1,`A fictional line ${i}.`),row(t+1,t+2,'Continue now.'));support.push(row(t,t+2,'Different unaligned text with more words.'))}
 for(let i=0;i<450;i++,t+=4){primary.push(row(t,t+2,'We stay here today.'));support.push(row(t,t+1,'We stay'),row(t+1,t+2,'here today.'))}
 for(let i=0;i<94;i++,t+=4){primary.push(row(t,t+1,'Wir sehen uns am Nordtor.'));support.push(row(t,t+1,'Wir sehen uns am Osttor.'))}
 const p=M.plan(primary,support),batches=M.batches(p.rows);assert.equal(p.rows.length,1802);assert.equal(p.rows.filter(r=>r.review).length,0);assert.equal(batches.length,12);assert.equal(batches.flat().length,94);
 for(const batch of batches)assert.ok(M.apply(p.rows,batch.map(x=>({id:x.id,decision:'primary',text:x.primary})),batch));assert.equal(p.rows.filter(r=>r.review).length,94);assert.deepEqual(M.materialize(p.rows),primary);
});
test('connected split groups retain original and do not duplicate or attribute ambiguous support',()=>{
 const a=[row(1,2,'Wir bleiben'),row(2,3,'hier und gehen.'),row(3,4,'Weiter ins Tal.')];
 const b=[row(1,2.6,'wir bleiben hier'),row(2.6,4,'und gehen. Weiter ins Tal.')];const p=M.plan(a,b);assert.equal(M.batches(p.rows).length,0);assert.deepEqual(M.materialize(p.rows),a);assert.ok(p.rows.every(r=>!r.review));
 const bad=M.plan(a,[row(1,3,'Wir bleiben hier und gehen.'),row(2,4,'Andere Worte, ganz anders.')]);assert.equal(M.batches(bad.rows).length,0);assert.deepEqual(M.materialize(bad.rows),a);
 const facts=M.plan([row(1,3,'Temperatur \u22125 Grad.')],[row(1,2,'Temperatur'),row(2,3,'5 Grad.')]);assert.equal(M.batches(facts.rows).length,1);assert.deepEqual(M.materialize(facts.rows),[row(1,3,'Temperatur \u22125 Grad.')]);
});

test('an overwide supporting cue stops bounded alignment and retains every primary without queue or failure',()=>{
 const a=Array.from({length:100},(_,i)=>row(i,i+1,`Primary ${i}.`)),b=[row(0,100,'A single wide cue.')];const p=M.plan(a,b);assert.equal(p.align.confident,false);assert.deepEqual(M.materialize(p.rows),a);assert.equal(M.batches(p.rows).length,0);assert.ok(p.rows.every(r=>!r.review));
});

test('meaning-changing case and punctuation remain model-eligible and optional under every source decision',()=>{
 const pairs=[
  ['Wir essen Oma.','Wir essen, Oma.'],
  ['Wir sehen sie morgen.','Wir sehen Sie morgen.'],
  ['Wir fahren zum Nordtor.','Wir fahren zum Osttor.'],
  ['Let us eat Grandma.','Let us eat, Grandma.'],
  ['Ready?','Ready!'],
  ['Temperatur −5 Grad.','Temperatur 5 Grad.']
 ];
 for(const [a,b] of pairs)for(const reviewAll of [false,true])for(const decision of ['primary','support','review']){
   const p=M.plan([row(1,3,a)],[row(1,3,b)]),batch=M.batches(p.rows,reviewAll)[0];
   assert.ok(batch, a+' / '+b);assert.equal(batch.length,1);
   assert.ok(M.apply(p.rows,[{id:0,decision,text:decision==='support'?b:a}],batch));
   assert.deepEqual(M.materialize(p.rows),[row(1,3,a)]);
   assert.ok(p.rows[0].review);assert.ok(M.actionableReview(p.rows[0]));assert.equal(p.rows[0].support,b);
 }
 const single=M.plan([row(1,3,'Wir essen Oma.')],[]),batch=M.batches(single.rows,true)[0];
 assert.ok(M.apply(single.rows,[{id:0,decision:'corrected',text:'Wir essen, Oma.'}],batch,new Set(),'de'));
 // A punctuation change without any second source is no longer a valid
 // proposal; explicit two-source alternatives above remain reviewable.
 assert.equal(M.actionableReview(single.rows[0]),false);assert.equal(single.rows[0].text,'Wir essen Oma.');
});

test('split-equivalence preserves meaningful punctuation and case, skipping only true NFC/whitespace matches',()=>{
 const p=M.plan([row(1,3,'Wir sehen sie morgen.')],[row(1,2,'Wir sehen'),row(2,3,'Sie morgen.')]);
 const batch=M.batches(p.rows)[0];assert.equal(batch[0].support,'Wir sehen Sie morgen.');
 assert.ok(M.apply(p.rows,[{id:0,decision:'primary',text:batch[0].primary}],batch));assert.ok(M.actionableReview(p.rows[0]));
 const split=M.plan([row(1,2,'Wir sehen'),row(2,3,'sie morgen.')],[row(1,3,'Wir sehen Sie morgen.')]);
 assert.deepEqual(M.batches(split.rows).flat().map(x=>x.support),['Sie morgen.']);
 const exact=M.plan([row(1,3,'Café heute.')],[row(1,2,'Cafe\u0301'),row(2,3,'heute.')]);
 assert.equal(M.batches(exact.rows).length,0);
 const explicit=M.batches(exact.rows,true)[0];
 assert.ok(M.apply(exact.rows,[{id:0,decision:'support',text:explicit[0].support}],explicit));
 assert.equal(exact.rows[0].review,undefined);assert.equal(exact.rows[0].text,'Café heute.');
});

test('current verified original has primary precedence even if marked auto-generated; ambiguity falls back to fresh manual',()=>{
 require('../data/smart-merge-cache.js');require('../data/smart-merge-ui.js');const U=SubtitleMineSmartMergeUI;
 const manual={key:'manual',sourceIdentity:'manual identity',auto:false},asr={key:'asr',sourceIdentity:'asr identity',auto:true},c={audioVerified:true,audioKey:'verified audio',tracks:[manual,asr]};
 const original={audioProof:{audioKey:'verified audio',trackKey:'asr'},sourceKey:JSON.stringify(['asr identity','de']),rawText:'observed source'};
 assert.equal(U.verifiedOriginalTrack(c,original),asr);assert.deepEqual(U.defaultTracks(c,original),{first:asr,second:manual});
 for(const stale of [{...original,audioProof:{...original.audioProof,audioKey:'old audio'}},{...original,audioProof:{...original.audioProof,trackKey:'manual'}},{...original,sourceKey:'unknown'},{...original,rawText:null}]){assert.equal(U.verifiedOriginalTrack(c,stale),null);assert.deepEqual(U.defaultTracks(c,stale),{first:manual,second:asr})}
 assert.equal(U.verifiedOriginalTrack({...c,associationBlocked:true},original),null);assert.equal(U.verifiedOriginalTrack({...c,audioVerified:false},original),null);assert.equal(U.verifiedOriginalTrack({...c,tracks:[manual,asr,{...asr,key:'other'}]},original),null);
 const manualOriginal={...original,sourceKey:JSON.stringify(['manual identity']),audioProof:{audioKey:'verified audio',trackKey:'manual'}};assert.deepEqual(U.defaultTracks(c,manualOriginal),{first:manual,second:asr});
});

test('current correct dialogue survives an adjacent conflicting supporting variant even with strong local anchors',()=>{
 const a=[row(1250,1251,'A matching sentence.'),row(1255,1256,'Another identical anchor.'),row(1260,1262,'Ah, Nudeln, mein Lieblingsessen.'),row(1266,1267,'A third matching sentence.'),row(1270,1271,'A fourth matching sentence.')];
 const bad=row(1262.1,1263.1,'Mein Lieblingsmesser.'),good=row(1263,1264,'This is a distinct isolated missing line.');
 const p=M.plan(a,[a[0],a[1],bad,a[3],a[4]]);assert.equal(p.align.confident,true);assert.deepEqual(M.materialize(p.rows),a);assert.equal(M.batches(p.rows).length,0);
 const q=M.plan(a,[a[0],a[1],good,a[3],a[4]]);assert.equal(q.rows.filter(r=>r.reason==='gap').length,1);assert.equal(q.rows.find(r=>r.reason==='gap').text,good.text);
 const legacy=[...p.rows,{id:a.length+2,start:bad.start,end:bad.end,text:bad.text,primary:bad},{id:a.length+3,start:good.start,end:good.end,text:good.text,primary:good}].sort((a,b)=>a.start-b.start);assert.deepEqual(M.pruneCachedGaps(legacy,a).map(r=>r.text),[a[0].text,a[1].text,a[2].text,good.text,a[3].text,a[4].text]);
 legacy.find(r=>r.text===bad.text).review={resolved:true};assert.equal(M.pruneCachedGaps(legacy,a).length,legacy.length);
});

test('corroborated exact anchors break a continuous overlap chain without suppressing a real discrepancy',()=>{
 const a=Array.from({length:72},(_,i)=>row(i,i+1,`Synthetic label ${i}.`));
 const b=a.map((r,i)=>row(i+.2,i+1.2,i===30?'Different label 30.':r.text));
 const p=M.plan(a,b);assert.equal(p.align.confident,true);
 assert.deepEqual(M.materialize(p.rows),a);assert.deepEqual(M.batches(p.rows).flat().map(x=>[x.id,x.support]),[[30,'Different label 30.']]);
 const batch=M.batches(p.rows)[0];assert.ok(M.apply(p.rows,[{id:30,decision:'support',text:batch[0].support}],batch));assert.deepEqual(M.materialize(p.rows),a);
});
test('many-to-many regrouping exposes safe punctuation only, with each source token attributable to its primary span',()=>{
 const a=[row(1,2,'Wir bleiben'),row(2,3,'hier und gehen.'),row(3,4,'Weiter ins Tal')];
 const b=[row(1,2.6,'Wir bleiben hier'),row(2.6,4,'und gehen. Weiter ins Tal.')];
 const p=M.plan(a,b),batch=M.batches(p.rows)[0];assert.deepEqual(batch,[{id:2,primary:'Weiter ins Tal',support:'Weiter ins Tal.'}]);
 assert.ok(M.apply(p.rows,[{id:2,decision:'support',text:'Weiter ins Tal.'}],batch));assert.deepEqual(M.materialize(p.rows),[a[0],a[1],row(3,4,'Weiter ins Tal.')]);
 // This segmentation leaves the first two primary tokens with no time overlap
 // with their supposed supporting source. Decline even perfect aggregate text.
 // Equal counts with a changed lexical term are also not sufficient.
 const changes=[row(1,2.6,'Wir bleiben hier'),row(2.6,4,'und gehen. Weiter ins Talweg.')];
 assert.deepEqual(M.batches(M.plan(a,changes).rows),[]);
 assert.deepEqual(M.materialize(M.plan(a,changes).rows),a);
 const sourceEarly=[row(1,2.6,'Wir bleiben hier und gehen. Weiter ins'),row(2.6,4,'Tal.')];
 assert.deepEqual(M.batches(M.plan(a,sourceEarly).rows),[]);
});
test('overlapping identical support-only gaps are not inserted twice; adjacent distinct gaps survive',()=>{
 const a=[row(1,2,'First distinct anchor.'),row(5,6,'Second distinct anchor.'),row(10,11,'Third distinct anchor.'),row(15,16,'Fourth distinct anchor.')];
 const b=[...a.slice(0,2),row(7,7.8,'Missing phrase.'),row(7.5,8.0,'Missing phrase.'),row(8,8.5,'Another statement.'),...a.slice(2)];
 const p=M.plan(a,b);assert.deepEqual(p.rows.filter(r=>r.reason==='gap').map(r=>[r.start,r.end,r.text]),[[7,7.8,'Missing phrase.'],[8,8.5,'Another statement.']]);
 const cached=[...p.rows,{id:a.length+3,start:7.5,end:8.0,text:'Missing phrase.'}].sort((a,b)=>a.start-b.start);assert.deepEqual(M.pruneCachedGaps(cached,a),p.rows);
});

function contextualNameFixture({primary='Wir treffen Herrn Rob Hol am Seil.',support='Wir treffen Herrn Rob Hall am Seil.',before='Ich glaube, wir treffen Herrn Rob Hall am Seil.',after='Wie gesagt, wir treffen Herrn Rob Hall am Seil.',extra='Wir bleiben dort.',language='de',verified=true,glossary='',beforeSupport=before,afterSupport=after,beforeTime=5,afterTime=11,targetTime=8,supportTime=targetTime}={}){
 const p=[row(1,2,'Er wartet hier.'),row(beforeTime,beforeTime+1,before),row(targetTime,targetTime+1,primary),row(afterTime,afterTime+1,after),row(15,16,extra)].sort((a,b)=>a.start-b.start);
 const s=p.map(r=>r.text===primary?row(supportTime,supportTime+1,support):r.text===before?{...r,text:beforeSupport}:r.text===after?{...r,text:afterSupport}:r).sort((a,b)=>a.start-b.start);
 const result=M.plan(p,s,{verified,language,glossary}),target=result.rows.find(r=>r.primary?.text===primary),batch=M.batches(result.rows).flat().filter(x=>x.id===target.id);return {p,s,result,target,batch};
}
function decideContextual(f,decision='support',base='Video title: Fictional'){
 const context=M.batchContext(base,f.result.rows,f.batch);if(f.batch.length)assert.ok(M.apply(f.result.rows,f.batch.map(x=>({id:x.id,decision,text:decision==='review'||decision==='primary'?x.primary:x.support})),f.batch,context.corroborated));return context;
}
test('exact AI support becomes rendered wording only with a corroborated localized name in two independently agreed adjacent utterances',()=>{
 for(const opts of [{},{primary:'Wir treffen Rob Hol am Seil.',support:'Wir treffen Rob Hall am Seil.',before:'Ich glaube, wir treffen Rob Hall am Seil.',after:'Wie gesagt, wir treffen Rob Hall am Seil.',glossary:'Alias: Rob Hol => Rob Hall'},{language:'en',primary:'We meet Mr. Scott Fisher at the shelter.',support:'We meet Mr. Scott Fischer at the shelter.',before:'As agreed, we meet Mr. Scott Fischer at the shelter.',after:'Remember, we meet Mr. Scott Fischer at the shelter.'}]){
  const f=contextualNameFixture(opts),original=f.target.primary.text,ctx=decideContextual(f);assert.ok(f.target.evidence);assert.equal(ctx.corroborated.size,1);assert.match(ctx.context,/Agreed nearby item/);assert.notEqual(f.target.text,original);assert.equal(f.target.text,f.target.support);assert.equal(f.target.review,undefined);const rendered=M.materialize(f.result.rows).find(r=>r.start===f.target.start);assert.equal(rendered.text,f.target.support);assert.equal(rendered.end,f.target.end);
 }
});
test('contextual gate rejects generic repetition, unrelated name and old-form contradiction, mismatch, missing evidence, drift and overlap',()=>{
 const cases=[
  {primary:'Wir wollen leben.',support:'Wir wollen kleben.',before:'Ich glaube, wir wollen kleben.',after:'Wie gesagt, wir wollen kleben.'},
  {primary:'Wir treffen Herrn Hans Leben am Seil.',support:'Wir treffen Herrn Hans Kleben am Seil.',before:'Ich glaube, wir treffen Herrn Hans Kleben am Seil.',after:'Wie gesagt, wir treffen Herrn Hans Kleben am Seil.'},
  {before:'Ich kenne Rob Hall aus dem Film.',after:'Rob Hall wartet dort.'},
  {before:'Ich glaube, wir treffen Rob Hall am Seil.',after:'Wir treffen Scott Hall am Seil.'},
  {extra:'Wir kennen auch Rob Hol.'},{extra:'Wir kennen auch rob hol.'},{extra:'Rob hol ist eine andere Person als Rob Hall.'},{extra:'Herr hol ist auch dabei.'},
  {primary:'Wir treffen Rob Hol am Seil.',support:'Wir treffen Rob Hall am Seil.',before:'Ich glaube, wir treffen Rob Hall am Seil.',after:'Wie gesagt, wir treffen Rob Hall am Seil.',glossary:'Rob Hall'},
  {primary:'Wir treffen Rob Hol am Seil.',support:'Wir treffen Rob Hall am Seil.',before:'Ich glaube, wir treffen Rob Hall am Seil.',after:'Wie gesagt, wir treffen Rob Hall am Seil.',glossary:'Alias: Rob Hol => Rob Hall\nAlias: Rob Hol => Rob Hill'},
  {primary:'Wir besuchen Schloss Burg am Abend.',support:'Wir besuchen Schloss Berg am Abend.',before:'Ich glaube, wir besuchen Schloss Berg am Abend.',after:'Wie gesagt, wir besuchen Schloss Berg am Abend.'},
  {beforeSupport:'Ich glaube, wir treffen Rob Hol am Seil.'},
  {verified:false},{language:'fr'},{supportTime:8.4},{beforeTime:7.5},{afterTime:25},
  {primary:'Wir Treffen Rob Hol Am Seil.',support:'Wir Treffen Rob Hall Am Seil.',before:'Ich glaube, wir Treffen Rob Hall Am Seil.',after:'Wie gesagt, wir Treffen Rob Hall Am Seil.'},
  {primary:'Wir treffen Herrn Rob Jones am Seil.',support:'Wir treffen Herrn Rob Hall am Seil.'},
 ];
 for(const opts of cases){const f=contextualNameFixture(opts),ctx=decideContextual(f);assert.equal(ctx.corroborated.size,0,JSON.stringify(opts));assert.equal(f.target.text,f.target.primary.text,JSON.stringify(opts));}
});
test('spoken and written DE/EN facts, negation, signs, units and ordinary word joins stay original even with repeated support evidence',()=>{
 const facts=['minus fünf','zwei','drei','fünfundzwanzig','fünfunddreißig','fünf Kilogramm','fünf Gramm','fünf Prozent','fünf Euro','erste','zweite','-5 Grad','keineswegs','mitnichten','unmöglich'];
 for(const fact of facts){const tail=` am Seil ${fact}.`,f=contextualNameFixture({primary:'Wir treffen Herrn Rob Hol'+tail,support:'Wir treffen Herrn Rob Hall'+tail,before:'Ich glaube, wir treffen Herrn Rob Hall'+tail,after:'Wie gesagt, wir treffen Herrn Rob Hall'+tail});assert.equal(decideContextual(f).corroborated.size,0,fact);assert.equal(f.target.text,f.target.primary.text)}
 for(const fact of ['five','four','five kilograms','minus five','first','cannot','hardly','unlikely',"won't"]){const tail=` at the shelter ${fact}.`,f=contextualNameFixture({language:'en',primary:'We meet Mr. Scott Fisher'+tail,support:'We meet Mr. Scott Fischer'+tail,before:'As agreed, we meet Mr. Scott Fischer'+tail,after:'Remember, we meet Mr. Scott Fischer'+tail});assert.equal(decideContextual(f).corroborated.size,0,fact);assert.equal(f.target.text,f.target.primary.text)}
 const edits=[['minus fünf','fünf'],['zwei','drei'],['fünf Kilogramm','fünf Gramm'],['erste','zweite'],['keineswegs',''],['leben','kleben'],['wieder sehen','wiedersehen']];for(const [a,b] of edits){const f=contextualNameFixture({primary:`Wir sprechen über ${a}.`,support:`Wir sprechen über ${b}.`,before:`Ich glaube, wir sprechen über ${b}.`,after:`Wie gesagt, wir sprechen über ${b}.`});decideContextual(f);assert.equal(f.target.text,f.target.primary.text)}
});
test('context evidence is bounded and cannot authorize review, corrected, primary or stale/no-context responses',()=>{
 for(const decision of ['review','corrected','primary']){const f=contextualNameFixture();const ctx=decideContextual(f,decision);assert.equal(ctx.corroborated.size,1);assert.equal(f.target.text,f.target.primary.text);}
 const f=contextualNameFixture(),ctx=decideContextual(f,'support','x'.repeat(990));assert.equal(ctx.corroborated.size,0);assert.equal(ctx.context.length,990);assert.equal(f.target.text,f.target.primary.text);
 const g=contextualNameFixture(),request=M.batchContext('Video title: Fictional',g.result.rows,g.batch);assert.ok(M.validNative({type:'smart_merge',fingerprint:'a'.repeat(32),language:'de',context:request.context,items:g.batch}));assert.ok(M.apply(g.result.rows,g.batch.map(x=>({id:x.id,decision:'support',text:x.support})),g.batch));assert.equal(g.target.text,g.target.primary.text);
});

test('duplicate old-name and surname-only contradictions veto automatic correction even without unique agreement anchors',()=>{
 const p=[row(0,1,'Er wartet hier.'),row(2,3,'Herr hol ist auch dabei.'),row(5,6,'Ich glaube, wir treffen Herrn Rob Hall am Seil.'),row(8,9,'Wir treffen Herrn Rob Hol am Seil.'),row(11,12,'Wie gesagt, wir treffen Herrn Rob Hall am Seil.'),row(13,14,'Herr hol ist auch dabei.'),row(16,17,'Wir bleiben dort.')];
 const s=p.map((r,i)=>i===3?{...r,text:'Wir treffen Herrn Rob Hall am Seil.'}:r);const result=M.plan(p,s,{verified:true,language:'de'}),target=result.rows.find(r=>r.id===3),batch=M.batches(result.rows).flat().filter(x=>x.id===3);assert.equal(target.evidence,undefined);const ctx=M.batchContext('',result.rows,batch);assert.equal(ctx.corroborated.size,0);assert.ok(M.apply(result.rows,batch.map(x=>({id:x.id,decision:'support',text:x.support})),batch,ctx.corroborated));assert.equal(target.text,p[3].text);
});


test('same-key advertised revision receipt changes, never exports token and rejects stale fetched binding',async()=>{
 const fs=require('node:fs'),vm=require('node:vm'),source=fs.readFileSync(require.resolve('../page/smart-merge.js'),'utf8'),origin='https://www.youtube.com',location={origin,pathname:'/watch',href:origin+'/watch?v=fixture'};
 let listener,revision='A',signature='private-token-one',messages=[];
 const player={matches:()=>false,getAudioTrack:()=>({id:'de.1',languageCode:'de'}),getPlayerResponse:()=>({videoDetails:{videoId:'fixture'},captions:{playerCaptionsTracklistRenderer:{captionTracks:[{vssId:'.de',languageCode:'de',baseUrl:origin+'/api/timedtext?v=fixture&lang=de&revision='+revision+'&signature='+signature}]}}})};
 const window={fetch(){assert.fail('observed cache should avoid network')},postMessage(d){messages.push(d)},addEventListener(_,fn){listener=fn}};
 vm.runInNewContext(source,{URL,window,location,AbortController,document:{querySelector:()=>player,addEventListener(){}},setTimeout(){},clearTimeout(){}});
 const send=(dualsub,extra={})=>listener({source:window,origin,data:{dualsub,videoId:'fixture',session:'session',requestId:dualsub,fallback:'de',...extra}});
 const catalog=()=>{send('smart-merge-catalog');return messages.at(-1).tracks[0]};
 const a=catalog();assert.equal(a.bindingRevision,catalog().bindingRevision);assert.ok(!JSON.stringify(messages).includes(signature));
 signature='private-token-two';const auth=catalog();assert.notEqual(auth.bindingRevision,a.bindingRevision);assert.equal(auth.sourceIdentity,a.sourceIdentity);
 revision='B';const b=catalog();assert.notEqual(b.bindingRevision,auth.bindingRevision);assert.equal(b.key,a.key);assert.equal(b.sourceIdentity,a.sourceIdentity);
 const url=new URL(player.getPlayerResponse().captions.playerCaptionsTracklistRenderer.captionTracks[0].baseUrl),proof=window.SubtitleMineCaptionProvenance(url);window.SubtitleMineObserveCaption(url,'validated caption B',proof,1);
 send('smart-merge-fetch',{key:b.key,bindingRevision:b.bindingRevision});await new Promise(r=>setImmediate(r));assert.equal(messages.at(-1).bindingRevision,b.bindingRevision);assert.equal(messages.at(-1).text,'validated caption B');
 revision='A';send('smart-merge-catalog');assert.equal(messages.at(-1).dualsub,'smart-merge-invalidated');assert.ok(!JSON.stringify(messages).includes(signature));
});

test('entire bounded contradiction time window includes four-away, support-only and long overlap; dense windows abstain',()=>{
 const reference=contextualNameFixture().p,targetText=reference[2].text;
 const check=(extra,onlySupport=false)=>{const a=[...reference,...(onlySupport?extra.map(r=>({...r,text:'Unrelated line.'})):extra)].sort((x,y)=>x.start-y.start),b=[...reference.map(r=>r.text===targetText?{...r,text:'Wir treffen Herrn Rob Hall am Seil.'}:r),...extra].sort((x,y)=>x.start-y.start),result=M.plan(a,b,{verified:true,language:'de'}),target=result.rows.find(r=>r.primary?.text===targetText),batch=M.batches(result.rows).flat().filter(x=>x.id===target.id);assert.equal(target.evidence,undefined);assert.equal(M.batchContext('',result.rows,batch).corroborated.size,0)};
 const dense=[row(11.6,11.7,'Ein weiterer Hinweis.'),row(12,12.1,'Ein anderer Hinweis.'),row(12.4,12.5,'Herr hol ist auch dabei.')];check(dense);check(dense,true);
 const long=[row(0,0.5,'Herr hol ist auch dabei.'),row(0.55,0.6,'Hinweis A.'),row(0.65,0.7,'Hinweis B.'),row(0.75,0.8,'Hinweis C.')];check(long);
 check(Array.from({length:140},(_,i)=>row(2.1+i*.019,2.1+i*.019+.012,'Dense '+i+'.')));
});

test('normalized negation and unit words veto contextual names; ordinary contractions are not units',()=>{
 for(const word of ['unmo\u0308glich','ｎｉｃｈｔ','fünf m','Ein Liter']){const tail=' am Seil '+word+'.',f=contextualNameFixture({primary:'Wir treffen Herrn Rob Hol'+tail,support:'Wir treffen Herrn Rob Hall'+tail,before:'Ich glaube, wir treffen Herrn Rob Hall'+tail,after:'Wie gesagt, wir treffen Herrn Rob Hall'+tail});assert.equal(decideContextual(f).corroborated.size,0,word)}
 for(const word of ["won't","won’t","five m","five cm"]){const tail=' at the shelter '+word+'.',f=contextualNameFixture({language:'en',primary:'We meet Mr. Scott Fisher'+tail,support:'We meet Mr. Scott Fischer'+tail,before:'As agreed, we meet Mr. Scott Fischer'+tail,after:'Remember, we meet Mr. Scott Fischer'+tail});assert.equal(decideContextual(f).corroborated.size,0,word)}
 for(const word of ["I'm","I’m"]){const tail=' at the shelter and '+word+' ready.',f=contextualNameFixture({language:'en',primary:'We meet Mr. Scott Fisher'+tail,support:'We meet Mr. Scott Fischer'+tail,before:'As agreed, we meet Mr. Scott Fischer'+tail,after:'Remember, we meet Mr. Scott Fischer'+tail});assert.equal(decideContextual(f).corroborated.size,1,word)}
});


// Synthetic surrounding dialogue and timing reproduce only the supplied
// conflicting cue strings. No private video capture or paid call is needed.
function expansionFixture({primary='Mein Lieblingsmesser.',support='Ah, Nudeln, mein Lieblingsessen.',primaryStart=8.1,primaryEnd=9.1,supportStart=6,supportEnd=8,verified=true,language='de',before='Die Gäste essen heute.',after='Dann räumen wir den Tisch.',supportBefore=before,supportAfter=after,extraPrimary=[],extraSupport=[]}={}){
 const p=[row(1,2,'Wir warten schon.'),row(3,4,before),row(primaryStart,primaryEnd,primary),row(12,13,after),row(15,16,'Der Abend endet.'),...extraPrimary].sort((a,b)=>a.start-b.start);
 const s=[row(1,2,'Wir warten schon.'),row(3,4,supportBefore),{...row(supportStart,supportEnd,support),words:[{text:support,time:supportStart}]},row(12,13,supportAfter),row(15,16,'Der Abend endet.'),...extraSupport].sort((a,b)=>a.start-b.start);
 const result=M.plan(p,s,{verified,language}),target=result.rows.find(x=>x.primary?.text===primary),batch=M.batches(result.rows).flat().filter(x=>x.id===target.id);return {p,s,result,target,batch};
}
function decideExpansion(f,decision='support',base='Video title: Fictional dinner'){
 const context=M.batchContext(base,f.result.rows,f.batch);
 if(f.batch.length)assert.ok(M.apply(f.result.rows,f.batch.map(x=>({id:x.id,decision,text:decision==='support'||decision==='corrected'?x.support:x.primary})),f.batch,context.corroborated,'de'));
 return context;
}
test('exact support expansion reaches AI and renders only once with observed source timing and word anchors',()=>{
 for(const opts of [{},{primaryStart:6,primaryEnd:8},{primaryStart:6.05,primaryEnd:8.05}]){
  const f=expansionFixture(opts),original=f.target.primary;assert.equal(f.target.reason,'source-expansion');assert.equal(f.batch.length,1);assert.deepEqual(M.materialize(f.result.rows).find(r=>r.text===original.text),original);
  const ctx=decideExpansion(f);assert.equal(ctx.corroborated.size,1);assert.match(ctx.context,/Die Gäste essen heute/);assert.equal(f.target.start,6);assert.equal(f.target.end,8);
  const result=M.materialize(f.result.rows);assert.equal(result.filter(r=>r.text.includes('Lieblingsessen')).length,1);assert.equal(result.filter(r=>r.text.includes('Lieblingsmesser')).length,0);assert.deepEqual(result.find(r=>r.text.includes('Lieblingsessen')),f.s[2]);assert.equal(f.target.review,undefined);
 }
});
test('source expansion fails closed: ambiguous neighboring dialogue, unsupported timing or facts',()=>{
 const cases=[{verified:false},{language:'fr'},{primaryStart:8.26},{supportStart:9.2,supportEnd:11.2},{supportStart:4.2,supportEnd:8},{supportBefore:'Die Gäste gehen heute.'},{supportAfter:'Dann schlafen wir.'},
 {primary:'Ah, Messer, mein Lieblingsmesser.'},{primary:'Mein Lieblingsmesser?'},{support:'Ah, Nudeln, mein Lieblingsessen!'},{primary:'Sie Lieblingsmesser.',support:'Ah, Nudeln, sie Lieblingsessen.'},{support:'Ah, Nudeln, dein Lieblingsessen.'},{support:'Ah, Nudeln, mein Lieblingsauto.'},{support:'Ja, genau, mein Lieblingsessen.',before:'Das Messer schneidet wirklich gut.',after:'Jetzt fehlt noch die Gabel.'},{support:'Ah, Nudeln, mein Lieblingsessen.',before:'Das Messer schneidet wirklich gut.'},{primary:'Mein Lieblingsgewicht.',support:'Ah, Nudeln, mein Lieblingsgericht.',before:'Das Gewicht ist wichtig bei der Waage.',after:'Die Waage zeigt mein ideales Gewicht.'},{support:'Heute habe ich mein Lieblingsessen.'},{support:'Ah, fünf Nudeln, mein Lieblingsessen.'},{support:'Nicht mein Lieblingsessen.'},{support:'Ah, Nudeln, mein Lieblingsessen. Nicht.'},
 {extraPrimary:[row(4.5,5,'Hier noch ein Satz.')]},{extraSupport:[row(4.5,5,'Hier noch ein Satz.')]},{extraPrimary:[row(2.2,7,'Überlappender Satz.')]},
 {before:'Das Lieblingsmesser war hier.'},{after:'Das Lieblingsessen war lecker.'},{support:'Ah, Nudeln, mein Lieblingsessen.',extraSupport:[row(4.5,5,'Mein Lieblingsessen schon.')]}];
 for(const opts of cases){const f=expansionFixture(opts),original=f.target.primary.text;assert.equal(f.target.reason==='source-expansion',false,JSON.stringify(opts));decideExpansion(f);assert.equal(f.target.text,original,JSON.stringify(opts))}
 for(const decision of ['review','primary','corrected']){const f=expansionFixture();decideExpansion(f,decision);assert.equal(f.target.text,f.target.primary.text);assert.equal(f.target.start,8.1)}
 const over=expansionFixture();assert.equal(decideExpansion(over,'support','x'.repeat(990)).corroborated.size,0);assert.equal(over.target.text,over.target.primary.text);
});
test('absent-support AI correction is optional only for one alphabetic edit in DE/EN',()=>{
 for(const [a,b,language,allowed] of [['Wir haben viel gelerent.','Wir haben viel gelernt.','de',true],['He was readdy.','He was ready.','en',true],['Wir haben viel gelerent.','Wir haben viel gelernt.','fr',false],['Wir haben viel gelerent.','Wir  haben viel gelernt.','de',false],['Wir haben viel gelerent.','Wir haben viel gelernt!','de',false],['Wir haben viel gelerent.','Wir haben viel Gelernt.','de',false],['Wir essen Oma.','Wir essen, Oma.','de',false],['Minus füfn.','Minus fünf.','de',false],['Wir sind unmöglih.','Wir sind unmöglich.','de',false],['Nein, wir leben.','Nein, wir kleben.','de',false],['Mein Lieblingsmesser.','Ah, Nudeln, mein Lieblingsessen.','de',false]]){
  const p=M.plan([row(1,2,a)],[],{language}),batch=M.batches(p.rows,true)[0];assert.ok(M.apply(p.rows,[{id:0,decision:'corrected',text:b}],batch,new Set(),language));assert.equal(p.rows[0].text,a);assert.equal(M.actionableReview(p.rows[0]),allowed,JSON.stringify([a,b]));if(allowed)assert.equal(p.rows[0].review.proposal,b);
 }
});

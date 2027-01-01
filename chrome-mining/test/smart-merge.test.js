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
 const ambiguous=M.plan(a,[row(1,3,'A substantially different caption.')]);assert.ok(ambiguous.rows[0].review);assert.deepEqual(M.materialize(ambiguous.rows),a);
 const duplicate=M.plan([row(1,3,'Ich warte hier.'),row(1.15,3.15,'Ich warte hier.')],[]);assert.equal(duplicate.rows.length,1);assert.equal(duplicate.rows[0].end,3);
});
test('AI decisions preserve factual differences and reject invented or malformed result without partial edits',()=>{
 const a=[row(1,2,'viel gelerent.'),row(2,3,'Wir kommen am Nordtor.'),row(3,4,'12 Freunde.'),row(4,5,'Frau Winterfeld.')];
 const b=[row(1,2,'viel gelernt.'),row(2,3,'Wir kommen am Osttor.'),row(3,4,'13 Freunde.'),row(4,5,'Frau Winterfels.')];
 const p=M.plan(a,b),batch=M.batches(p.rows)[0];assert.equal(batch.length,4);
 const response=batch.map(x=>({id:x.id,decision:'support',text:x.support}));assert.equal(M.apply(p.rows,response,batch),true);assert.equal(p.rows[0].text,'viel gelernt.');assert.equal(p.rows[1].text,a[1].text);assert.ok(p.rows[1].review);assert.equal(p.rows[2].text,a[2].text);assert.ok(p.rows[3].review);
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

const test=require('node:test'),assert=require('node:assert/strict');require('../data/smart-merge.js');require('../data/smart-merge-cache.js');const M=SubtitleMineSmartMerge,C=SubtitleMineSmartMergeCache;
const row=(start,end,text)=>({start,end,text});
function targetFixture({split=true,drift=0,number=false,competing=false,after=true}={}){
 const p=[row(1,2,'Wir warten schon.'),row(5,6,'Das Essen ist fertig.'),{...row(8,9.2,number?'Wir haben fünf Teller.':'Mein Lieblingsmesser.'),words:[{text:'Mein',time:8}]},row(11,12,'Wir gehen nach Hause.'),row(15,16,'Der Abend endet.')];
 const s=[p[0],p[1],...(number?[row(7.5,9,'Wir haben sechs Teller.')]:split?[row(7.28+drift,7.93+drift,'Ah, Nudeln,'),row(7.98+drift,8.99+drift,'mein Lieblingsessen.')]:[row(7.28+drift,8.99+drift,'Ah, Nudeln, mein Lieblingsessen.')]),...(after?[p[3]]:[row(11,12,'Ich komme später.')]),p[4]];
 if(competing)s.splice(2,0,row(6.7,7.1,'Mein Lieblingsessen.'));
 return {p,s:s.sort((a,b)=>a.start-b.start)};
}
function pick(p,s,opts={}){const result=M.plan(p,s,{verified:true,language:'de'}),target=result.rows.find(r=>r.id===2),batch=M.batches(result.rows).flat().filter(x=>x.id===2),context=M.batchContext(opts.noContext?'x'.repeat(999):'',result.rows,batch);if(batch.length)assert.ok(M.apply(result.rows,batch.map(x=>({id:x.id,decision:opts.decision||'support',text:opts.decision==='primary'||opts.decision==='review'?x.primary:x.support})),batch,context.corroborated,'de'));return {result,target,batch,context};}
test('sequence-first: exact supplied conflict, staggered split support reaches AI and renders once without invented times',()=>{
 for(const split of [true,false]){const {p,s}=targetFixture({split}),aligned=M.sequenceAlignment(p,s),group=aligned.pairs.find(x=>x.i===2);assert.equal(group.k,1);assert.equal(group.l,split?2:1);assert.equal(group.support,'Ah, Nudeln, mein Lieblingsessen.');const {result,target,batch,context}=pick(p,s);assert.equal(batch.length,1);assert.equal(context.corroborated.size,1);assert.equal(target.text,group.support);const actual=M.materialize(result.rows);assert.equal(actual.filter(x=>x.text===group.support).length,1);assert.equal(actual.some(x=>x.text==='Mein Lieblingsmesser.'),false);const r=actual.find(x=>x.text===group.support);assert.equal(r.start,p[2].start);assert.equal(r.end,p[2].end);assert.equal(r.words,undefined);const saved={key:'0'.repeat(64),fingerprint:'1'.repeat(32),lang:'de',rows:result.rows,limited:false},cached=C.encode(saved);assert.ok(cached);assert.deepEqual(M.materialize(C.decode(cached,{key:saved.key,fingerprint:saved.fingerprint}).rows),actual)}
});
test('sequence evidence: exact native source, context and factual integrity remain mandatory',()=>{
 for(const opts of [{decision:'primary'},{decision:'review'},{decision:'corrected'},{noContext:true}]){const {p,s}=targetFixture();const r=pick(p,s,opts).target;assert.equal(r.text,p[2].text)}
 for(const opts of [{number:true},{competing:true},{drift:3.2}]){const {p,s}=targetFixture(opts);assert.equal(pick(p,s).target.text,p[2].text)}
});
test('sequence ownership: omitted primary, unrelated inserted source, repeated anchors and grouped splits',()=>{
 const p=[row(1,2,'Wiederholen wir den Text.'),row(3,4,'Die erste Zeile ist hier.'),row(5,6,'Dieser Satz fehlt.'),row(7,8,'Wir lesen die zweite Zeile.'),row(9,10,'Wiederholen wir den Text.'),row(11,12,'Ein Satz besteht'),row(12,13,'aus mehreren Wörtern.'),row(15,16,'Jetzt sind wir fertig.')];
 const s=[p[0],p[1],row(5,6,'Unabhängige eingeblendete Bildbeschreibung.'),p[3],p[4],row(11,13,'Ein Satz besteht aus mehreren Wörtern.'),p[7]];
 const align=M.sequenceAlignment(p,s),usedA=new Set(),usedB=new Set();for(const q of align.pairs){for(let i=q.i;i<q.i+q.k;i++){assert(!usedA.has(i));usedA.add(i)}for(let j=q.j;j<q.j+q.l;j++){assert(!usedB.has(j));usedB.add(j)}}
 assert.ok(align.pairs.some(q=>q.i===2&&!q.l));assert.ok(align.pairs.some(q=>q.j===2&&!q.k));const group=align.pairs.find(q=>q.i===5);assert.equal(group.k,2);assert.equal(group.l,1);
 const plan=M.plan(p,s,{verified:true,language:'de'});assert.equal(plan.rows[2].support,'');assert.deepEqual(M.materialize(plan.rows),p);assert.equal(plan.rows[5].support,'Ein Satz besteht');assert.equal(plan.rows[6].support,'aus mehreren Wörtern.');assert.equal(M.batches(plan.rows).length,0);
 const wrong=s.map((r,i)=>i===5?{...r,text:'Ein Satz besteht aus mehreren Zeichen.'}:r);const uncertain=M.plan(p,wrong,{verified:true,language:'de'});assert.equal(uncertain.rows[5].support,'');assert.equal(uncertain.rows[6].support,'');assert.deepEqual(M.materialize(uncertain.rows),p);
});
test('sequence bounded abstention does not resurrect timing-only candidates on repeated dense tracks',()=>{
 const p=Array.from({length:6000},(_,i)=>row(i,i+.9,'Wir haben alles vorbereitet.')),s=p.map((r,i)=>i===3000?{...r,text:'Wir haben alles bearbeitet.'}:r);const aligned=M.sequenceAlignment(p,s);assert.equal(aligned.skipped,1);assert.equal(aligned.cells,0);assert.equal(aligned.pairs.length,0);const plan=M.plan(p,s,{verified:true,language:'de'});assert.equal(M.batches(plan.rows).length,0);assert.deepEqual(M.materialize(plan.rows),p);
});
test('safe general sequence lexical evidence is not limited to names or compounds',()=>{
 for(const [a,b,before,after,accept] of [
 ['Wir gehen heute Abend gemeinsam','Wir gehen heute Abend gemeinsam weiter spazieren.','Das Wetter ist schön.','Wir ziehen uns an.',true],
 ['Wir gehen heute Abend gemeinsam','Wir gehen heute Abend gemeinsam mit Peter.','Das Wetter ist schön.','Wir ziehen uns an.',false],
 ['Wir haben uns unentschlosssen gefühlt.','Wir haben uns unentschlossen gefühlt.','Wir waren wirklich unentschlossen.','Noch immer unentschlossen.',true],
 ['Wir wollen lieber leben.','Wir wollen lieber kleben.','Wir wollen lieber kleben.','Wie gesagt, wir wollen lieber kleben.',false]]){
  const p=[row(1,2,'Das ist der Anfang.'),row(5,6,before),row(8,9.2,a),row(11,12,after),row(15,16,'Das ist das Ende.')],s=p.map((r,i)=>i===2?{...r,text:b}:r);const r=pick(p,s).target;assert.equal(r.text,accept?b:a,a+' / '+b);
 }
});


test('rolling source boundaries and already displayed leading/trailing words are not silently duplicated',()=>{
 const overlap=targetFixture();overlap.s[2]=row(7.28,8.2,'Ah, Nudeln,');overlap.s[3]=row(7.98,8.99,'Nudeln, mein Lieblingsessen.');const aligned=M.sequenceAlignment(overlap.p,overlap.s);assert.ok(!aligned.pairs.some(q=>q.support?.includes('Nudeln, Nudeln,')));assert.equal(pick(overlap.p,overlap.s).target.text,overlap.p[2].text);
 const prefix=targetFixture();prefix.p[1]=row(5,6,'Ah, Nudeln,');prefix.s[1]=prefix.p[1];assert.equal(pick(prefix.p,prefix.s).target.text,prefix.p[2].text);
 const a=[row(1,2,'Das ist der Anfang.'),row(5,6,'Das Wetter ist schön.'),row(8,9.2,'Wir gehen heute Abend gemeinsam'),row(11,12,'weiter spazieren.'),row(15,16,'Das ist das Ende.')],b=a.map((r,i)=>i===2?{...r,text:'Wir gehen heute Abend gemeinsam weiter spazieren.'}:r);assert.equal(pick(a,b).target.text,a[2].text);
});


test('multi-cue neighboring expansion words remain original across consecutive subtitle boundaries',()=>{
 function applyExact(primary,support,targetText){
  const plan=M.plan(primary,support,{verified:true,language:'de'}),target=plan.rows.find(r=>r.primary?.text===targetText);assert.ok(target);
  const batch=M.batches(plan.rows).flat().filter(x=>x.id===target.id),context=M.batchContext('',plan.rows,batch);assert.equal(batch.length,1);
  assert.ok(M.apply(plan.rows,[{id:target.id,decision:'support',text:target.support}],batch,context.corroborated,'de'));
  return {target,rendered:M.materialize(plan.rows),context};
 }
 const target='Wir gehen heute Abend gemeinsam',full=target+' weiter spazieren.';
 const base=[row(1,2,'Das ist der Anfang.'),row(5,6,'Das Wetter ist schön.'),row(8,9.2,target),row(11,11.4,'weiter'),row(11.5,12,'spazieren.'),row(15,16,'Das ist das Ende.')];
 const fullSupport=base.map((r,i)=>i===2?{...r,text:full}:r);
 const a=applyExact(base,fullSupport,target);assert.equal(a.target.text,target);assert.equal(a.context.corroborated.size,0);assert.deepEqual(a.rendered,base);
 // The next two words are still outside the selected two-cue support span;
 // do not mistake the second selected fragment for a neighboring cue.
 const splitSupport=[...base.slice(0,2),row(7.7,8.2,'Wir gehen heute'),row(8.3,9.2,'Abend gemeinsam weiter spazieren.'),...base.slice(3)];
 const b=applyExact(base,splitSupport,target);assert.equal(b.target.support,full);assert.equal(b.target.text,target);assert.deepEqual(b.rendered,base);
 // Check the supporting side independently: genuinely unmatched following
 // source gaps are displayed once, but are not copied again into the target.
 const noPrimaryNeighbors=base.filter((_,i)=>i!==3&&i!==4),supportOnly=applyExact(noPrimaryNeighbors,splitSupport,target);assert.equal(supportOnly.target.text,target);assert.equal(supportOnly.context.corroborated.size,0);assert.equal(supportOnly.rendered.filter(r=>r.text==='weiter').length,1);assert.equal(supportOnly.rendered.filter(r=>r.text==='spazieren.').length,1);
 const genuineSplit=splitSupport.filter((_,i)=>i!==4&&i!==5);assert.equal(applyExact(noPrimaryNeighbors,genuineSplit,target).target.text,full);
 // Symmetric leading text can be split across the preceding two cues.
 const short='Mein Lieblingsmesser.',expanded='Ah, Nudeln, mein Lieblingsessen.';
 const preceding=[row(1,2,'Das ist der Anfang.'),row(5,5.3,'Ah,'),row(5.4,6,'Nudeln,'),row(8,9.2,short),row(11,12,'Wir gehen nach Hause.'),row(15,16,'Das ist das Ende.')];
 const supportPrefix=preceding.map((r,i)=>i===3?{...r,text:expanded}:r);
 const c=applyExact(preceding,supportPrefix,short);assert.equal(c.target.text,short);assert.equal(c.context.corroborated.size,0);assert.deepEqual(c.rendered,preceding);
 // A pause inside the neighboring phrase is still the same split stream;
 // subtitle timing is not exact, and the 10s local evidence bound covers it.
 const paused=base.map((r,i)=>i===4?row(13.5,14,'spazieren.'):r),pausedSupport=paused.map((r,i)=>i===2?{...r,text:full}:r);
 assert.equal(applyExact(paused,pausedSupport,target).target.text,target);
 // The final long word alone is a meaningful partial duplicate. A lone
 // short partial token should not block an otherwise legitimate expansion.
 const partial=base.filter((_,i)=>i!==3),partialSupport=partial.map((r,i)=>i===2?{...r,text:full}:r);assert.equal(applyExact(partial,partialSupport,target).target.text,target);
 // Partial mismatch, a completed sentence boundary, or a match outside the
 // bounded local window must not veto an otherwise legitimate expansion.
 const separate=base.map((r,i)=>i===3?{...r,text:'weiter.'}:r),different=base.map((r,i)=>i===4?{...r,text:'arbeiten.'}:r),distant=base.map((r,i)=>i===4?row(21,22,'spazieren.'):i===5?row(24,25,r.text):r);
 const shortPartial=base.filter((_,i)=>i!==3).map((r,i)=>i===3?{...r,text:'da.'}:r),shortSupport=shortPartial.map((r,i)=>i===2?{...r,text:target+' gleich da.'}:r);assert.equal(applyExact(shortPartial,shortSupport,target).target.text,target+' gleich da.');
 for(const p of [separate,different,distant]){const s=p.map((r,i)=>i===2?{...r,text:full}:r);const result=applyExact(p,s,target);assert.equal(result.target.text,full,JSON.stringify(p.slice(3,5)));}
});


test('verified sequence review includes balanced immediate source dialogue and objective cue coverage',()=>{
 // User-reported conflicting strings/timing; all surrounding dialogue below
 // is synthetic. The primary next cue starts 10.7s later, while the other
 // source has two separate cues ending before it resumes.
 const target='Mein Lieblingsmesser.',support='Ah, Nudeln, mein Lieblingsessen.';
 const a=[row(1249,1250,'Wir warten schon auf dich.'),row(1255,1256,'Ich komme gleich.'),row(1258.17,1259.19,'Hast du deine Tasche?'),row(1260.37,1261.45,target),row(1272.15,1273.35,'Das ist sehr überraschend.'),row(1273.91,1274.69,'Komm doch her!'),row(1276.4,1277.4,'Alles in Ordnung.'),row(1280,1281,'Wir sehen uns morgen.')];
 const b=[a[0],a[1],row(1258.605,1260.105,'Hast du deine Tasche?'),row(1260.105,1263.505,support),row(1268.505,1269.905,'Da ist ja jemand!'),row(1269.905,1270.805,'Moment mal.'),row(1272.1,1273.3,'Das finde ich merkwürdig.'),row(1274,1274.7,'Oh, hallo!'),a[6],a[7]];
 const plan=M.plan(a,b,{verified:true,language:'de'}),r=plan.rows.find(x=>x.primary?.text===target),all=M.batches(plan.rows),batch=all.find(items=>items.some(x=>x.id===r.id));
 assert.ok(batch);assert.equal(r.support,support);assert.ok(r.evidence);assert.equal(r.evidence.before,'Hast du deine Tasche?');assert.equal(r.evidence.after,'Alles in Ordnung.');assert.equal(r.evidence.notes.length,2);
 const context=M.batchContext('Video title: Fictional',plan.rows,batch);assert.ok(context.corroborated.has(r.id));assert.match(context.context,/Separate next cues \(start offsets from candidate end\): primary \+10\.7s \["Das ist sehr überraschend\.","Komm doch her!"\]; support \+5s \["Da ist ja jemand!","Moment mal\."\]\. 2 shown support cues end before the other track's next cue\./);
 assert.match(context.context,/Separate previous cues \(oldest first\): primary \["Ich komme gleich\."\]; support \["Ich komme gleich\."\]/);
 assert.ok(context.context.indexOf('Agreed nearby item '+r.id)<context.context.indexOf('Nearby source item '+r.id));assert.ok(M.validNative({type:'smart_merge',fingerprint:'a'.repeat(32),language:'de',context:context.context,items:batch}));
 const stripped=plan.rows.map(r=>({...r,...(r.evidence?{evidence:{before:r.evidence.before,after:r.evidence.after}}:{})}));assert.deepEqual(M.batches(stripped),all);
 assert.ok(M.apply(plan.rows,batch.map(x=>({id:x.id,decision:x.id===r.id?'support':'primary',text:x.id===r.id?x.support:x.primary})),batch,context.corroborated,'de'));assert.equal(r.text,support);
 const saved=C.encode({key:'0'.repeat(64),fingerprint:'1'.repeat(32),lang:'de',rows:plan.rows,limited:false});assert.ok(saved);assert.equal(JSON.stringify(saved).includes('Separate next cues'),false);assert.equal(JSON.stringify(saved).includes('"notes"'),false);
 const unverified=M.plan(a,b,{verified:false,language:'de'}),u=unverified.rows.find(x=>x.primary?.text===target);assert.equal(u.evidence,undefined);
 const facts=M.plan(a,b.map((r,i)=>i===3?{...r,text:'Ah, fünf Nudeln, mein Lieblingsessen.'}:r),{verified:true,language:'de'}),fact=facts.rows.find(x=>x.primary?.text===target);assert.equal(fact.evidence,undefined);
});
test('optional source notes never displace required corroboration or change combined request caps',()=>{
 const evidence=(id)=>({before:`Agreed before item ${id}.`,after:`Agreed after item ${id}.`,notes:['x'.repeat(200),'y'.repeat(120)]});
 const rows=[{id:0,evidence:evidence(0)},{id:1,evidence:evidence(1)}],bare=rows.map(r=>({id:r.id,evidence:{before:r.evidence.before,after:r.evidence.after}}));
 const simple=rows.map(r=>({id:r.id,primary:'Original.',support:'Alternative.'})),large=rows.map(r=>({id:r.id,primary:'a'.repeat(1200),support:'b'.repeat(1200)}));
 for(const [base,batch] of [['x'.repeat(620),simple],['x'.repeat(440),large],['x'.repeat(995),simple],['',simple]]){
  const required=M.batchContext(base,bare,batch),rich=M.batchContext(base,rows,batch);assert.deepEqual([...rich.corroborated],[...required.corroborated]);assert.ok(rich.context.startsWith(required.context));assert.ok(rich.context.length<=1000);assert.ok(rich.context.length+batch.reduce((n,r)=>n+r.primary.length+r.support.length,0)<=6000);
  assert.ok(M.validNative({type:'smart_merge',fingerprint:'a'.repeat(32),language:'de',context:rich.context,items:batch}));
  if(!required.corroborated.size)assert.equal(rich.context,required.context);
 }
 const open=M.batchContext('',rows,simple);assert.match(open.context,/Nearby source item 0/);assert.match(open.context,/Nearby source item 1/);
});


test('optional context is pruned first to preserve the existing review checkpoint budget',()=>{
 require('../data/smart-merge-ui.js');const U=SubtitleMineSmartMergeUI;
 const rows=[0,1,2].map(id=>({id,primary:{text:'Original.'},support:'Alternative.',text:'Original.',evidence:{before:'Known before.',after:'Known after.',notes:['x'.repeat(100)]}}));
 const mandatory=rows.map(r=>({...r,evidence:{before:r.evidence.before,after:r.evidence.after}})),baseline=U.boundedReviewChars(mandatory);
 assert.equal(U.boundedReviewChars(rows,baseline+200),baseline+200);assert.equal(rows.filter(r=>r.evidence.notes).length,2);
 assert.equal(U.boundedReviewChars(rows,baseline),baseline);assert.equal(rows.filter(r=>r.evidence.notes).length,0);
 assert.deepEqual(rows.map(r=>r.evidence),mandatory.map(r=>r.evidence));assert.deepEqual(rows.map(r=>r.support),mandatory.map(r=>r.support));
 assert.equal(U.boundedReviewChars(rows,baseline-1),baseline); // mandatory plan cannot be changed to force resumability
});

const test=require('node:test'),assert=require('node:assert/strict');require('../data/smart-merge.js');require('../data/smart-merge-cache.js');const C=SubtitleMineSmartMergeCache,M=SubtitleMineSmartMerge;
const fp='a'.repeat(32),id=n=>n.toString(16).padStart(64,'0'),row=(start,end,text)=>({start,end,text,words:null});
function result(n=0){return {lang:'de',lowConfidence:false,rows:[{id:n,...row(1,2,'Wir lernen Deutsch.'),review:null}]}}
function fake({quota=10*1024*1024,other=0,fail=false}={}){let value;const clone=x=>x===undefined?undefined:structuredClone(x);return {QUOTA_BYTES:quota,get:async()=>{if(fail)throw Error('disabled');return {[C.storageKey]:clone(value)}},getBytesInUse:async k=>(k===null?other:0)+(value?Buffer.byteLength(JSON.stringify(value))+C.storageKey.length:0),set:async items=>{if(fail)throw Error('disabled');value=clone(items[C.storageKey])},peek:()=>clone(value),inject:x=>{value=clone(x)}}}
test('only resulting cues and necessary review evidence are serialized; roundtrip timing and choices',()=>{
 const raw={start:1,end:3,text:'Wir gelerent.',words:[{text:'Wir',time:1},{text:'gelerent.',time:2}]};
 const reviewPrimary={start:4,end:5,text:'Am Nordtor.'};
 const saved={key:id(1),fingerprint:fp,label:'private_filename.srt',lang:'de',limited:false,lowConfidence:false,rows:[{id:0,start:1,end:3,primary:raw,support:'Wir gelernt.',text:'Wir gelernt.'},{id:1,start:4,end:5,primary:reviewPrimary,support:'Am Osttor.',text:'Am Osttor.',review:{proposal:'Am Nordtor.',reason:'Uncertain',resolved:true}}]};
 const encoded=C.encode(saved);assert.ok(encoded);const json=JSON.stringify(encoded);assert.ok(!json.includes('private_filename'));assert.ok(!json.includes('gelerent'));assert.ok(json.includes('Nordtor'));
 const decoded=C.decode(encoded,{key:saved.key,fingerprint:fp});assert.deepEqual(M.materialize(decoded.rows),M.materialize(saved.rows));assert.equal(decoded.rows[1].review.resolved,true);assert.equal(decoded.rows[1].primary.text,'Am Nordtor.');
 assert.equal(C.encode({...saved,limited:true}),null);const unsafe={...saved,rows:[{id:0,start:1,end:3,text:'Bad timing.',primary:{start:1,end:3,text:'Bad timing.',words:[{text:'Bad',time:NaN}]},support:''}]};assert.equal(C.encode(unsafe),null);
});
test('invalid persisted rows, unsupported language, duplicate IDs and stale schema are rejected',async()=>{
 assert.equal(C.validResult({...result(),lang:'zz'}),false);assert.equal(C.validResult({...result(),rows:[{...result().rows[0],start:3}]}),false);assert.equal(C.validResult({...result(),rows:[result().rows[0],result().rows[0]]}),false);
 assert.equal(C.validResult({...result(),rows:[{...result().rows[0],review:{primary:{text:'Different.',words:null},support:'',proposal:'',reason:'',resolved:false}}]}),false);
 const s=fake(),c=C.create(s,()=>1000);s.inject({version:999,clearToken:'0',entries:[{key:id(1),fingerprint:fp,created:10,used:10,result:result()}]});assert.equal((await c.get(id(1),fp,'de')).status,'miss');assert.equal(s.peek().version,1);
});
test('bounded LRU, strict fingerprint/language and creation TTL independent of access',async()=>{
 let now=1000;const s=fake(),c=C.create(s,()=>now,()=> 'clear-token');const token=(await c.get(id(0),fp,'de')).clearToken;
 for(let i=1;i<=6;i++){now++;assert.equal((await c.put(id(i),fp,result(i),token)).status,'ok')}
 now++;assert.equal((await c.get(id(1),fp,'de')).status,'ok');now++;assert.equal((await c.put(id(7),fp,result(7),token)).status,'ok');assert.equal((await c.get(id(2),fp,'de')).status,'miss');assert.equal((await c.get(id(1),'b'.repeat(32),'de')).status,'miss');assert.equal((await c.get(id(1),fp,'en')).status,'miss');assert.equal(s.peek().entries.length,C.maxEntries);
 now=1001+C.ttl+1;assert.equal((await c.get(id(1),fp,'de')).status,'miss');
});
test('quota preserves unrelated settings, clear token rejects late writer, serialized concurrent writes survive',async()=>{
 let now=1000;const s=fake(),c=C.create(s,()=>++now,()=> 'clear-token');const token=(await c.get(id(0),fp,'de')).clearToken;
 await Promise.all([c.put(id(1),fp,result(1),token),c.put(id(2),fp,result(2),token)]);assert.equal(s.peek().entries.length,2);
 const cleared=await c.clear();assert.equal(cleared.status,'ok');assert.equal((await c.put(id(3),fp,result(3),token)).status,'cache_cleared');assert.equal(s.peek().entries.length,0);
 const low=fake({quota:200000,other:150000}),lc=C.create(low,()=>now);assert.equal((await lc.put(id(1),fp,result(), '0')).status,'cache_unavailable');assert.equal(low.peek(),undefined);
 const q=fake({quota:70000}),qc=C.create(q,()=>++now);for(let i=1;i<=6;i++)await qc.put(id(i),fp,{lang:'de',lowConfidence:false,rows:[{id:0,...row(1,2,'x'.repeat(1000)),review:null}]},'0');assert.ok(q.peek().entries.length<6);assert.ok(Buffer.byteLength(JSON.stringify(q.peek()))<70000-65536);
 assert.equal((await C.create(fake({fail:true})).get(id(1),fp,'de')).status,'cache_unavailable');
});

test('legacy 629 non-actionable reviews migrate under the same cache key, preserving resolved manual edits',async()=>{
 const now=1000,s=fake(),c=C.create(s,()=>now),entry=result();entry.rows=Array.from({length:630},(_,i)=>({id:i,...row(i*2+1,i*2+2,'Original text.'),review:{primary:{text:'Original text.',words:null},support:'',proposal:'',reason:'Supporting text spans several primary chunks; boundaries are ambiguous. Keep the original or edit after listening.',resolved:false}}));
 const last=entry.rows.at(-1);last.review={primary:{text:'Original text.',words:null},support:'New text.',proposal:'New text.',reason:'Uncertain',resolved:true};last.text='Manually saved.';
 assert.equal((await c.put(id(1),fp,entry,'0')).status,'ok');const retrieved=await c.get(id(1),fp,'de');assert.equal(retrieved.status,'ok');assert.equal(retrieved.entry.result.rows.filter(r=>r.review&&!r.review.resolved).length,0);assert.equal(s.peek().entries[0].result.rows.filter(r=>r.review).length,1);
 const decoded=C.decode(retrieved.entry.result,{key:id(1),fingerprint:fp});assert.equal(decoded.rows.at(-1).review.resolved,true);assert.equal(decoded.rows.at(-1).text,'Manually saved.');assert.equal(M.materialize(decoded.rows).length,630);assert.deepEqual(retrieved.entry.result.rows.map(({review,...r})=>r),entry.rows.map(({review,...r})=>r));
});

test('cache migration retains meaningful punctuation, case and AI-rejected source alternatives',async()=>{
 const now=1000,s=fake(),c=C.create(s,()=>now),entry=result();
 const pairs=[
  ['Wir essen Oma.','Wir essen, Oma.','Choose the source or edit after listening.'],
  ['Wir sehen sie morgen.','Wir sehen Sie morgen.','Choose the source or edit after listening.'],
  ['Wir fahren zum Nordtor.','Wir fahren zum Osttor.','Sources differ in meaning; original retained.'],
  ['Café heute.','Cafe\u0301 heute.','Choose the source or edit after listening.']
 ];
 entry.rows=pairs.map(([a,b,reason],i)=>({id:i,...row(i*2+1,i*2+2,a),review:{primary:{text:a,words:null},support:b,proposal:reason.startsWith('Sources differ')?a:b,reason,resolved:false}}));
 assert.equal((await c.put(id(2),fp,entry,'0')).status,'ok');
 const loaded=await c.get(id(2),fp,'de');assert.equal(loaded.status,'ok');
 for(const stored of [loaded.entry.result,s.peek().entries[0].result]){
   assert.deepEqual(stored.rows.slice(0,3).map(r=>r.review.support),pairs.slice(0,3).map(x=>x[1]));assert.equal(stored.rows[3].review,null);
 }
 const decoded=C.decode(loaded.entry.result,{key:id(2),fingerprint:fp});
 assert.deepEqual(M.materialize(decoded.rows).map(r=>r.text),pairs.map(x=>x[0]));
 assert.equal(decoded.rows.filter(M.actionableReview).length,3);
 assert.deepEqual(C.encode(decoded),loaded.entry.result);
});


test('expanded source timing persists for accepted output and optional compare or keep-original after reload',()=>{
 const primary={start:8.1,end:9.1,text:'Mein Lieblingsmesser.',words:[{text:'Mein',time:8.1},{text:'Lieblingsmesser.',time:8.4}]},supportRow={start:6,end:8,text:'Ah, Nudeln, mein Lieblingsessen.',words:[{text:'Ah, Nudeln,',time:6},{text:'mein Lieblingsessen.',time:7}]};
 const r={id:1,start:primary.start,end:primary.end,text:primary.text,primary,support:supportRow.text,supportRow,reason:'source-expansion',review:{proposal:supportRow.text,reason:'Optional',resolved:false}};
 const saved={key:id(10),fingerprint:fp,lang:'de',rows:[{id:0,start:3,end:4,text:'Wir warten.',primary:{start:3,end:4,text:'Wir warten.'},support:''},r],lowConfidence:false,limited:false};
 const original=C.encode(saved);assert.ok(original);let decoded=C.decode(original,{key:saved.key,fingerprint:fp});assert.deepEqual(M.materialize(decoded.rows)[1],primary);const restored=decoded.rows[1];assert.deepEqual(restored.supportRow,supportRow);
 M.setRowText(restored,supportRow.text);restored.review.resolved=true;assert.deepEqual(M.materialize(decoded.rows)[1],supportRow);const accepted=C.encode(decoded);assert.ok(accepted);assert.equal(accepted.rows[1].start,6);
 decoded=C.decode(accepted,{key:saved.key,fingerprint:fp});assert.deepEqual(M.materialize(decoded.rows)[1],supportRow);M.setRowText(decoded.rows[1],primary.text);assert.deepEqual(M.materialize(decoded.rows)[1],primary);assert.ok(C.encode(decoded));
 M.setRowText(decoded.rows[1],supportRow.text);delete decoded.rows[1].review;const automated=C.encode(decoded);assert.ok(automated);assert.deepEqual(M.materialize(C.decode(automated,{key:saved.key,fingerprint:fp}).rows)[1],supportRow);
 const bad=structuredClone(original);bad.rows[1].review.timing.supportEnd=7;assert.equal(C.validResult(bad),false);bad.rows[1].review.timing.supportEnd=8;bad.rows[1].start=6;assert.equal(C.validResult(bad),false);
 const overlap=structuredClone(original);overlap.rows[0].end=6.01;assert.equal(C.validResult(overlap),false);
 const next=structuredClone(original);next.rows.push({id:2,start:9,end:10,text:'Noch ein Satz.',words:null,review:null});assert.equal(C.validResult(next),false);
});

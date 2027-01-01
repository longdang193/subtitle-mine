const test=require('node:test'),assert=require('node:assert/strict');
require('../data/smart-merge.js');require('../data/smart-merge-cache.js');require('../data/smart-merge-ui.js');
const M=SubtitleMineSmartMerge,C=SubtitleMineSmartMergeCache,U=SubtitleMineSmartMergeUI;
const row=(start,end,text)=>({start,end,text}),fp='1'.repeat(32),key='0'.repeat(64);
function density(anchored=true){
 const repeated=Array.from({length:6000},(_,i)=>row(10+i,10+i+.9,'Wir haben alles vorbereitet.'));
 const p=anchored?[row(1,2,'Wir sind schon zu Hause.'),row(5,6,'Der Tisch ist gedeckt.'),...repeated,row(6013,6014,'Das Essen schmeckt wunderbar.'),row(6020,6021,'Wir räumen den Tisch ab.')]:repeated;
 const s=p.map((r,i)=>i===(anchored?3002:3000)?{...r,text:'Wir haben alles bearbeitet.'}:r);return {p,s};
}
function meta(plan){return {key,fingerprint:fp,lang:'de',rows:plan.rows,alignmentCoverage:plan.alignmentCoverage,lowConfidence:!plan.align.confident,limited:false,verifiedPair:true,single:false}}
test('bounded 6000-primary abstention is distinct from reliable timing anchors and remains visible on cache reuse',()=>{
 for(const anchored of [false,true]){const {p,s}=density(anchored),seq=M.sequenceAlignment(p,s),plan=M.plan(p,s,{verified:true,language:'de'}),saved=meta(plan);
   assert.equal(seq.skipped,1);assert.equal(seq.skippedPrimary,6000);assert.equal(seq.cells,0);assert.equal(seq.anchors,anchored?4:0);assert.equal(plan.align.confident,anchored);assert.deepEqual(plan.alignmentCoverage,{primaryCues:p.length,skippedBlocks:1,skippedPrimary:6000,ambiguousPrimary:0});
   assert.equal(M.batches(plan.rows).length,0);assert.deepEqual(M.materialize(plan.rows),p);assert.equal(U.collapseStatus(saved,false,false),false);assert.match(U.alignmentStatus(saved,false),/skipped 6000 primary cues in 1 block.*originals retained/);
   const encoded=C.encode(saved);assert.ok(encoded);const decoded=C.decode(encoded,{key,fingerprint:fp,verifiedPair:true,single:false,cachedReuse:true});assert.deepEqual(decoded.alignmentCoverage,saved.alignmentCoverage);assert.deepEqual(M.materialize(decoded.rows),p);assert.equal(U.collapseStatus(decoded,false,false),false);assert.match(U.alignmentStatus(decoded,true),/skipped 6000 primary cues/);
 }
});
test('ambiguity counts paired but unassignable primary cues, not ordinary unmatched/exact cues',()=>{
 const p=[row(1,2,'Wiederholen wir den Text.'),row(3,4,'Die erste Zeile ist hier.'),row(5,6,'Dieser Satz fehlt.'),row(7,8,'Wir lesen die zweite Zeile.'),row(9,10,'Wiederholen wir den Text.'),row(11,12,'Ein Satz besteht'),row(12,13,'aus mehreren Wörtern.'),row(15,16,'Jetzt sind wir fertig.')];
 const s=[p[0],p[1],row(5,6,'Unabhängige eingeblendete Bildbeschreibung.'),p[3],p[4],row(11,13,'Ein Satz besteht aus mehreren Wörtern.'),p[7]];
 const good=M.plan(p,s,{verified:true,language:'de'}),bad=M.plan(p,s.map((r,i)=>i===5?{...r,text:'Ein Satz besteht aus mehreren Zeichen.'}:r),{verified:true,language:'de'});
 assert.deepEqual(good.alignmentCoverage,{primaryCues:8,skippedBlocks:0,skippedPrimary:0,ambiguousPrimary:0});assert.equal(U.collapseStatus(meta(good),false,false),true);
 assert.deepEqual(bad.alignmentCoverage,{primaryCues:8,skippedBlocks:0,skippedPrimary:0,ambiguousPrimary:2});assert.equal(U.collapseStatus(meta(bad),false,false),false);assert.match(U.alignmentStatus(meta(bad),false),/2 additional primary cues had source alternatives that could not be safely attributed/);assert.deepEqual(M.materialize(bad.rows),p);assert.equal(M.batches(bad.rows).length,0);
});
test('known metadata schema is bounded by the contiguous retained primary IDs; old manual result remains usable',async()=>{
 const primary={id:0,start:1,end:2,text:'Saved edit.',words:null,review:{primary:{text:'Original.',words:null},support:'Alternative.',proposal:'Alternative.',reason:'Optional',resolved:true}},gap={id:20,start:3,end:4,text:'Gap.',words:null,review:null};
 const base={lang:'de',lowConfidence:false,rows:[primary,gap]},alignmentCoverage={primaryCues:1,skippedBlocks:1,skippedPrimary:1,ambiguousPrimary:0},modern={...base,alignmentCoverage};assert.ok(C.validResult(modern));
 const decoded=C.decode(modern,{key,fingerprint:fp,verifiedPair:true,single:false});decoded.rows=M.pruneCachedGaps(decoded.rows,[row(1,2,'Original.')]);assert.equal(decoded.rows.length,1);assert.equal(decoded.rows[0].review.resolved,true);assert.equal(decoded.rows[0].text,'Saved edit.');assert.deepEqual(C.encode(decoded).alignmentCoverage,alignmentCoverage);
 for(const coverage of [{...alignmentCoverage,primaryCues:2},{...alignmentCoverage,skippedPrimary:2},{...alignmentCoverage,skippedBlocks:0},{...alignmentCoverage,ambiguousPrimary:1},{...alignmentCoverage,skippedBlocks:1.5},{...alignmentCoverage,extra:0},null])assert.equal(C.validResult({...base,alignmentCoverage:coverage}),false);
 assert.equal(C.validResult(base),true);assert.equal(C.decode(base,{key,fingerprint:fp}).alignmentCoverage,undefined);assert.equal(C.validResult({...base,arbitrary:true}),false);
 let bucket={version:C.version,clearToken:'0',entries:[{key,fingerprint:fp,created:10,used:10,result:{...base,alignmentCoverage:{...alignmentCoverage,skippedPrimary:99}}}]};const storage={QUOTA_BYTES:10*1024*1024,get:async()=>({[C.storageKey]:structuredClone(bucket)}),getBytesInUse:async()=>JSON.stringify(bucket).length,set:async x=>{bucket=structuredClone(x[C.storageKey])}};const cache=C.create(storage,()=>1000);
 assert.equal((await cache.put(key,fp,bucket.entries[0].result,'0')).status,'invalid');const hit=await cache.get(key,fp,'de');assert.equal(hit.status,'ok');assert.equal(hit.entry.result.alignmentCoverage,undefined);assert.equal(hit.entry.result.rows[0].text,'Saved edit.');assert.equal(hit.entry.result.rows[0].review.resolved,true);assert.equal(bucket.entries[0].result.alignmentCoverage,undefined);
});
test('historic unknown status never fabricates zero, current-key verified unknown stays visible, single and unverified stay compact',()=>{
 const base={limited:false,lowConfidence:false,verifiedPair:true,single:false,cachedReuse:true,legacy:true};assert.equal(U.collapseStatus(base,false,false),true);assert.match(U.alignmentStatus(base,true),/coverage not recorded/);
 const current={...base,legacy:false};assert.equal(U.collapseStatus(current,false,false),false);assert.match(U.alignmentStatus(current,true),/coverage not recorded/);
 const single={...base,legacy:false,verifiedPair:false,single:true};assert.equal(U.collapseStatus(single,false,false),true);assert.equal(U.alignmentStatus(single,true),'');
 const unverified={...current,verifiedPair:false};assert.equal(U.collapseStatus(unverified,false,false),true);
 assert.equal(U.collapseStatus({...base,lowConfidence:true},false,false),false);
});


test('completed warnings can be dismissed without hiding errors, progress or pending review',()=>{
 const warning={limited:false,alignmentCoverage:{primaryCues:1206,skippedBlocks:0,skippedPrimary:0,ambiguousPrimary:443}};
 for(const a of [warning,{limited:false,lowConfidence:true},{limited:false,verifiedPair:true,legacy:false}]){
  assert.equal(U.canDismissStatus(a,false,false),true);assert.equal(U.collapseStatus(a,false,false),false);
  const dismissed={...a,statusDismissed:true};assert.equal(U.canDismissStatus(dismissed,false,false),false);assert.equal(U.collapseStatus(dismissed,false,false),true);
  assert.equal(U.collapseStatus(dismissed,true,false),false);assert.equal(U.collapseStatus(dismissed,false,true),false);assert.equal(U.collapseStatus({...dismissed,limited:true},false,false),false);
  assert.equal(U.canDismissStatus(a,true,false),false);assert.equal(U.canDismissStatus(a,false,true),false);assert.equal(U.canDismissStatus({...a,limited:true},false,false),false);
 }
 assert.equal(U.canDismissStatus(null,false,false),false);assert.equal(U.canDismissStatus({limited:false},false,false),false);assert.match(U.alignmentStatus({...warning,statusDismissed:true},false),/443 additional primary cues/);
});
